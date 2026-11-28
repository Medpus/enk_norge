"""Bankavstemming: forslag til treff, bekreftelse og saldokontroll.

Alt går gjennom `_reconcile`, som kobler en bokført betaling eller postering til banklinjen med
ERPNexts egne felt (Bank Transaction Payments). Betalinger lages med `create_payment` og
`owner_transfer`, slik at idempotens, gebyr og delbetaling er de samme som ellers i appen.
"""

import re
from datetime import date
from decimal import Decimal

import frappe
from frappe.utils import flt, getdate

from enk_norge.banking import _key_and_fingerprint, create_payment, owner_transfer
from enk_norge.setup import get_settings

CENT = Decimal(".01")
OWNER_DIRECTIONS = {"Deposit": True, "Withdrawal": False, "Refund": False}
OWNER_LABELS = {"Deposit": "Innskudd fra eier", "Withdrawal": "Uttak til eier", "Refund": "Tilbakebetaling til eier"}
IGNORED_PARTY_WORDS = {"norge", "norway", "holding", "group", "services", "service", "company"}


def _dec(value):
	return Decimal(str(value or 0)).quantize(CENT)


def _nok(value):
	text = f"{_dec(value):,.2f}".replace(",", " ").replace(".", ",")
	return f"{text} kr"


def _norm(text):
	return re.sub(r"[^0-9a-zæøå]", "", (text or "").lower())


def _days_text(days):
	if days == 0:
		return "på forfallsdagen"
	return f"{abs(days)} dager {'etter' if days > 0 else 'før'} forfall"


# Linjer og rettigheter

def _load_line(company, name, write=False):
	"""Hent banklinjen etter foretaks- og rettighetssjekk. Skrivende kall låser raden først."""
	settings = get_settings(company)
	action = "write" if write else "read"
	frappe.has_permission("Bank Transaction", action, throw=True)
	if write:
		frappe.db.sql("select name from `tabBank Transaction` where name=%s for update", name)
	bt = frappe.get_doc("Bank Transaction", name)
	bt.check_permission(action)
	if bt.company != company or bt.bank_account != settings.bank_account_record or bt.docstatus != 1:
		frappe.throw("Banklinjen hører ikke til dette foretaket.")
	return bt, settings


def _inbound(bt):
	return flt(bt.deposit) > flt(bt.withdrawal)


def _line_amount(bt):
	return _dec(abs(flt(bt.deposit) - flt(bt.withdrawal)))


def _require_open(bt, whole=True):
	if (bt.get("enk_ignored_reason") or "").strip():
		frappe.throw("Banklinjen er ignorert. Angre det først hvis den skal avstemmes.")
	if flt(bt.unallocated_amount) <= 0:
		frappe.throw("Banklinjen er allerede avstemt.")
	if whole and flt(bt.allocated_amount) != 0:
		frappe.throw("Banklinjen er delvis avstemt. Koble den til en betaling som dekker resten.")


def _unused_reference(company, doctype, category, invoice, base):
	"""Referanse som ikke peker på et annullert bilag. En angret avstemming brenner referansen."""
	for number in range(1, 30):
		reference = base if number == 1 else f"{base} ({number})"
		key, _ = _key_and_fingerprint(
			category, dict(category=category, company=company, invoice=invoice, reference=reference)
		)
		status = frappe.db.get_value(doctype, {"enk_payment_key": key}, "docstatus")
		if status != 2:
			return reference
	frappe.throw("Referansen for banklinjen er brukt for mange ganger.")


def _bank_reference(bt):
	return f"Bank {bt.transaction_id or bt.name}"[:130]


def _reconcile(bt, doctype, name, created):
	"""Knytt et bokført bilag til banklinjen. Feiler hele forespørselen hvis bilaget ikke dekker linjen."""
	before = flt(bt.unallocated_amount)
	bt.add_payment_entries([dict(payment_doctype=doctype, payment_name=name)], is_new_voucher=created)
	bt.save()
	bt.reload()
	if not any(row.payment_document == doctype and row.payment_entry == name for row in bt.payment_entries):
		frappe.throw("Bilaget er allerede avstemt mot andre banklinjer.")
	if flt(bt.unallocated_amount) >= before:
		frappe.throw("Avstemmingen endret ikke banklinjen.")
	if created and flt(bt.unallocated_amount) > 0:
		frappe.throw("Bilaget dekker ikke hele banklinjen.")
	return dict(
		bank_transaction=bt.name,
		voucher=dict(doctype=doctype, name=name),
		status=bt.status,
		unallocated=f"{_dec(bt.unallocated_amount):.2f}",
	)


