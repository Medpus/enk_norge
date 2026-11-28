"""Tilbud til kunder.

ERPNexts Quotation er dokumentet. Tilbudet er aldri innsendt (det gir ingen føringer i hovedboken),
så status lagres i `enk_quote_status`: Draft, Sent, Accepted og Declined. «Utløpt» er en visning
av sendt tilbud som er forbi «gyldig til». Fakturaen lages med `create_sale`, så den får samme
kontroller som en vanlig faktura.
"""

import frappe
from frappe.utils import add_days, flt, getdate, today

from enk_norge.api import _data, _registered, _sale_lines
from enk_norge.setup import get_settings

STATES = {"Draft": "draft", "Sent": "sent", "Accepted": "accepted", "Declined": "declined"}
STATUSES = ("draft", "sent", "accepted", "declined", "expired")
TREATMENTS = (
	"Domestic 25",
	"Domestic 15",
	"Domestic 12",
	"Not registered",
	"Export services",
	"Exempt",
)
# Fakturaen får ordinær avgiftsbehandling ut fra datoen, så disse to lagres ikke som valg.
AUTOMATIC_TREATMENTS = ("Not registered", "Domestic 25")
QUOTE_FORMAT = "ENK Tilbud"
DEFAULT_PAYMENT_DAYS = 14


def _load(name, ptype="read", for_update=False):
	doc = frappe.get_doc("Quotation", name, for_update=for_update)
	doc.check_permission(ptype)
	get_settings(doc.company)
	if doc.quotation_to != "Customer" or not frappe.db.exists("ENK Settings", doc.company):
		frappe.throw("Tilbudet hører ikke til ENK-regnskapet.")
	return doc


def _invoice_of(doc):
	"""Fakturaen tilbudet er gjort om til, hvis den fortsatt finnes og ikke er annullert."""
	name = doc.get("enk_invoice")
	if name and frappe.db.get_value("Sales Invoice", name, "docstatus") in (0, 1):
		return name
	return None


def _status(doc):
	state = STATES.get(doc.get("enk_quote_status") or "Draft", "draft")
	if state == "sent" and doc.valid_till and getdate(doc.valid_till) < getdate(today()):
		return "expired"
	return state


def _treatment(data, settings, posting, address, customer):
	treatment = data.get("tax_treatment") or ("Domestic 25" if _registered(settings, posting) else "Not registered")
	if treatment not in TREATMENTS:
		frappe.throw("Avgiftsbehandlingen støttes ikke for tilbud.")
	if treatment.startswith("Domestic") and not _registered(settings, posting):
		frappe.throw("Foretaket er ikke MVA-registrert på tilbudsdatoen.")
	if treatment == "Not registered" and _registered(settings, posting):
		frappe.throw("Foretaket er MVA-registrert. Velg riktig avgiftsbehandling.")
	if treatment == "Exempt" and not (data.get("tax_reason") or "").strip():
		frappe.throw("Oppgi regel og begrunnelse for at leveransen er unntatt fra MVA.")
	if address.country != "Norway" and treatment != "Export services":
		frappe.throw("Utenlandssalg krever eksplisitt avgiftsbehandling.")
	if treatment == "Export services" and (address.country == "Norway" or customer.customer_type != "Company"):
		frappe.throw("Eksport gjelder fjernleverbare tjenester til utenlandske bedrifter.")
	return treatment


def _values(data, settings, existing=None):
	"""Felter og rader for tilbudet. Kontrollerer kunde, adresse, datoer, linjer og avgiftsbehandling."""
	customer = frappe.get_doc("Customer", data.customer)
	customer.check_permission("read")
	address = frappe.get_doc("Address", data.customer_address)
	address.check_permission("read")
	if not any(row.link_doctype == "Customer" and row.link_name == customer.name for row in address.links):
		frappe.throw("Adressen tilhører ikke valgt kunde.")
	date = getdate(data.transaction_date or today())
	if not data.valid_till:
		frappe.throw("Oppgi hvor lenge tilbudet er gyldig.")
	valid_till = getdate(data.valid_till)
	if valid_till < date:
		frappe.throw("Tilbudet kan ikke utløpe før tilbudsdatoen.")
	treatment = _treatment(data, settings, date, address, customer)
	lines = _sale_lines(data)
	values = dict(
		quotation_to="Customer",
		party_name=customer.name,
		company=settings.company,
		customer_address=address.name,
		transaction_date=date,
		valid_till=valid_till,
		currency="NOK",
		conversion_rate=1,
		selling_price_list="ENK Selling",
		price_list_currency="NOK",
		plc_conversion_rate=1,
		order_type="Sales",
		disable_rounded_total=1,
		enk_tax_treatment=treatment,
		enk_tax_reason=(data.get("tax_reason") or "").strip() or None if treatment == "Exempt" else None,
		enk_delivery_description=(data.get("description") or "").strip() or None,
	)
	items = [
		dict(
			item_name=line["description"][:140],
			description=line["description"],
			qty=float(line["qty"]),
			uom="Nos",
			rate=float(line["rate"]),
		)
		for line in lines
	]
	taxes = []
	if treatment.startswith("Domestic"):
		taxes.append(
			dict(
				charge_type="On Net Total",
				account_head=settings.output_vat_account,
				description="Merverdiavgift",
				rate=int(treatment.split()[1]),
			)
		)
	return values, items, taxes


