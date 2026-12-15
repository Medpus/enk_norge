"""Rapporter fra hovedboken: resultat, balanse, saldobalanse, hovedbok, bilagsjournal og reskontro.

Alt leses fra `GL Entry` (uten annullerte rader), aldri fra dokumentstatus, så tallene er de samme som
hovedboken viser. Beløp er tekst med punktum og to desimaler. Resultatregnskapet utelater
avslutningsbilag (`Period Closing Voucher`); balansen og saldobalansen tar dem med, så de går opp også
etter årsavslutning.
"""

from decimal import Decimal

import frappe
from frappe.utils import add_days, add_years, getdate, today

from enk_norge.setup import get_settings

CENT = Decimal("0.01")
CLOSING = "Period Closing Voucher"
MAX_LEDGER_ROWS = 5000


def _d(value):
	return Decimal(str(value or 0))


def _s(value):
	return str(_d(value).quantize(CENT))


def _check(company):
	get_settings(company)
	frappe.has_permission("GL Entry", "read", throw=True)


def _date(value, label):
	if not value:
		frappe.throw(f"Oppgi {label}.")
	try:
		return getdate(value)
	except Exception:
		frappe.throw(f"{label} må være en gyldig dato.")


def _range(from_date, to_date):
	start, end = _date(from_date, "startdato"), _date(to_date, "sluttdato")
	if end < start:
		frappe.throw("Sluttdatoen kan ikke være før startdatoen.")
	return start, end


def _balances(company, start, end, root_types=None, closing=True):
	"""Sum debet og kredit per konto i perioden. `start=None` gir alt til og med `end`."""
	conditions = ["g.company = %(company)s", "g.is_cancelled = 0", "g.posting_date <= %(end)s"]
	if start:
		conditions.append("g.posting_date >= %(start)s")
	if not closing:
		conditions.append("g.voucher_type != %(closing)s")
	if root_types:
		conditions.append("a.root_type in %(root_types)s")
	return frappe.db.sql(
		f"""select g.account, a.account_number number, a.account_name name, a.root_type,
			sum(g.debit) debit, sum(g.credit) credit
		from `tabGL Entry` g join `tabAccount` a on a.name = g.account
		where {" and ".join(conditions)}
		group by g.account, a.account_number, a.account_name, a.root_type
		order by a.account_number, g.account""",
		dict(company=company, start=start, end=end, closing=CLOSING, root_types=tuple(root_types or ())),
		as_dict=True,
	)


def _section(rows, sign, previous_rows=None):
	"""Rader for én seksjon. `sign` er 1 for debet-saldo (kostnad, eiendel) og -1 for kredit-saldo."""
	merged = {}
	for key, source in (("amount", rows), ("previous", previous_rows or [])):
		for row in source:
			item = merged.setdefault(
				row.account,
				dict(account=row.account, number=row.number, name=row.name, amount=Decimal(0), previous=Decimal(0)),
			)
			item[key] += sign * (_d(row.debit) - _d(row.credit))
	ordered = sorted(merged.values(), key=lambda item: (item["number"] or "", item["account"]))
	ordered = [item for item in ordered if item["amount"] or item["previous"]]
	total = sum((item["amount"] for item in ordered), Decimal(0))
	previous_total = sum((item["previous"] for item in ordered), Decimal(0))
	return (
		dict(
			rows=[
				dict(item, amount=_s(item["amount"]), previous=_s(item["previous"]) if previous_rows is not None else None)
				for item in ordered
			],
			total=_s(total),
			previous_total=_s(previous_total) if previous_rows is not None else None,
		),
		total,
		previous_total,
	)


def _compare_range(start, end, compare_from, compare_to, previous_year):
	if compare_from and compare_to:
		return _range(compare_from, compare_to)
	if int(previous_year or 0):
		return add_years(start, -1), add_years(end, -1)
	return None