def _submit(entry):
	if entry.docstatus == 0:
		entry.check_permission("submit")
		entry.submit()
	elif entry.docstatus != 1:
		frappe.throw("Bilaget er annullert.")


# Forslag

def _open_invoices(company, doctype):
	party, party_name, reference = (
		("customer", "customer_name", "po_no") if doctype == "Sales Invoice" else ("supplier", "supplier_name", "bill_no")
	)
	rows = frappe.get_list(
		doctype,
		filters={
			"company": company,
			"docstatus": 1,
			"is_return": 0,
			"currency": "NOK",
			"outstanding_amount": [">", 0],
		},
		fields=["name", f"{party} as party", f"{party_name} as party_name", f"{reference} as customer_reference", "posting_date", "due_date", "outstanding_amount"],
		order_by="posting_date desc",
		limit_page_length=500,
	)
	return rows


def _reference_hit(text, invoice):
	"""Finn fakturanummer eller kundens referanse i banktekst. Gir klartekst eller None."""
	haystack = _norm(text)
	if not haystack:
		return None
	name = invoice.name
	full = _norm(name)
	if len(full) >= 4 and full in haystack and not name.isdigit():
		return f"Teksten har fakturanummeret {name}"
	groups = re.findall(r"\d+", name)
	if len(groups) >= 2:
		tail = "".join(groups[-2:])
		if len(tail) >= 7 and tail in haystack:
			return f"Teksten har fakturanummeret {name}"
	if groups:
		sequence = int(groups[-1])
		# Tall må stå etter «faktura» e.l. og ha tallgrenser, så 12 ikke treffer 120.
		pattern = r"(?:faktura|fakt\.?|inv(?:oice)?|nr\.?|kid)\s*[:#]?\s*0*(\d+)(?!\d)"
		for found in re.finditer(pattern, (text or "").lower()):
			if int(found.group(1)) == sequence:
				return f"Teksten nevner faktura {found.group(1)}"
		if name.isdigit() and re.search(rf"(?<!\d)0*{sequence}(?!\d)", text or "") and sequence > 99:
			return f"Teksten har fakturanummeret {name}"
	reference = (invoice.get("customer_reference") or "").strip()
	if len(_norm(reference)) >= 4 and _norm(reference) in haystack:
		return f"Teksten har referansen {reference}"
	return None


def _party_hit(text, party_name):
	lowered = (text or "").lower()
	for word in re.findall(r"[a-zæøå0-9]{4,}", (party_name or "").lower()):
		if word not in IGNORED_PARTY_WORDS and word in lowered:
			return f"Teksten nevner {party_name}"
	return None


def _unallocated_vouchers(settings):
	"""Bokførte betalinger og posteringer på bankkontoen som ikke er avstemt mot en banklinje."""
	rows = frappe.db.sql(
		"""select g.voucher_type, g.voucher_no, min(g.posting_date) posting_date,
			sum(g.debit - g.credit) net, sum(abs(g.debit - g.credit)) gross
		from `tabGL Entry` g
		where g.company = %s and g.account = %s and g.is_cancelled = 0
			and g.voucher_type in ('Payment Entry', 'Journal Entry')
		group by g.voucher_type, g.voucher_no
		having sum(abs(g.debit - g.credit)) > 0.004
		order by min(g.posting_date) desc
		limit 1000""",
		(settings.company, settings.bank_ledger_account),
		as_dict=True,
	)
	allocated = {
		(row.payment_document, row.payment_entry): _dec(row.total)
		for row in frappe.db.sql(
			"""select btp.payment_document, btp.payment_entry, sum(btp.allocated_amount) total
			from `tabBank Transaction Payments` btp join `tabBank Transaction` bt on bt.name = btp.parent
			where bt.docstatus = 1 and bt.bank_account = %s
			group by btp.payment_document, btp.payment_entry""",
			settings.bank_account_record,
			as_dict=True,
		)
	}
	result = []
	for row in rows:
		free = _dec(row.gross) - allocated.get((row.voucher_type, row.voucher_no), Decimal(0))
		if free > Decimal("0.004"):
			result.append(
				dict(
					doctype=row.voucher_type,
					name=row.voucher_no,
					posting_date=getdate(row.posting_date),
					inbound=flt(row.net) > 0,
					free=free,
				)
			)
	return result