def _customer_check(data):
	if not data.customer or not data.customer_address:
		frappe.throw("Velg kunde og fakturaadresse.")


@frappe.whitelist(methods=["POST"])
def create_quote(data):
	"""Lag tilbud (kladd). Returnerer `{doctype, name}`."""
	data = _data(data)
	settings = get_settings(data.company)
	frappe.has_permission("Quotation", "create", throw=True)
	_customer_check(data)
	values, items, taxes = _values(data, settings)
	doc = frappe.get_doc(dict(doctype="Quotation", items=items, taxes=taxes, **values)).insert()
	return dict(doctype=doc.doctype, name=doc.name)


@frappe.whitelist(methods=["POST"])
def update_quote(name, data):
	"""Endre et tilbud som ikke er gjort om til faktura, avslått eller akseptert."""
	data = _data(data)
	doc = _load(name, "write", for_update=True)
	if _invoice_of(doc) or STATES.get(doc.enk_quote_status or "Draft") not in ("draft", "sent"):
		frappe.throw("Bare tilbud som ikke er akseptert, avslått eller gjort om til faktura kan endres.")
	settings = get_settings(doc.company)
	_customer_check(data)
	values, items, taxes = _values(data, settings)
	for field, value in values.items():
		doc.set(field, value)
	doc.set("items", items)
	doc.set("taxes", taxes)
	doc.save()
	return dict(doctype=doc.doctype, name=doc.name)


def _lines(doc):
	return [
		dict(description=row.description or row.item_name, qty=flt(row.qty), rate=str(flt(row.rate, 2)), amount=str(flt(row.amount, 2)))
		for row in doc.items
	]


def _edit_values(doc):
	treatment = doc.get("enk_tax_treatment") or ""
	return dict(
		customer=doc.party_name,
		customer_address=doc.customer_address,
		transaction_date=str(doc.transaction_date),
		valid_till=str(doc.valid_till) if doc.valid_till else None,
		description=doc.get("enk_delivery_description"),
		tax_treatment="" if treatment in AUTOMATIC_TREATMENTS else treatment,
		tax_reason=doc.get("enk_tax_reason"),
		items=[
			dict(description=row.description, quantity=str(flt(row.qty)), unit_price=str(flt(row.rate, 2)))
			for row in doc.items
		],
	)


def _summary(doc):
	from enk_norge.mailing import mail_log

	invoice = _invoice_of(doc)
	state = STATES.get(doc.get("enk_quote_status") or "Draft", "draft")
	editable = (
		not invoice and state in ("draft", "sent") and frappe.has_permission("Quotation", "write", doc)
	)
	log = mail_log("Quotation", doc.name)
	return dict(
		doctype="Quotation",
		name=doc.name,
		company=doc.company,
		customer=doc.party_name,
		customer_name=doc.customer_name,
		customer_address=doc.customer_address,
		transaction_date=str(doc.transaction_date),
		valid_till=str(doc.valid_till) if doc.valid_till else None,
		status=_status(doc),
		state=state,
		currency=doc.currency,
		net_total=str(flt(doc.net_total, 2)),
		tax_total=str(flt(doc.total_taxes_and_charges, 2)),
		grand_total=str(flt(doc.grand_total, 2)),
		tax_treatment=doc.get("enk_tax_treatment"),
		description=doc.get("enk_delivery_description"),
		lines=_lines(doc),
		invoice=invoice,
		sent_at=log[0]["sent_at"] if log else None,
		mail_log=log,
		print_format=QUOTE_FORMAT,
		can_edit=bool(editable),
		can_delete=bool(not invoice and frappe.has_permission("Quotation", "delete", doc)),
		can_convert=bool(not invoice and state != "declined" and frappe.has_permission("Sales Invoice", "create")),
		edit=_edit_values(doc) if editable else None,
	)


@frappe.whitelist()
def get_quote(name):
	return _summary(_load(name))