@frappe.whitelist()
def income_statement(company, from_date, to_date, compare_from=None, compare_to=None, compare_previous_year=0):
	"""Resultatregnskap for perioden.

	Returnerer `{company, from_date, to_date, compare, income, expenses, result, previous_result}`.
	`income` og `expenses` er `{rows: [{account, number, name, amount, previous}], total, previous_total}`.
	`previous` er null uten sammenligning. Sammenligning gis som `compare_from`/`compare_to`,
	eller `compare_previous_year=1` for samme periode i fjor.
	"""
	_check(company)
	start, end = _range(from_date, to_date)
	compare = _compare_range(start, end, compare_from, compare_to, compare_previous_year)
	roots = ("Income", "Expense")
	current = _balances(company, start, end, roots, closing=False)
	previous = _balances(company, compare[0], compare[1], roots, closing=False) if compare else None
	by_root = lambda rows, root: [row for row in rows or [] if row.root_type == root]  # noqa: E731
	income, income_total, income_previous = _section(
		by_root(current, "Income"), -1, by_root(previous, "Income") if compare else None
	)
	expenses, expense_total, expense_previous = _section(
		by_root(current, "Expense"), 1, by_root(previous, "Expense") if compare else None
	)
	return dict(
		company=company,
		from_date=str(start),
		to_date=str(end),
		compare=dict(from_date=str(compare[0]), to_date=str(compare[1])) if compare else None,
		income=income,
		expenses=expenses,
		result=_s(income_total - expense_total),
		previous_result=_s(income_previous - expense_previous) if compare else None,
	)


def _balance_sections(company, as_of):
	rows = _balances(company, None, as_of, ("Asset", "Liability", "Equity"))
	result = sum(
		(_d(row.credit) - _d(row.debit) for row in _balances(company, None, as_of, ("Income", "Expense"))),
		Decimal(0),
	)
	return rows, result


@frappe.whitelist()
def balance_sheet(company, as_of, compare_as_of=None, compare_previous_year=0):
	"""Balanse per dato.

	Returnerer `{company, as_of, compare_as_of, assets, liabilities, equity, result_to_date, previous_result_to_date,
	balanced}`. Seksjonene har samme form som i resultatregnskapet. `equity` omfatter ikke resultatet hittil;
	det ligger i `result_to_date` (inntekter minus kostnader til og med datoen, avslutningsbilag medregnet).
	`balanced` er sant når eiendeler = gjeld + egenkapital + resultat hittil.
	"""
	_check(company)
	date = _date(as_of, "dato")
	compare = (
		_date(compare_as_of, "sammenligningsdato")
		if compare_as_of
		else (add_years(date, -1) if int(compare_previous_year or 0) else None)
	)
	rows, result = _balance_sections(company, date)
	previous_rows, previous_result = _balance_sections(company, compare) if compare else (None, None)
	pick = lambda source, root: [row for row in source or [] if row.root_type == root]  # noqa: E731
	assets, assets_total, _ = _section(pick(rows, "Asset"), 1, pick(previous_rows, "Asset") if compare else None)
	liabilities, liabilities_total, _ = _section(
		pick(rows, "Liability"), -1, pick(previous_rows, "Liability") if compare else None
	)
	equity, equity_total, _ = _section(pick(rows, "Equity"), -1, pick(previous_rows, "Equity") if compare else None)
	return dict(
		company=company,
		as_of=str(date),
		compare_as_of=str(compare) if compare else None,
		assets=assets,
		liabilities=liabilities,
		equity=equity,
		result_to_date=_s(result),
		previous_result_to_date=_s(previous_result) if compare else None,
		balanced=abs(assets_total - liabilities_total - equity_total - result) < CENT,
	)