def _voucher_info(voucher):
	if voucher["doctype"] == "Payment Entry":
		data = frappe.db.get_value(
			"Payment Entry", voucher["name"], ["party_name", "reference_no"], as_dict=True
		) or {}
		# ERPNexts egen merknad på betalinger er engelsk tekst, så den vises ikke.
		return dict(party=data.get("party_name") or "", reference=data.get("reference_no") or "", text="")
	data = frappe.db.get_value(
		"Journal Entry", voucher["name"], ["user_remark", "cheque_no", "voucher_type"], as_dict=True
	) or {}
	return dict(party="", reference=data.get("cheque_no") or "", text=data.get("user_remark") or "")


def _payment_suggestions(line, vouchers):
	result = []
	for voucher in vouchers:
		if voucher["inbound"] != line["inbound"] or voucher["free"] != line["amount"]:
			continue
		days = abs((line["date"] - voucher["posting_date"]).days)
		if days > 30:
			continue
		info = _voucher_info(voucher)
		score, reasons = 60, [f"{(voucher['doctype'] == 'Payment Entry' and 'Betalingen') or 'Posteringen'} er allerede bokført med samme beløp, men ikke avstemt mot banken"]
		if days <= 3:
			score += 15
			reasons.append("Datoen er den samme eller nær" if days else "Datoen er den samme")
		elif days <= 10:
			score += 5
		reference = info["reference"]
		if len(_norm(reference)) >= 4 and _norm(reference) in _norm(line["description"]):
			score += 30
			reasons.append(f"Teksten har referansen {reference}")
		party = _party_hit(line["description"], info["party"]) if info["party"] else None
		if party:
			score += 10
			reasons.append(party)
		result.append(
			dict(
				kind="payment",
				doctype=voucher["doctype"],
				name=voucher["name"],
				title=f"{'Betaling' if voucher['doctype'] == 'Payment Entry' else 'Postering'} {voucher['name']}" + (f", {info['party']}" if info["party"] else ""),
				party=info["party"],
				text=info["text"],
				posting_date=str(voucher["posting_date"]),
				amount=f"{voucher['free']:.2f}",
				score=score,
				confidence="high" if score >= 90 else "medium",
				reasons=reasons,
			)
		)
	return result


def _invoice_suggestions(line, invoices, doctype):
	result = []
	exact_only = []
	for invoice in invoices:
		posting = getdate(invoice.posting_date)
		if line["date"] < posting:
			continue
		outstanding = _dec(invoice.outstanding_amount)
		amount = line["amount"]
		exact = amount == outstanding
		hit = _reference_hit(line["description"], invoice)
		if not exact and not (hit and amount < outstanding):
			continue
		score, reasons = 0, []
		if exact:
			score += 50
			reasons.append(f"Beløpet er likt det som står ubetalt ({_nok(outstanding)})")
		else:
			diff = outstanding - amount
			text = f"Beløpet er lavere enn det som står ubetalt ({_nok(outstanding)}). Det blir en delbetaling"
			if diff <= max(Decimal(50), outstanding * Decimal("0.03")):
				text += f". Forskjellen på {_nok(diff)} kan være gebyr"
			reasons.append(text)
		if hit:
			score += 40
			reasons.append(hit)
		party = _party_hit(line["description"], invoice.party_name)
		if party:
			score += 10
			reasons.append(party)
		if invoice.due_date:
			offset = (line["date"] - getdate(invoice.due_date)).days
			if abs(offset) <= 3:
				score += 10
				reasons.append(f"Betalingen er {_days_text(offset)}")
			elif abs(offset) <= 14:
				score += 5
				reasons.append(f"Betalingen er {_days_text(offset)}")
		confident = bool(hit) or (exact and party)
		suggestion = dict(
			kind="invoice",
			doctype=doctype,
			name=invoice.name,
			title=f"{'Faktura' if doctype == 'Sales Invoice' else 'Kjøp'} {invoice.name}, {invoice.party_name or invoice.party}",
			party=invoice.party_name or invoice.party,
			bill_no=(invoice.customer_reference or "") if doctype == "Purchase Invoice" else "",
			posting_date=str(posting),
			due_date=str(invoice.due_date or ""),
			outstanding=f"{outstanding:.2f}",
			amount=f"{min(amount, outstanding):.2f}",
			partial=not exact,
			score=score,
			confidence="high" if confident else "medium" if score >= 55 else "low",
			reasons=reasons,
			_due=getdate(invoice.due_date) if invoice.due_date else date.max,
		)
		result.append(suggestion)
		if not hit:
			exact_only.append(suggestion)
	# Flere likt rangerte treff uten referanse er et gjetningsarbeid, ikke et sikkert treff.
	if len(exact_only) > 1:
		top = max(item["score"] for item in exact_only)
		tied = [item for item in exact_only if item["score"] == top]
		if len(tied) > 1:
			for item in tied:
				item["confidence"] = "low"
				item["reasons"].append(f"{len(tied)} dokumenter har samme beløp. Kontroller at det er riktig")
	return result


