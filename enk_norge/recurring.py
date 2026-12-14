"""Faste fakturaer: samme faktura hver måned, laget som kladd for kontroll.

En fast faktura har kunde, linjer, kundens referanse og en dag i måneden. Den daglige jobben lager
kladden for hver periode som er kommet. Den bokfører og sender aldri; det gjør brukeren fra kladden.

Perioden er en kalendermåned. «Advance» fakturerer måneden kladden lages i, «Arrears» forrige måned.
Hver periode lages én gang: `last_period` flyttes fram når kladden er laget, så en slettet kladd
ikke kommer tilbake. Er jobben nede noen dager, tar neste kjøring igjen periodene som mangler.
"""

import frappe
from frappe.utils import add_days, add_months, cint, flt, getdate, today

MAX_CATCH_UP = 12
MONTHS = (
	"januar",
	"februar",
	"mars",
	"april",
	"mai",
	"juni",
	"juli",
	"august",
	"september",
	"oktober",
	"november",
	"desember",
)


def _month(value):
	return getdate(value).replace(day=1)


def period_label(period):
	period = getdate(period)
	return f"{MONTHS[period.month - 1]} {period.year}"


def generation_date(config, period):
	"""Dagen kladden for perioden lages."""
	base = _month(period) if config.billing == "Advance" else add_months(_month(period), 1)
	return base.replace(day=cint(config.day_of_month) or 1)


def next_period(config):
	if config.last_period:
		return max(add_months(_month(config.last_period), 1), _month(config.first_period))
	return _month(config.first_period)


def due_periods(config, on):
	periods = []
	period = next_period(config)
	while generation_date(config, period) <= getdate(on) and len(periods) < MAX_CATCH_UP:
		periods.append(period)
		period = add_months(period, 1)
	return periods


def validate_recurring(doc):
	if not 1 <= cint(doc.day_of_month) <= 28:
		frappe.throw("Velg en dag mellom 1 og 28, så den finnes i alle måneder.")
	if not 0 <= cint(doc.due_days) <= 120:
		frappe.throw("Betalingsfristen må være mellom 0 og 120 dager.")
	if doc.billing not in ("Advance", "Arrears"):
		frappe.throw("Velg om fakturaen gjelder denne eller forrige måned.")
	if not doc.items:
		frappe.throw("Legg inn minst én linje.")
	for row in doc.items:
		if not (row.description or "").strip():
			frappe.throw("Hver linje må ha en beskrivelse.")
		if flt(row.quantity) <= 0 or flt(row.unit_price) < 0:
			frappe.throw("Antall må være større enn null, og prisen kan ikke være negativ.")
	address = frappe.get_doc("Address", doc.customer_address)
	if not any(link.link_doctype == "Customer" and link.link_name == doc.customer for link in address.links):
		frappe.throw("Fakturaadressen tilhører ikke valgt kunde.")
	doc.first_period = _month(doc.first_period)
	doc.customer_reference = (doc.customer_reference or "").strip()[:140] or None


def _existing(config, period):
	return frappe.db.get_value(
		"Sales Invoice",
		{"enk_recurring_invoice": config.name, "enk_recurring_period": period, "docstatus": ["!=", 2]},
		"name",
	)


def _ensure_fiscal_year(company, posting):
	"""ERPNext avviser fakturaer utenfor et regnskapsår. Januarkladden skal ikke stoppe av det."""
	from erpnext.accounts.utils import get_fiscal_year

	if get_fiscal_year(posting, company=company, raise_on_missing=False):
		return
	frappe.db.sql("select name from `tabDocType` where name='Fiscal Year' for update")
	if get_fiscal_year(posting, company=company, raise_on_missing=False):
		return
	year = str(posting.year)
	if frappe.db.exists("Fiscal Year", year):
		frappe.throw(f"Regnskapsåret {year} finnes, men er ikke åpent for foretaket. Kontroller regnskapsåret.")
	frappe.get_doc(
		dict(doctype="Fiscal Year", year=year, year_start_date=f"{year}-01-01", year_end_date=f"{year}-12-31")
	).insert(ignore_permissions=True)


def make_draft(config, period, posting):
	"""Lager kladden for én periode, eller gir den som finnes. Flytter `last_period` fram.
	Fakturadatoen er dagen kladden lages, også når jobben tar igjen en tidligere måned."""
	from enk_norge.api import create_sale

	period = _month(period)
	name = _existing(config, period)
	if not name:
		posting = getdate(posting)
		_ensure_fiscal_year(config.company, posting)
		end = add_days(add_months(period, 1), -1)
		label = period_label(period)
		name = create_sale(
			dict(
				company=config.company,
				customer=config.customer,
				customer_address=config.customer_address,
				posting_date=str(posting),
				delivery_date=str(period if config.billing == "Advance" else end),
				due_date=str(add_days(posting, cint(config.due_days))),
				description=f"{config.title}, {label}",
				customer_reference=config.customer_reference,
				items=[
					dict(
						description=row.description.replace("{periode}", label),
						quantity=str(flt(row.quantity)),
						unit_price=str(flt(row.unit_price, 2)),
					)
					for row in config.items
				],
			)
		)["name"]
		frappe.db.set_value(
			"Sales Invoice", name, {"enk_recurring_invoice": config.name, "enk_recurring_period": period}
		)
	if not config.last_period or _month(config.last_period) < period:
		config.db_set({"last_period": period, "last_invoice": name})
	return name