@frappe.whitelist()
def trial_balance(company, from_date, to_date):
	"""Saldobalanse: inngående saldo, debet, kredit og utgående saldo per konto.

	Saldoene er debet minus kredit. Returnerer `{rows: [{account, number, name, root_type, opening, debit, credit,
	closing}], totals: {opening, debit, credit, closing}, balanced}`. `balanced` er sant når begge sidene
	summerer til null og debet er lik kredit.
	"""
	_check(company)
	start, end = _range(from_date, to_date)
	before = {
		row.account: _d(row.debit) - _d(row.credit)
		for row in _balances(company, None, add_days(start, -1))
	}
	within = {row.account: row for row in _balances(company, start, end)}
	accounts = {
		row.name: row
		for row in frappe.get_all(
			"Account",
			filters={"name": ["in", list(set(before) | set(within)) or [""]]},
			fields=["name", "account_number", "account_name", "root_type"],
		)
	}
	rows, totals = [], dict(opening=Decimal(0), debit=Decimal(0), credit=Decimal(0), closing=Decimal(0))
	for account in sorted(accounts.values(), key=lambda row: (row.account_number or "", row.name)):
		opening = before.get(account.name, Decimal(0))
		debit = _d(within[account.name].debit) if account.name in within else Decimal(0)
		credit = _d(within[account.name].credit) if account.name in within else Decimal(0)
		closing = opening + debit - credit
		if not (opening or debit or credit or closing):
			continue
		rows.append(
			dict(
				account=account.name,
				number=account.account_number,
				name=account.account_name,
				root_type=account.root_type,
				opening=_s(opening),
				debit=_s(debit),
				credit=_s(credit),
				closing=_s(closing),
			)
		)
		for key, value in (("opening", opening), ("debit", debit), ("credit", credit), ("closing", closing)):
			totals[key] += value
	return dict(
		company=company,
		from_date=str(start),
		to_date=str(end),
		rows=rows,
		totals={key: _s(value) for key, value in totals.items()},
		balanced=totals["opening"].quantize(CENT) == 0
		and totals["closing"].quantize(CENT) == 0
		and (totals["debit"] - totals["credit"]).quantize(CENT) == 0,
	)


def _account(company, account):
	row = frappe.db.get_value(
		"Account", account, ["name", "company", "account_number", "account_name", "root_type"], as_dict=True
	)
	if not row:
		frappe.throw("Kontoen finnes ikke.")
	if row.company != company:
		frappe.throw("Kontoen tilhører et annet foretak.")
	return row


@frappe.whitelist()
def general_ledger(company, account, from_date, to_date, limit=2000):
	"""Hovedbok for én konto med løpende saldo.

	Returnerer `{account, number, name, opening, rows, total_debit, total_credit, closing, truncated}`. Hver rad har
	posting_date, voucher_type, voucher_no, doctype, name (bilaget å åpne), party, remarks, debit, credit og balance.
	"""
	_check(company)
	start, end = _range(from_date, to_date)
	info = _account(company, account)
	limit = min(max(int(limit or 2000), 1), MAX_LEDGER_ROWS)
	opening = _d(
		frappe.db.sql(
			"""select coalesce(sum(debit - credit), 0) from `tabGL Entry`
			where company = %s and account = %s and is_cancelled = 0 and posting_date < %s""",
			(company, account, start),
		)[0][0]
	)
	entries = frappe.db.sql(
		"""select posting_date, voucher_type, voucher_no, party_type, party, remarks, debit, credit
		from `tabGL Entry`
		where company = %(company)s and account = %(account)s and is_cancelled = 0
		and posting_date between %(start)s and %(end)s
		order by posting_date, creation, name limit %(limit)s""",
		dict(company=company, account=account, start=start, end=end, limit=limit + 1),
		as_dict=True,
	)
	truncated = len(entries) > limit
	balance, total_debit, total_credit, rows = opening, Decimal(0), Decimal(0), []
	for entry in entries[:limit]:
		balance += _d(entry.debit) - _d(entry.credit)
		total_debit += _d(entry.debit)
		total_credit += _d(entry.credit)
		rows.append(
			dict(
				posting_date=str(entry.posting_date),
				voucher_type=entry.voucher_type,
				voucher_no=entry.voucher_no,
				doctype=entry.voucher_type,
				name=entry.voucher_no,
				party=entry.party,
				remarks=entry.remarks,
				debit=_s(entry.debit),
				credit=_s(entry.credit),
				balance=_s(balance),
			)
		)
	return dict(
		account=info.name,
		number=info.account_number,
		name=info.account_name,
		root_type=info.root_type,
		from_date=str(start),
		to_date=str(end),
		opening=_s(opening),
		rows=rows,
		total_debit=_s(total_debit),
		total_credit=_s(total_credit),
		closing=_s(balance),
		truncated=truncated,
	)