def _rank(suggestions):
	suggestions.sort(key=lambda item: (-item["score"], item.pop("_due", date.max), item["name"]))
	for item in suggestions:
		item.pop("_due", None)
	return suggestions[:3]


def _line_dict(row):
	return dict(
		name=row.name,
		date=getdate(row.date),
		description=row.description or "",
		transaction_id=row.transaction_id or "",
		inbound=flt(row.deposit) > flt(row.withdrawal),
		amount=_dec(abs(flt(row.deposit) - flt(row.withdrawal))),
		unallocated=_dec(row.unallocated_amount),
	)


def _open_condition():
	return "bt.docstatus = 1 and bt.unallocated_amount > 0 and coalesce(bt.enk_ignored_reason, '') = ''"


def _count_open(settings):
	return frappe.db.sql(
		f"select count(*) from `tabBank Transaction` bt where bt.company = %s and bt.bank_account = %s and {_open_condition()}",
		(settings.company, settings.bank_account_record),
	)[0][0]


def _json_line(row, line):
	return dict(
		name=row.name,
		date=str(line["date"]),
		description=line["description"],
		transaction_id=line["transaction_id"],
		direction="in" if line["inbound"] else "out",
		amount=f"{(line['amount'] if line['inbound'] else -line['amount']):.2f}",
		unallocated=f"{line['unallocated']:.2f}",
	)


@frappe.whitelist()
def list_lines(company, state="open", start=0, limit=50):
	"""Banklinjer for avstemmingssiden. open: uavstemte med forslag. done: avstemte og ignorerte."""
	settings = get_settings(company)
	frappe.has_permission("Bank Transaction", "read", throw=True)
	if state not in ("open", "done"):
		frappe.throw("Ukjent visning.")
	start, limit = max(int(start), 0), min(max(int(limit), 1), 200)
	condition = _open_condition() if state == "open" else (
		"bt.docstatus = 1 and (bt.unallocated_amount <= 0 or coalesce(bt.enk_ignored_reason, '') != '')"
	)
	params = (settings.company, settings.bank_account_record)
	total = frappe.db.sql(
		f"select count(*) from `tabBank Transaction` bt where bt.company = %s and bt.bank_account = %s and {condition}",
		params,
	)[0][0]
	rows = frappe.db.sql(
		f"""select bt.name, bt.date, bt.description, bt.transaction_id, bt.deposit, bt.withdrawal,
			bt.unallocated_amount, bt.allocated_amount, bt.enk_ignored_reason
		from `tabBank Transaction` bt where bt.company = %s and bt.bank_account = %s and {condition}
		order by bt.date desc, bt.creation desc limit %s offset %s""",
		(*params, limit, start),
		as_dict=True,
	)
	result = []
	if state == "open":
		sales = _open_invoices(company, "Sales Invoice") if any(flt(r.deposit) > flt(r.withdrawal) for r in rows) else []
		purchases = _open_invoices(company, "Purchase Invoice") if any(flt(r.deposit) <= flt(r.withdrawal) for r in rows) else []
		vouchers = _unallocated_vouchers(settings)
		for row in rows:
			line = _line_dict(row)
			suggestions = _payment_suggestions(line, vouchers)
			if flt(row.allocated_amount) == 0:
				suggestions += _invoice_suggestions(line, sales if line["inbound"] else purchases, "Sales Invoice" if line["inbound"] else "Purchase Invoice")
			item = _json_line(row, line)
			item["suggestions"] = _rank(suggestions)
			item["partial"] = flt(row.allocated_amount) != 0
			result.append(item)
	else:
		children = {}
		if rows:
			for child in frappe.db.sql(
				"""select parent, payment_document, payment_entry, allocated_amount, reconciliation_type
				from `tabBank Transaction Payments` where parent in %s order by idx""",
				[[r.name for r in rows]],
				as_dict=True,
			):
				children.setdefault(child.parent, []).append(child)
		for row in rows:
			item = _json_line(row, _line_dict(row))
			if (row.enk_ignored_reason or "").strip():
				item.update(state="ignored", reason=row.enk_ignored_reason, vouchers=[], undo="unignore")
			else:
				vouchers = children.get(row.name, [])
				created = bool(vouchers) and all(v.reconciliation_type == "Voucher Created" for v in vouchers)
				item.update(
					state="reconciled",
					vouchers=[dict(doctype=v.payment_document, name=v.payment_entry, created=v.reconciliation_type == "Voucher Created") for v in vouchers],
					undo=("cancel" if created else "unlink") if vouchers else None,
				)
			result.append(item)
	return dict(total=total, rows=result, start=start)