@frappe.whitelist()
def list_quotes(company, status=None, search="", party=None, limit=50):
	"""Tilbud for foretaket, nyeste først. Hver rad har `status` (draft, sent, accepted, declined, expired)."""
	from enk_norge.mailing import sent_info

	get_settings(company)
	if status and status not in STATUSES:
		frappe.throw("Ukjent status.")
	limit = min(max(int(limit or 50), 1), 200)
	filters = [["company", "=", company], ["quotation_to", "=", "Customer"]]
	if party:
		filters.append(["party_name", "=", party])
	search = (search or "").strip()
	or_filters = {"name": ["like", f"%{search}%"], "customer_name": ["like", f"%{search}%"]} if search else None
	rows = frappe.get_list(
		"Quotation",
		filters=filters,
		or_filters=or_filters,
		fields=[
			"name",
			"party_name as customer",
			"customer_name",
			"transaction_date",
			"valid_till",
			"grand_total",
			"enk_quote_status",
			"enk_invoice",
		],
		order_by="transaction_date desc, creation desc",
		limit_page_length=0,
	)
	sent = sent_info("Quotation", [row.name for row in rows])
	result = []
	for row in rows:
		quote_status = _status(row)
		if status and quote_status != status:
			continue
		result.append(
			dict(
				name=row.name,
				customer=row.customer,
				customer_name=row.customer_name,
				transaction_date=str(row.transaction_date),
				valid_till=str(row.valid_till) if row.valid_till else None,
				total=str(flt(row.grand_total, 2)),
				status=quote_status,
				invoice=_invoice_of(row),
				sent_at=sent.get(row.name, {}).get("sent_at"),
			)
		)
	return result[:limit]


@frappe.whitelist()
def quote_counts(company):
	"""Antall tilbud per status og samlet verdi av tilbud som venter på svar."""
	get_settings(company)
	counts = dict.fromkeys(("all",) + STATUSES, 0)
	open_value = 0.0
	for row in frappe.get_list(
		"Quotation",
		filters={"company": company, "quotation_to": "Customer"},
		fields=["name", "valid_till", "grand_total", "enk_quote_status"],
		limit_page_length=0,
	):
		status = _status(row)
		counts["all"] += 1
		counts[status] += 1
		if status == "sent":
			open_value += flt(row.grand_total)
	return dict(counts=counts, open_value=str(flt(open_value, 2)))


@frappe.whitelist(methods=["POST"])
def set_quote_status(name, status):
	"""Marker et tilbud som sendt, akseptert eller avslått. Returnerer tilbudet."""
	doc = _load(name, "write", for_update=True)
	if status not in ("sent", "accepted", "declined"):
		frappe.throw("Velg sendt, akseptert eller avslått.")
	if _invoice_of(doc):
		frappe.throw("Tilbudet er gjort om til faktura og kan ikke endre status.")
	doc.db_set("enk_quote_status", status.capitalize(), update_modified=False)
	doc.reload()
	return _summary(doc)


@frappe.whitelist(methods=["POST"])
def delete_quote(name):
	doc = _load(name, "delete", for_update=True)
	if _invoice_of(doc):
		frappe.throw("Tilbudet er gjort om til faktura og kan ikke slettes.")
	company = doc.company
	frappe.delete_doc("Quotation", name)
	return dict(company=company)


@frappe.whitelist(methods=["POST"])
def quote_to_invoice(name, posting_date=None, due_date=None, delivery_date=None):
	"""Lag fakturakladd fra tilbudet. Et nytt kall gir samme kladd så lenge den ikke er annullert."""
	from enk_norge.api import create_sale

	doc = _load(name, "read")
	frappe.db.sql("select name from `tabCompany` where name=%s for update", doc.company)
	doc = _load(name, "write", for_update=True)
	if existing := _invoice_of(doc):
		return dict(doctype="Sales Invoice", name=existing, reused=True)
	if STATES.get(doc.enk_quote_status or "Draft") == "declined":
		frappe.throw("Tilbudet er avslått. Sett det til akseptert før du lager faktura.")
	posting = getdate(posting_date or today())
	treatment = doc.get("enk_tax_treatment")
	result = create_sale(
		dict(
			company=doc.company,
			customer=doc.party_name,
			customer_address=doc.customer_address,
			posting_date=str(posting),
			delivery_date=str(getdate(delivery_date or posting)),
			due_date=str(getdate(due_date or add_days(posting, DEFAULT_PAYMENT_DAYS))),
			description=doc.get("enk_delivery_description"),
			items=[
				dict(description=row.description or row.item_name, quantity=str(flt(row.qty)), unit_price=str(flt(row.rate, 2)))
				for row in doc.items
			],
			tax_treatment=None if treatment in AUTOMATIC_TREATMENTS else treatment,
			tax_reason=doc.get("enk_tax_reason") if treatment == "Exempt" else None,
		)
	)
	doc.db_set({"enk_invoice": result["name"], "enk_quote_status": "Accepted"}, update_modified=False)
	return dict(result, quote=doc.name)