@frappe.whitelist()
def journal(company, from_date, to_date, start=0, limit=100):
	"""Bilagsjournal: bilag i datorekkefølge med linjene sine.

	Returnerer `{rows, total, start, limit}`. Hver rad har posting_date, voucher_type, voucher_no, doctype, name,
	remarks, debit, credit og `lines: [{account, number, name, party, debit, credit}]`.
	"""
	_check(company)
	first, last = _range(from_date, to_date)
	start, limit = max(int(start or 0), 0), min(max(int(limit or 100), 1), 200)
	args = dict(company=company, first=first, last=last)
	keys = frappe.db.sql(
		"""select voucher_type, voucher_no, min(posting_date) posting_date, min(creation) created
		from `tabGL Entry`
		where company = %(company)s and is_cancelled = 0 and posting_date between %(first)s and %(last)s
		group by voucher_type, voucher_no
		order by min(posting_date), min(creation), voucher_no limit %(limit)s offset %(start)s""",
		dict(args, start=start, limit=limit),
		as_dict=True,
	)
	total = frappe.db.sql(
		"""select count(*) from (select 1 from `tabGL Entry`
		where company = %(company)s and is_cancelled = 0 and posting_date between %(first)s and %(last)s
		group by voucher_type, voucher_no) v""",
		args,
	)[0][0]
	lines = {}
	if keys:
		for row in frappe.db.sql(
			"""select g.voucher_type, g.voucher_no, g.account, a.account_number number, a.account_name name,
				g.party, g.remarks, g.debit, g.credit
			from `tabGL Entry` g join `tabAccount` a on a.name = g.account
			where g.company = %(company)s and g.is_cancelled = 0 and g.voucher_no in %(vouchers)s
			order by g.creation, g.name""",
			dict(company=company, vouchers=tuple({key.voucher_no for key in keys})),
			as_dict=True,
		):
			lines.setdefault((row.voucher_type, row.voucher_no), []).append(row)
	rows = []
	for key in keys:
		entries = lines.get((key.voucher_type, key.voucher_no), [])
		rows.append(
			dict(
				posting_date=str(key.posting_date),
				voucher_type=key.voucher_type,
				voucher_no=key.voucher_no,
				doctype=key.voucher_type,
				name=key.voucher_no,
				remarks=next((entry.remarks for entry in entries if entry.remarks), None),
				debit=_s(sum((_d(entry.debit) for entry in entries), Decimal(0))),
				credit=_s(sum((_d(entry.credit) for entry in entries), Decimal(0))),
				lines=[
					dict(
						account=entry.account,
						number=entry.number,
						name=entry.name,
						party=entry.party,
						debit=_s(entry.debit),
						credit=_s(entry.credit),
					)
					for entry in entries
				],
			)
		)
	return dict(rows=rows, total=total, start=start, limit=limit)


BUCKETS = ("not_due", "days_1_30", "days_31_60", "days_61_90", "days_over_90")


def _bucket(days):
	if days <= 0:
		return "not_due"
	return "days_1_30" if days <= 30 else "days_31_60" if days <= 60 else "days_61_90" if days <= 90 else "days_over_90"


