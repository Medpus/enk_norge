"""Annet bilag: fri postering som kladd i ERPNexts Journal Entry.

Brukes til det som ikke passer faktura, kjøp eller betaling, for eksempel en korrigering. Bilaget
er alltid en kladd uten ENK-kontrakt. Bokføringen går gjennom `documents.submit_document`, og
`validation._validate_posting_source` krever da begrunnelse og privat vedlegg, og stopper MVA-kontoer.
Kontoene kommer bare fra foretakets egen kontoplan i ENK Settings.
"""

from decimal import Decimal

import frappe
from frappe.utils import flt, getdate

from enk_norge.api import _amount, _data
from enk_norge.norway_rules import RULE_YEARS
from enk_norge.setup import ensure_fiscal_year, get_settings

MAX_LINES = 30
# Disse bokføres bare av sine egne flyter: avgift stoppes av valideringen, og kunde- og leverandørkonto krever part.
EXCLUDED_PURPOSES = ("input_vat", "output_vat", "reverse_vat", "receivable", "payable")


def _allowed_accounts(settings):
	excluded = {settings.get(purpose + "_account") for purpose in EXCLUDED_PURPOSES}
	names = [row.account for row in settings.accounts if row.account not in excluded]
	rows = frappe.get_all(
		"Account",
		filters={"name": ["in", names or [""]], "company": settings.company, "is_group": 0, "disabled": 0},
		fields=["name", "account_number", "account_name", "root_type", "account_type"],
		order_by="account_number asc",
	)
	return {row.name: row for row in rows}


@frappe.whitelist()
def list_accounts(company):
	"""Kontoene som kan brukes på annet bilag: `[{account, number, name, root_type}]`."""
	settings = get_settings(company)
	return [
		dict(account=row.name, number=row.account_number, name=row.account_name, root_type=row.root_type)
		for row in _allowed_accounts(settings).values()
	]


def is_manual(doc):
	return not any(
		doc.get(field)
		for field in (
			"enk_payment_key",
			"enk_posting_contract",
			"enk_deferral_key",
			"enk_deferral_details",
			"enk_vat_period",
			"enk_fx_payment_entry",
		)
	)


def edit_values(doc):
	"""Verdiene skjemaet trenger for å redigere et annet bilag som kladd. None for øvrige Journal Entry."""
	if doc.docstatus != 0 or doc.voucher_type != "Journal Entry" or not is_manual(doc):
		return None
	return dict(
		posting_date=str(doc.posting_date),
		description=doc.user_remark,
		reason=doc.get("enk_manual_reason"),
		lines=[
			dict(account=row.account, debit=str(flt(row.debit, 2)), credit=str(flt(row.credit, 2)))
			for row in doc.accounts
		],
	)


def _build(data, settings):
	posting = getdate(data.posting_date) if data.posting_date else None
	if not posting:
		frappe.throw("Oppgi bilagsdato.")
	if posting < getdate(settings.start_date):
		frappe.throw("Datoen er før regnskapsstart i ENK-oppsettet.")
	if settings.frozen_through and posting <= getdate(settings.frozen_through):
		frappe.throw("Perioden er stengt i ENK-oppsettet.")
	if posting.year not in RULE_YEARS:
		frappe.throw("Norske regler for dette regnskapsåret er ikke verifisert ennå.")
	ensure_fiscal_year(settings.name, posting)
	description = (data.get("description") or "").strip()
	reason = (data.get("reason") or "").strip()
	if not description:
		frappe.throw("Beskriv hva bilaget gjelder.")
	if not reason:
		frappe.throw("Oppgi begrunnelsen for føringen. Den kreves for bokføring.")
	lines = data.get("lines")
	if isinstance(lines, str):
		lines = frappe.parse_json(lines)
	if not isinstance(lines, list) or not 2 <= len(lines) <= MAX_LINES:
		frappe.throw(f"Bilaget må ha mellom 2 og {MAX_LINES} linjer.")
	allowed = _allowed_accounts(settings)
	cost_center = frappe.get_cached_value("Company", settings.company, "cost_center")
	rows, debit, credit = [], Decimal(0), Decimal(0)
	for index, line in enumerate(lines, 1):
		line = frappe._dict(line)
		if line.account not in allowed:
			frappe.throw(f"Linje {index}: kontoen finnes ikke i foretakets kontoplan for annet bilag.")
		has_debit, has_credit = _filled(line.get("debit")), _filled(line.get("credit"))
		if has_debit == has_credit:
			frappe.throw(f"Linje {index}: oppgi enten debet eller kredit, ikke begge.")
		amount = _amount(line.debit if has_debit else line.credit, f"Linje {index}: beløpet")
		debit += amount if has_debit else 0
		credit += amount if has_credit else 0
		row = dict(account=line.account)
		row["debit_in_account_currency" if has_debit else "credit_in_account_currency"] = float(amount)
		if allowed[line.account].root_type in ("Income", "Expense"):
			row["cost_center"] = cost_center
		rows.append(row)
	if debit != credit:
		frappe.throw(f"Debet og kredit må være like. Differansen er {abs(debit - credit)}.")
	return dict(
		posting_date=posting,
		user_remark=description,
		enk_manual_reason=reason,
	), rows