def generate_all(on=None):
	"""Planlagt jobb: lager kladder for faste fakturaer der perioden er kommet."""
	on = getdate(on or today())
	for name in frappe.get_all("ENK Recurring Invoice", filters={"active": 1}, pluck="name"):
		config = frappe.get_doc("ENK Recurring Invoice", name)
		for period in due_periods(config, on):
			frappe.db.savepoint("enk_recurring")
			try:
				make_draft(config, period, on)
				frappe.db.commit()
			except Exception:
				frappe.db.rollback(save_point="enk_recurring")
				frappe.log_error(
					title=f"Fast faktura {config.title} for {period_label(period)} ble ikke laget"
				)
				break


def _summary(config):
	period = next_period(config)
	return dict(
		name=config.name,
		title=config.title,
		customer=config.customer,
		active=bool(config.active),
		billing=config.billing,
		day_of_month=cint(config.day_of_month),
		due_days=cint(config.due_days),
		customer_address=config.customer_address,
		customer_reference=config.customer_reference,
		first_period=str(config.first_period),
		amount=str(flt(sum(flt(row.quantity) * flt(row.unit_price) for row in config.items), 2)),
		next_period=str(period),
		next_label=period_label(period),
		next_date=str(generation_date(config, period)),
		last_invoice=config.last_invoice,
		items=[
			dict(
				description=row.description,
				quantity=flt(row.quantity),
				unit_price=str(flt(row.unit_price, 2)),
			)
			for row in config.items
		],
	)


def _load(name):
	config = frappe.get_doc("ENK Recurring Invoice", name)
	config.check_permission("read")
	return config


@frappe.whitelist()
def list_recurring(company):
	from enk_norge.setup import get_settings

	get_settings(company)
	return [
		_summary(frappe.get_doc("ENK Recurring Invoice", name))
		for name in frappe.get_list(
			"ENK Recurring Invoice", filters={"company": company}, pluck="name", order_by="title asc"
		)
	]


@frappe.whitelist()
def get_recurring(name):
	return _summary(_load(name))


@frappe.whitelist(methods=["POST"])
def save_recurring(data, name=None):
	"""Lager eller endrer en fast faktura. Endringer gjelder kladder som lages etterpå."""
	from enk_norge.setup import get_settings

	data = frappe._dict(frappe.parse_json(data) if isinstance(data, str) else data)
	if name:
		config = frappe.get_doc("ENK Recurring Invoice", name)
		config.check_permission("write")
	else:
		get_settings(data.company)
		config = frappe.new_doc("ENK Recurring Invoice")
		config.company = data.company
	for field in (
		"title",
		"customer",
		"customer_address",
		"customer_reference",
		"billing",
		"day_of_month",
		"due_days",
		"first_period",
	):
		if field in data:
			config.set(field, data[field])
	if "active" in data:
		config.active = 1 if cint(data.active) else 0
	if "items" in data:
		config.set("items", [])
		for row in data["items"] or []:
			row = frappe._dict(row)
			config.append(
				"items",
				dict(
					description=(row.description or "").strip(),
					quantity=flt(row.get("quantity", row.get("qty", 1))),
					unit_price=flt(row.get("unit_price", row.get("rate")), 2),
				),
			)
	config.save()
	return _summary(config)


@frappe.whitelist(methods=["POST"])
def generate_now(name):
	"""Lager kladden for neste periode nå, også før dagen den ellers lages."""
	config = _load(name)
	config.check_permission("write")
	frappe.has_permission("Sales Invoice", "create", throw=True)
	period = next_period(config)
	if period > add_months(_month(today()), 1):
		frappe.throw("Neste periode er mer enn en måned fram i tid.")
	return dict(doctype="Sales Invoice", name=make_draft(config, period, today()))


@frappe.whitelist()
def template_from_invoice(name):
	"""Utgangspunkt for en ny fast faktura fra en eksisterende faktura."""
	doc = frappe.get_doc("Sales Invoice", name)
	doc.check_permission("read")
	return dict(
		title=(doc.enk_delivery_description or doc.items[0].description or "").split("\n")[0][:140],
		customer=doc.customer,
		customer_address=doc.customer_address,
		customer_reference=doc.po_no,
		due_days=max(0, (getdate(doc.due_date) - getdate(doc.posting_date)).days) if doc.due_date else 14,
		items=[
			dict(description=row.description, quantity=flt(row.qty), unit_price=str(flt(row.rate, 2)))
			for row in doc.items
		],
	)