@frappe.whitelist()
def link_candidates(company, bank_transaction):
	"""Bokførte betalinger og posteringer som kan kobles til en banklinje, de beste først."""
	bt, settings = _load_line(company, bank_transaction)
	_require_open(bt, whole=False)
	frappe.has_permission("Payment Entry", "read", throw=True)
	frappe.has_permission("Journal Entry", "read", throw=True)
	line = _line_dict(bt)
	rows = []
	for voucher in _unallocated_vouchers(settings):
		if voucher["inbound"] != line["inbound"]:
			continue
		info = _voucher_info(voucher)
		rows.append(
			dict(
				doctype=voucher["doctype"],
				name=voucher["name"],
				title=f"{'Betaling' if voucher['doctype'] == 'Payment Entry' else 'Postering'} {voucher['name']}",
				party=info["party"],
				text=info["text"] or info["reference"],
				posting_date=str(voucher["posting_date"]),
				amount=f"{voucher['free']:.2f}",
				same_amount=voucher["free"] == line["unallocated"],
				_days=abs((line["date"] - voucher["posting_date"]).days),
			)
		)
	rows.sort(key=lambda row: (not row["same_amount"], row["_days"], row["name"]))
	for row in rows:
		row.pop("_days")
	return rows[:40]


# Handlinger

@frappe.whitelist(methods=["POST"])
def confirm_match(company, bank_transaction, doctype, name, fee="0"):
	"""Lag og bokfør betalingen for en faktura eller et kjøp og avstem banklinjen mot den."""
	from enk_norge.api import _amount

	bt, _settings = _load_line(company, bank_transaction, write=True)
	_require_open(bt)
	if doctype not in ("Sales Invoice", "Purchase Invoice"):
		frappe.throw("Velg en salgsfaktura eller et kjøp.")
	frappe.db.sql(f"select name from `tab{doctype}` where name=%s for update", name)
	doc = frappe.get_doc(doctype, name)
	doc.check_permission("read")
	inbound = _inbound(bt)
	if doc.company != company or doc.docstatus != 1 or doc.is_return or (doc.currency or "NOK") != "NOK":
		frappe.throw("Velg et bokført NOK-bilag i samme foretak. Kreditnotaer og valutabetalinger avstemmes ved å koble banklinjen til en betaling.")
	if (doctype == "Sales Invoice") != inbound:
		frappe.throw("Innbetalinger hører til salgsfakturaer, utbetalinger til kjøp.")
	if getdate(bt.date) < getdate(doc.posting_date):
		frappe.throw("Banklinjen er datert før bilaget. Kontroller at det er riktig bilag.")
	fee = _amount(fee, "Gebyr", positive=False)
	line = _line_amount(bt)
	# Salg: banken får beløp minus gebyr. Kjøp: banken betaler beløp pluss gebyr.
	amount = line + fee if inbound else line - fee
	reference = _unused_reference(company, "Payment Entry", "invoice-payment", f"{doctype}:{name}", _bank_reference(bt))
	payment = create_payment(doctype, name, str(amount), str(bt.date), reference, str(fee))
	entry = frappe.get_doc(payment["doctype"], payment["name"])
	_submit(entry)
	return _reconcile(bt, "Payment Entry", entry.name, created=True)