def _filled(value):
	return value not in (None, "", 0, "0", "0.00") and flt(value) != 0


def _manual_draft(name, company=None):
	doc = frappe.get_doc("Journal Entry", name, for_update=True)
	doc.check_permission("write")
	settings = get_settings(doc.company)
	if (company and company != doc.company) or doc.docstatus != 0 or doc.voucher_type != "Journal Entry" or not is_manual(doc):
		frappe.throw("Bare kladder for annet bilag i samme foretak kan endres her.")
	return doc, settings


@frappe.whitelist(methods=["POST"])
def create_other_entry(data):
	"""Lag annet bilag som kladd. `data`: company, posting_date, description, reason, lines [{account, debit|credit}].

	Returnerer `{doctype, name}`. Gi `draft` med navnet på en kladd for å skrive den om uten å få nytt nummer.
	"""
	data = _data(data)
	settings = get_settings(data.company)
	frappe.has_permission("Journal Entry", "create", throw=True)
	if data.get("draft"):
		return update_other_entry(data.draft, data)
	values, rows = _build(data, settings)
	doc = frappe.get_doc(
		dict(doctype="Journal Entry", voucher_type="Journal Entry", company=data.company, accounts=rows, **values)
	).insert()
	return dict(doctype=doc.doctype, name=doc.name)


@frappe.whitelist(methods=["POST"])
def update_other_entry(name, data):
	data = _data(data)
	doc, settings = _manual_draft(name, data.get("company"))
	values, rows = _build(data, settings)
	for field, value in values.items():
		doc.set(field, value)
	doc.set("accounts", rows)
	doc.save()
	return dict(doctype=doc.doctype, name=doc.name)


@frappe.whitelist()
def other_entry_status(name):
	"""Hva som mangler før bilaget kan bokføres: `{balanced, has_reason, has_attachment, can_post, missing: [str]}`."""
	doc = frappe.get_doc("Journal Entry", name)
	doc.check_permission("read")
	get_settings(doc.company)
	if doc.voucher_type != "Journal Entry" or not is_manual(doc):
		frappe.throw("Dette er ikke et annet bilag.")
	balanced = abs(flt(doc.total_debit) - flt(doc.total_credit)) < 0.005 and flt(doc.total_debit) > 0
	has_reason = bool((doc.get("enk_manual_reason") or "").strip())
	has_attachment = bool(
		frappe.db.exists("File", {"attached_to_doctype": "Journal Entry", "attached_to_name": name, "is_private": 1})
	)
	missing = []
	if not balanced:
		missing.append("Debet og kredit må være like.")
	if not has_reason:
		missing.append("Oppgi begrunnelse for føringen.")
	if not has_attachment:
		missing.append("Legg ved kildebilag (privat fil).")
	return dict(
		balanced=balanced,
		has_reason=has_reason,
		has_attachment=has_attachment,
		can_post=doc.docstatus == 0 and not missing,
		missing=missing,
	)