def _open_items(company, party_type, as_of):
	_check(company)
	date = _date(as_of or today(), "dato")
	account_type = "Receivable" if party_type == "Customer" else "Payable"
	sign = 1 if party_type == "Customer" else -1
	accounts = frappe.get_all(
		"Account",
		filters={"company": company, "account_type": account_type, "is_group": 0},
		fields=["name", "account_currency"],
	)
	names = [account.name for account in accounts]
	rows = (
		frappe.db.sql(
			"""select g.account, g.party,
				coalesce(nullif(g.against_voucher, ''), g.voucher_no) ref_no,
				coalesce(nullif(g.against_voucher_type, ''), g.voucher_type) ref_type,
				sum(g.debit - g.credit) balance,
				sum(g.debit_in_account_currency - g.credit_in_account_currency) balance_currency
			from `tabGL Entry` g
			where g.company = %(company)s and g.is_cancelled = 0 and g.posting_date <= %(date)s
			and g.account in %(accounts)s and g.party_type = %(party_type)s and g.party is not null and g.party != ''
			group by g.account, g.party, ref_no, ref_type
			having abs(sum(g.debit - g.credit)) >= 0.005 or abs(sum(g.debit_in_account_currency - g.credit_in_account_currency)) >= 0.005""",
			dict(company=company, date=date, accounts=tuple(names or [""]), party_type=party_type),
			as_dict=True,
		)
		if names
		else []
	)
	currency = {account.name: account.account_currency for account in accounts}
	invoice_doctype = "Sales Invoice" if party_type == "Customer" else "Purchase Invoice"
	# En kreditnota står åpen på egen linje i hovedboken til den gjøres opp. I reskontroen
	# regnes den mot fakturaen den krediterer, så en fullt kreditert faktura forsvinner.
	credited = {
		row.name: row.return_against
		for row in frappe.get_all(
			invoice_doctype,
			filters={"name": ["in", list({r.ref_no for r in rows if r.ref_type == invoice_doctype}) or [""]], "is_return": 1},
			fields=["name", "return_against"],
		)
		if row.return_against
	}
	merged = {}
	for row in rows:
		ref_no = credited.get(row.ref_no, row.ref_no) if row.ref_type == invoice_doctype else row.ref_no
		item = merged.setdefault(
			(row.account, row.party, ref_no, row.ref_type),
			frappe._dict(row, ref_no=ref_no, balance=Decimal(0), balance_currency=Decimal(0)),
		)
		item.balance += _d(row.balance)
		item.balance_currency += _d(row.balance_currency)
	rows = [row for row in merged.values() if abs(row.balance) >= CENT / 2 or abs(row.balance_currency) >= CENT / 2]
	details = {
		row.name: row
		for row in frappe.get_all(
			invoice_doctype,
			filters={"name": ["in", list({r.ref_no for r in rows if r.ref_type == invoice_doctype}) or [""]]},
			fields=["name", "posting_date", "due_date", "grand_total", "currency", "bill_no"]
			if party_type == "Supplier"
			else ["name", "posting_date", "due_date", "grand_total", "currency"],
		)
	}
	party_field = "customer_name" if party_type == "Customer" else "supplier_name"
	party_names = {
		row.name: row[party_field]
		for row in frappe.get_all(
			party_type,
			filters={"name": ["in", list({r.party for r in rows}) or [""]]},
			fields=["name", party_field],
		)
	}
	parties, per_account = {}, {name: Decimal(0) for name in names}
	totals = dict.fromkeys(("total", *BUCKETS), Decimal(0))
	for row in sorted(rows, key=lambda r: (party_names.get(r.party) or r.party, details[r.ref_no].posting_date if r.ref_no in details else date, r.ref_no)):
		amount, amount_currency = sign * _d(row.balance), sign * _d(row.balance_currency)
		detail = details.get(row.ref_no)
		due = getdate(detail.due_date) if detail and detail.due_date else None
		days = (date - due).days if due else 0
		bucket = _bucket(days)
		party = parties.setdefault(
			row.party, dict(party=row.party, party_name=party_names.get(row.party) or row.party, outstanding=Decimal(0), rows=[])
		)
		party["outstanding"] += amount
		per_account[row.account] += amount
		totals["total"] += amount
		totals[bucket] += amount
		party["rows"].append(
			dict(
				voucher_type=row.ref_type,
				voucher_no=row.ref_no,
				doctype=row.ref_type,
				name=row.ref_no,
				bill_no=detail.get("bill_no") if detail else None,
				posting_date=str(detail.posting_date) if detail else None,
				due_date=str(due) if due else None,
				days_overdue=max(days, 0),
				bucket=bucket,
				account=row.account,
				total=_s(detail.grand_total) if detail else None,
				outstanding=_s(amount),
				outstanding_in_currency=_s(amount_currency),
				currency=detail.currency if detail else currency.get(row.account),
			)
		)
	return dict(
		company=company,
		as_of=str(date),
		parties=[dict(p, outstanding=_s(p["outstanding"])) for p in parties.values()],
		total=_s(totals["total"]),
		buckets={key: _s(totals[key]) for key in BUCKETS},
		accounts=[dict(account=name, currency=currency[name], balance=_s(per_account[name])) for name in names],
	)