@frappe.whitelist(methods=["POST"])
def link_existing(company, bank_transaction, doctype, name):
	"""Koble banklinjen til en betaling eller postering som allerede er bokført."""
	bt, settings = _load_line(company, bank_transaction, write=True)
	_require_open(bt, whole=False)
	if doctype not in ("Payment Entry", "Journal Entry"):
		frappe.throw("Velg en betaling eller en postering.")
	voucher = frappe.get_doc(doctype, name)
	voucher.check_permission("read")
	if voucher.company != company or voucher.docstatus != 1:
		frappe.throw("Velg et bokført bilag i samme foretak.")
	match = next(
		(row for row in _unallocated_vouchers(settings) if row["doctype"] == doctype and row["name"] == name), None
	)
	if not match:
		frappe.throw("Bilaget påvirker ikke bankkontoen, eller det er allerede avstemt mot andre banklinjer.")
	if match["inbound"] != _inbound(bt):
		frappe.throw("Bilaget går motsatt vei av banklinjen.")
	return _reconcile(bt, doctype, name, created=False)


@frappe.whitelist(methods=["POST"])
def reconcile_owner_transfer(company, bank_transaction, direction):
	"""Bokfør banklinjen som innskudd fra eier, uttak til eier eller tilbakebetaling til eier."""
	bt, _settings = _load_line(company, bank_transaction, write=True)
	_require_open(bt)
	if direction not in OWNER_DIRECTIONS or OWNER_DIRECTIONS[direction] != _inbound(bt):
		frappe.throw("Innskudd passer for innbetalinger. Uttak og tilbakebetaling passer for utbetalinger.")
	reference = _unused_reference(company, "Journal Entry", "owner-transfer", "", _bank_reference(bt))
	description = f"{OWNER_LABELS[direction]}: {bt.description or bt.transaction_id}"[:140]
	result = owner_transfer(company, str(_line_amount(bt)), str(bt.date), direction, description, reference)
	entry = frappe.get_doc("Journal Entry", result["name"])
	_submit(entry)
	return _reconcile(bt, "Journal Entry", entry.name, created=True)


@frappe.whitelist(methods=["POST"])
def reconcile_fee(company, bank_transaction):
	"""Bokfør en utbetaling som bankgebyr (kostnad), uten MVA."""
	from enk_norge.posting_contract import seal_draft

	bt, settings = _load_line(company, bank_transaction, write=True)
	_require_open(bt)
	if _inbound(bt):
		frappe.throw("Bankgebyr er en utbetaling. Velg et annet valg for innbetalinger.")
	frappe.has_permission("Journal Entry", "create", throw=True)
	amount = _line_amount(bt)
	posting = getdate(bt.date)
	reference = _unused_reference(company, "Journal Entry", "bank-fee", "", _bank_reference(bt))
	description = f"Bankgebyr: {bt.description or bt.transaction_id}"[:140]
	key, fingerprint = _key_and_fingerprint(
		"bank-fee",
		dict(
			amount=f"{amount:.2f}",
			category="bank-fee",
			company=company,
			description=description,
			invoice="",
			posting_date=posting.isoformat(),
			reference=reference,
		),
	)
	existing = frappe.db.get_value("Journal Entry", {"enk_payment_key": key}, ["name", "enk_payment_fingerprint"], as_dict=True)
	if existing:
		if existing.enk_payment_fingerprint != fingerprint:
			frappe.throw("Betalingsreferansen finnes allerede med andre opplysninger.")
		entry = frappe.get_doc("Journal Entry", existing.name)
	else:
		entry = frappe.get_doc(
			dict(
				doctype="Journal Entry",
				company=company,
				posting_date=posting,
				voucher_type="Journal Entry",
				cheque_no=reference,
				cheque_date=posting,
				user_remark=description,
				enk_payment_key=key,
				enk_payment_fingerprint=fingerprint,
				accounts=[
					dict(
						account=settings.fees_account,
						debit_in_account_currency=float(amount),
						cost_center=frappe.get_cached_value("Company", company, "cost_center"),
					),
					dict(account=settings.bank_ledger_account, credit_in_account_currency=float(amount)),
				],
			)
		)
		entry.insert()
		entry.db_set("enk_posting_contract", seal_draft(entry), update_modified=False)
	_submit(entry)
	return _reconcile(bt, "Journal Entry", entry.name, created=True)


