"""EHF for ENK-fakturaer: fra Sales Invoice til validert UBL.

Byggingen og reglene ligger i `ehf.py` og `ehf_rules.py`. Her leses bilaget. En kladd får
samme nummer som den bokførte fakturaen, så forhåndsvisningen av kladden viser nøyaktig den
EHF-en som sendes etter bokføring.
"""

import frappe
from frappe.utils import cstr, flt, getdate

from enk_norge import ehf, ehf_rules

# NO-R-002 gjelder AS, ASA og filialer (foretaksregisterloven § 10-2), ikke ENK.
IGNORED_WARNINGS = ("[NO-R-002]",)


def rules_dir():
	return frappe.get_site_path("private", "enk_ehf_rules")


def prepare_rules():
	"""Hentes ved migrate, så en manglende nettverkstilgang vises ved deploy og ikke ved sending."""
	try:
		ehf_rules.prepare(rules_dir())
	except Exception:
		frappe.log_error(title="EHF-reglene kunne ikke klargjøres")


def _date(value):
	return str(getdate(value)) if value else None


def _seller(doc):
	if doc.get("enk_invoice_snapshot"):
		data = frappe._dict(frappe.parse_json(doc.enk_invoice_snapshot))
	else:
		from enk_norge.setup import get_settings

		settings = get_settings(doc.company)
		data = frappe._dict(
			settings.as_dict()
			| {
				"vat_registered": bool(settings.vat_registered),
				"company_name": doc.company,
				"email": frappe.db.get_value("Company", doc.company, "email"),
			}
		)
	return data


def _period(doc):
	periods = {(row.get("service_start_date"), row.get("service_end_date")) for row in doc.items}
	if len(periods) == 1:
		start, end = next(iter(periods))
		if start and end:
			return _date(start), _date(end)
	if doc.get("from_date") and doc.get("to_date"):
		return _date(doc.from_date), _date(doc.to_date)
	return None, None


def _buyer_reference(doc):
	if doc.po_no or not (doc.is_return and doc.return_against):
		return cstr(doc.po_no)
	# Eldre kreditnotaer fikk ikke kundens referanse fra fakturaen.
	return cstr(frappe.db.get_value("Sales Invoice", doc.return_against, "po_no"))


def invoice_model(doc, pdf=None):
	"""Fakturamodellen `ehf.build` trenger. Kreditnotaens negative beløp snus til positive."""
	seller = _seller(doc)
	address = (
		frappe.db.get_value(
			"Address",
			doc.customer_address,
			["address_line1", "address_line2", "pincode", "city", "country"],
			as_dict=True,
		)
		or frappe._dict()
	)
	country = frappe.db.get_value("Country", address.country, "code") if address.country else None
	treatment = doc.get("enk_tax_treatment")
	rate = int(treatment.split()[1]) if treatment and treatment.startswith("Domestic") else 0
	start, end = _period(doc)
	model = dict(
		kind="credit_note" if doc.is_return else "invoice",
		number=doc.name,
		issue_date=_date(doc.posting_date),
		due_date=None if doc.is_return else _date(doc.due_date),
		currency=doc.currency,
		buyer_reference=_buyer_reference(doc),
		note=cstr(doc.get("enk_delivery_description")),
		delivery_date=_date(doc.get("enk_delivery_date")),
		period_start=start,
		period_end=end,
		tax_treatment=treatment,
		exemption_reason=cstr(doc.get("enk_tax_reason")),
		seller=dict(
			name=seller.company_name or doc.company,
			org_number=cstr(seller.organization_number).replace(" ", ""),
			vat_registered=bool(seller.vat_registered),
			address_line=seller.address_line,
			postal_code=seller.postal_code,
			city=seller.city,
			phone=seller.phone,
			email=seller.email,
		),
		buyer=dict(
			name=doc.customer_name,
			org_number=cstr(
				doc.get("tax_id") or frappe.db.get_value("Customer", doc.customer, "tax_id")
			).replace(" ", ""),
			address_line1=address.address_line1,
			address_line2=address.address_line2,
			postal_code=address.pincode,
			city=address.city,
			country_code=(country or "").upper() or None,
		),
		payment=dict(account=seller.bank_account),
		lines=[
			dict(
				name=row.item_name or row.description,
				description=frappe.utils.strip_html(cstr(row.description)),
				qty=abs(flt(row.qty)),
				unit=row.uom,
				price=abs(flt(row.rate)),
				amount=abs(flt(row.amount, 2)),
				vat_rate=rate,
			)
			for row in doc.items
		],
		expected_total=abs(flt(doc.grand_total, 2)),
	)
	if doc.is_return and doc.return_against:
		model["billing_reference"] = dict(
			number=doc.return_against,
			date=_date(frappe.db.get_value("Sales Invoice", doc.return_against, "posting_date")),
		)
	if pdf is not None:
		model["attachment"] = dict(
			filename=f"{doc.name}.pdf".replace(" ", "-").replace("/", "-"), content=pdf
		)
	return model


def build_and_validate(doc, with_pdf=True):
	"""Gir (xml, {"errors", "warnings"}). xml er None når fakturaen ikke kan bygges."""
	pdf = None
	if with_pdf:
		from enk_norge.printing import ENK_PRINT_FORMAT, enk_document_pdf

		pdf = enk_document_pdf(doc, ENK_PRINT_FORMAT)
	model = invoice_model(doc, pdf)
	if errors := ehf.check(model):
		return None, dict(errors=errors, warnings=[])
	xml = ehf.build(model)
	try:
		result = ehf_rules.validate(xml, rules_dir())
	except ehf_rules.RulesUnavailable as error:
		return None, dict(errors=[str(error)], warnings=[])
	result["warnings"] = [w for w in result["warnings"] if not any(code in w for code in IGNORED_WARNINGS)]
	return xml, result


@frappe.whitelist()
def ehf_check(name):
	"""Kontroll av EHF for en kladd eller bokført faktura. Brukes i forhåndsvisningen før godkjenning."""
	doc = frappe.get_doc("Sales Invoice", name)
	doc.check_permission("read")
	_xml, result = build_and_validate(doc, with_pdf=False)
	return result