@frappe.whitelist()
def sales(company, from_date, to_date):
	"""Bokført salg i perioden per kunde, produkt og fast faktura, etter fakturadato.

	Beløpene er uten MVA i NOK, og kreditnotaer trekkes fra der den krediterte fakturaen hører hjemme.
	Linjer uten produkt samles under `product: null`, og salg som ikke kommer fra en fast faktura
	under `recurring_invoice: null`.
	Returnerer `{company, from_date, to_date, total, invoices, customers, products, recurring}`.
	"""
	_check(company)
	frappe.has_permission("Sales Invoice", "read", throw=True)
	start, end = _range(from_date, to_date)
	rows = frappe.db.sql(
		"""select inv.name, inv.customer, inv.customer_name, line.enk_product product,
			product.item_name product_name, config.name recurring_invoice,
			config.title recurring_title, line.base_net_amount amount
		from `tabSales Invoice` inv
		join `tabSales Invoice Item` line on line.parent = inv.name and line.parenttype = 'Sales Invoice'
		left join `tabItem` product on product.name = line.enk_product
		left join `tabSales Invoice` original on original.name = inv.return_against
		left join `tabENK Recurring Invoice` config
			on config.name = coalesce(inv.enk_recurring_invoice, original.enk_recurring_invoice)
		where inv.company = %s and inv.docstatus = 1 and inv.posting_date between %s and %s""",
		(company, start, end),
		as_dict=True,
	)

	def group(key, label):
		totals = {}
		for row in rows:
			entry = totals.setdefault(row[key], dict(key=row[key], label=row[label], amount=Decimal(0)))
			entry["amount"] += _d(row.amount)
		return [
			dict(entry, amount=_s(entry["amount"]))
			for entry in sorted(totals.values(), key=lambda entry: (-entry["amount"], entry["label"] or ""))
		]

	return dict(
		company=company,
		from_date=str(start),
		to_date=str(end),
		total=_s(sum((_d(row.amount) for row in rows), Decimal(0))),
		invoices=len({row.name for row in rows}),
		customers=group("customer", "customer_name"),
		products=group("product", "product_name"),
		recurring=group("recurring_invoice", "recurring_title"),
	)


@frappe.whitelist()
def receivables(company, as_of=None):
	"""Kundereskontro: åpne poster per kunde per dato (standard i dag).

	Returnerer `{company, as_of, parties: [{party, party_name, outstanding, rows}], total, buckets, accounts}`.
	Beløp er i NOK (foretakets valuta); `outstanding_in_currency` og `currency` gjelder fakturaens valuta.
	`accounts` viser saldoen per kundekonto, som er lik hovedboken. `buckets` fordeler på dager over forfall.
	"""
	return _open_items(company, "Customer", as_of)


@frappe.whitelist()
def payables(company, as_of=None):
	"""Leverandørreskontro: åpne poster per leverandør. Samme form som `receivables`."""
	return _open_items(company, "Supplier", as_of)