@frappe.whitelist(methods=["POST"])
def ignore_line(company, bank_transaction, reason):
	"""Marker banklinjen som ikke skal bokføres, med begrunnelse. Den kan angres."""
	bt, _settings = _load_line(company, bank_transaction, write=True)
	_require_open(bt)
	reason = (reason or "").strip()
	if not reason:
		frappe.throw("Skriv hvorfor banklinjen ikke skal bokføres.")
	if len(reason) > 500:
		frappe.throw("Begrunnelsen er for lang. Bruk høyst 500 tegn.")
	frappe.db.set_value("Bank Transaction", bt.name, "enk_ignored_reason", reason)
	return dict(bank_transaction=bt.name, status="ignored")


@frappe.whitelist(methods=["POST"])
def undo_reconciliation(company, bank_transaction):
	"""Angre en avstemming. Koblinger fjernes. Betalinger lagd herfra annulleres. Ignorering oppheves."""
	bt, _settings = _load_line(company, bank_transaction, write=True)
	if (bt.get("enk_ignored_reason") or "").strip():
		frappe.db.set_value("Bank Transaction", bt.name, "enk_ignored_reason", None)
		return dict(bank_transaction=bt.name, status="Unreconciled")
	rows = list(bt.payment_entries)
	if not rows:
		frappe.throw("Banklinjen er ikke avstemt.")
	created = [row for row in rows if row.reconciliation_type == "Voucher Created"]
	if created and len(created) != len(rows):
		frappe.throw("Banklinjen er avstemt mot flere bilag. Fjern koblingene i ERPNext.")
	for row in created:
		voucher = frappe.get_doc(row.payment_document, row.payment_entry)
		# Bare bilag som ENK-flyten har laget herfra kan annulleres herfra.
		if voucher.company != company or voucher.docstatus != 1 or not voucher.get("enk_payment_key"):
			frappe.throw("Bilaget ble ikke laget fra avstemmingen og kan ikke annulleres her.")
		voucher.check_permission("cancel")
	names = [(row.payment_document, row.payment_entry) for row in created]
	bt.remove_payment_entries()
	# Fjerningen oppdaterer bilagene (clearance_date), så de leses på nytt før annullering.
	vouchers = [frappe.get_doc(doctype, name) for doctype, name in names]
	for voucher in vouchers:
		voucher.cancel()
	bt.reload()
	return dict(bank_transaction=bt.name, status=bt.status, cancelled=[voucher.name for voucher in vouchers])


# Status og saldokontroll

def _file_balance(company, settings):
	"""Bankens saldo ved slutten av siste dato med saldo i importerte filer."""
	batches = frappe.get_all(
		"ENK Bank Import",
		filters={"company": company, "docstatus": 1, "bank_account": settings.bank_account_record},
		fields=["name", "creation", "transactions_json"],
		order_by="creation asc",
	)
	entries = []
	for batch in batches:
		try:
			refs = frappe.parse_json(batch.transactions_json) or []
		except (TypeError, ValueError):
			continue
		for ref in refs:
			if ref.get("balance") is not None and ref.get("bank_transaction"):
				entries.append(dict(batch=batch.name, created=batch.creation, seq=ref.get("seq", 0), balance=_dec(ref["balance"]), name=ref["bank_transaction"]))
	if not entries:
		return None
	lines = {
		row.name: row
		for row in frappe.get_all(
			"Bank Transaction",
			filters={"name": ["in", [entry["name"] for entry in entries]]},
			fields=["name", "date", "deposit", "withdrawal"],
		)
	}
	entries = [dict(entry, date=getdate(lines[entry["name"]].date), amount=_dec(flt(lines[entry["name"]].deposit) - flt(lines[entry["name"]].withdrawal))) for entry in entries if entry["name"] in lines]
	if not entries:
		return None
	latest = max(entry["date"] for entry in entries)
	batch = max((entry for entry in entries if entry["date"] == latest), key=lambda entry: entry["created"])["batch"]
	in_batch = sorted((entry for entry in entries if entry["batch"] == batch), key=lambda entry: entry["seq"])
	descending = in_batch[0]["date"] > in_batch[-1]["date"]
	day = [entry for entry in in_batch if entry["date"] == latest]
	# Siste linje den dagen er den som ikke følges av en annen linje i saldokjeden.
	last = [
		entry for entry in day
		if not any(other is not entry and other["balance"] == entry["balance"] + other["amount"] for other in day)
	]
	chosen = last[0] if len(last) == 1 else (day[0] if descending else day[-1])
	return dict(date=latest, balance=chosen["balance"])


@frappe.whitelist()
def bank_status(company):
	"""Antall uavstemte linjer og saldokontroll mot regnskapet på dato for bankens siste saldo."""
	settings = get_settings(company)
	frappe.has_permission("Bank Transaction", "read", throw=True)
	ignored = frappe.db.sql(
		"""select count(*) from `tabBank Transaction` bt where bt.company = %s and bt.bank_account = %s
		and bt.docstatus = 1 and coalesce(bt.enk_ignored_reason, '') != ''""",
		(settings.company, settings.bank_account_record),
	)[0][0]
	total = frappe.db.sql(
		"select count(*) from `tabBank Transaction` where company = %s and bank_account = %s and docstatus = 1",
		(settings.company, settings.bank_account_record),
	)[0][0]
	result = dict(open=_count_open(settings), ignored=ignored, total=total, check=None)
	file_balance = _file_balance(company, settings)
	if file_balance:
		ledger = _dec(
			frappe.db.sql(
				"""select coalesce(sum(debit - credit), 0) from `tabGL Entry`
				where company = %s and account = %s and is_cancelled = 0 and posting_date <= %s""",
				(company, settings.bank_ledger_account, file_balance["date"]),
			)[0][0]
		)
		result["check"] = dict(
			date=str(file_balance["date"]),
			bank=f"{file_balance['balance']:.2f}",
			ledger=f"{ledger:.2f}",
			difference=f"{file_balance['balance'] - ledger:.2f}",
		)
	return result


@frappe.whitelist()
def list_bank_postings(company, start=0, limit=50):
	"""Betalinger og posteringer som har postert på foretakets bankkonto, med retning og avstemmingsstatus."""
	settings = get_settings(company)
	frappe.has_permission("Payment Entry", "read", throw=True)
	frappe.has_permission("Journal Entry", "read", throw=True)
	start, limit = max(int(start), 0), min(max(int(limit), 1), 200)
	params = (company, settings.bank_ledger_account)
	# Med uforanderlig hovedbok blir et kansellert bilag stående med motpost. Det skal ikke vises.
	where = """g.company = %s and g.account = %s and g.is_cancelled = 0
		and g.voucher_type in ('Payment Entry', 'Journal Entry')
		and not exists (select 1 from `tabPayment Entry` pe where g.voucher_type = 'Payment Entry' and pe.name = g.voucher_no and pe.docstatus = 2)
		and not exists (select 1 from `tabJournal Entry` je where g.voucher_type = 'Journal Entry' and je.name = g.voucher_no and je.docstatus = 2)"""
	total = frappe.db.sql(
		f"select count(*) from (select 1 from `tabGL Entry` g where {where} group by g.voucher_type, g.voucher_no) x", params
	)[0][0]
	rows = frappe.db.sql(
		f"""select g.voucher_type, g.voucher_no, min(g.posting_date) posting_date, sum(g.debit - g.credit) net
		from `tabGL Entry` g where {where} group by g.voucher_type, g.voucher_no
		order by min(g.posting_date) desc, g.voucher_no desc limit %s offset %s""",
		(*params, limit, start),
		as_dict=True,
	)
	reconciled = set()
	if rows:
		reconciled = {
			(row.payment_document, row.payment_entry)
			for row in frappe.db.sql(
				"""select distinct btp.payment_document, btp.payment_entry from `tabBank Transaction Payments` btp
				join `tabBank Transaction` bt on bt.name = btp.parent
				where bt.docstatus = 1 and btp.payment_entry in %s""",
				[[row.voucher_no for row in rows]],
				as_dict=True,
			)
		}
	result = []
	for row in rows:
		info = _voucher_info(dict(doctype=row.voucher_type, name=row.voucher_no))
		text = re.sub(r"^ENK\s+", "", (info["text"] or info["reference"] or "").strip())
		result.append(
			dict(
				doctype=row.voucher_type,
				name=row.voucher_no,
				date=str(row.posting_date),
				party=info["party"],
				text=text,
				reference=info["reference"],
				direction="in" if flt(row.net) > 0 else "out",
				amount=f"{_dec(row.net):.2f}",
				reconciled=(row.voucher_type, row.voucher_no) in reconciled,
			)
		)
	return dict(total=total, rows=result, start=start)
