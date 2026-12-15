"""Faste fakturaer: samme faktura hver måned, laget som kladd for kontroll.

En fast faktura har kunde, linjer, kundens referanse og en dag i måneden. Den daglige jobben lager
kladden for hver periode som er kommet. Den bokfører og sender aldri; det gjør brukeren fra kladden.

Perioden er en kalendermåned. «Advance» fakturerer måneden kladden lages i, «Arrears» forrige måned.
Fakturadatoen ligger i perioden ved forskudd og i måneden etter ved etterskudd, så inntekten havner
i riktig måned uten egne periodiseringsbilag. Hver periode lages én gang: `last_period` flyttes fram
når kladden er laget, så en slettet kladd ikke kommer tilbake. Er jobben nede noen dager, tar neste
kjøring igjen periodene som mangler. `end_period` er siste måned som faktureres.

En fast faktura startes fra fakturaskjemaet (`start_from_invoice`): fakturaen som lagres er første
periode, og avtalen lages i samme transaksjon, så natten ikke lager en ny faktura for samme måned.
"""

import re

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


def _ended(config, period):
	return bool(config.end_period) and _month(period) > _month(config.end_period)


def invoice_period(billing, posting):
	"""Måneden en faktura med denne datoen gjelder."""
	month = _month(posting)
	return month if billing == "Advance" else add_months(month, -1)


def due_periods(config, on):
	periods = []
	period = next_period(config)
	while (
		not _ended(config, period)
		and generation_date(config, period) <= getdate(on)
		and len(periods) < MAX_CATCH_UP
	):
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
	for row in doc.items:
		if row.product and frappe.db.get_value("Item", row.product, "enk_company") != doc.company:
			frappe.throw("Produktet hører ikke til foretaket.")
	if doc.end_period:
		doc.end_period = _month(doc.end_period)
		if doc.end_period < _month(doc.first_period):
			frappe.throw("Siste måned kan ikke være før første måned.")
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


def make_draft(config, period, posting):
	"""Lager kladden for én periode, eller gir den som finnes. Flytter `last_period` fram.
	Fakturadatoen er dagen kladden lages, også når jobben tar igjen en tidligere måned."""
	from enk_norge.api import create_sale
	from enk_norge.setup import ensure_fiscal_year

	period = _month(period)
	name = _existing(config, period)
	if not name:
		posting = getdate(posting)
		ensure_fiscal_year(config.company, posting)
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
						product=row.product,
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


def prepare_first_invoice(data, posting, billing):
	"""Linjene fra skjemaet blir mal for den faste fakturaen, og første faktura får måneden fylt inn,
	slik de neste får. Gir malen og navnet. Endrer `data.items` og `data.description`."""
	if billing not in ("Advance", "Arrears"):
		frappe.throw("Velg om fakturaen gjelder denne eller forrige måned.")
	label = period_label(invoice_period(billing, posting))
	rows = data.get("items")
	if isinstance(rows, str):
		rows = frappe.parse_json(rows)
	if not rows:
		rows = [dict(description=data.description, quantity=data.get("quantity", 1), unit_price=data.get("unit_price"))]
		data.description = None
	templates = []
	for row in rows:
		row = dict(row)
		lines = (row.get("description") or "").strip().split("\n")
		# Måneden brukeren skrev selv blir {periode}, så neste faktura ikke gjentar den.
		lines = [re.sub(re.escape(label), "{periode}", line, flags=re.IGNORECASE) for line in lines]
		monthly = row.get("product") and frappe.db.get_value("Item", row["product"], "enk_billing_interval") == "Month"
		if monthly and not any("{periode}" in line for line in lines):
			lines[0] = f"{lines[0]} {{periode}}"
		templates.append(dict(row, description="\n".join(lines)))
	title = re.sub(r"\s*\{periode\}\s*", " ", templates[0]["description"].split("\n")[0]).strip(" ,") if templates else ""
	data["items"] = [dict(row, description=row["description"].replace("{periode}", label)) for row in templates]
	if not (data.get("description") or "").strip() and title:
		data["description"] = f"{title}, {label}"
	return templates, title


def follow_first_draft(data, posting):
	"""Første kladd bestemmer første måned. Flyttes fakturadatoen før neste måned er laget, følger
	måneden i teksten og den faste fakturaen med. Endrer `data.items`; gir det `apply_first_draft`
	skal lagre etter at kladden er lagret. Senere kladder behandles som vanlige kladder."""
	name = data.get("draft")
	invoice = name and frappe.db.get_value(
		"Sales Invoice", name, ["posting_date", "enk_recurring_invoice", "enk_recurring_period"], as_dict=True
	)
	if not invoice or not invoice.enk_recurring_invoice or getdate(invoice.posting_date) == getdate(posting):
		return None
	config = frappe.db.get_value(
		"ENK Recurring Invoice", invoice.enk_recurring_invoice, ["name", "start_invoice", "billing", "end_period"], as_dict=True
	)
	if not config or config.start_invoice != name:
		return None
	if frappe.db.exists(
		"Sales Invoice", {"enk_recurring_invoice": config.name, "name": ["!=", name], "docstatus": ["!=", 2]}
	):
		return None
	old, new = getdate(invoice.enk_recurring_period), invoice_period(config.billing, posting)
	if config.end_period and new > _month(config.end_period):
		frappe.throw(
			f"Den faste fakturaen slutter {period_label(config.end_period)}. Velg en tidligere fakturadato, "
			"eller endre siste måned i den faste fakturaen først."
		)
	if new != old:
		swap = lambda text: re.sub(re.escape(period_label(old)), period_label(new), text or "", flags=re.IGNORECASE)
		rows = data.get("items")
		if isinstance(rows, str):
			rows = frappe.parse_json(rows)
		if rows:
			data["items"] = [dict(row, description=swap(row.get("description"))) for row in rows]
		if data.get("description"):
			data["description"] = swap(data.description)
	return dict(config=config.name, period=new, day=min(getdate(posting).day, 28))


def apply_first_draft(invoice, follow):
	if not follow:
		return
	frappe.db.set_value(
		"ENK Recurring Invoice",
		follow["config"],
		{"first_period": follow["period"], "last_period": follow["period"], "day_of_month": follow["day"]},
	)
	frappe.db.set_value("Sales Invoice", invoice.name, "enk_recurring_period", follow["period"])


def drop_if_unused(config_name, deleted_invoice):
	"""Slettes første kladd før neste måned er laget, har den faste fakturaen aldri vært i bruk og
	slettes også. Gir True når den ble slettet."""
	if frappe.db.get_value("ENK Recurring Invoice", config_name, "start_invoice") != deleted_invoice:
		return False
	if frappe.db.exists("Sales Invoice", {"enk_recurring_invoice": config_name}):
		return False
	frappe.delete_doc("ENK Recurring Invoice", config_name)
	return True


def remember_reference(invoice):
	"""Mangler den faste fakturaen «Deres ref.», tar den referansen brukeren skriver på en av
	fakturaene den har laget. Ellers ville hver ny kladd mangle den, og EHF krever den."""
	config = invoice.get("enk_recurring_invoice")
	reference = (invoice.get("po_no") or "").strip()[:140]
	if config and reference and not frappe.db.get_value("ENK Recurring Invoice", config, "customer_reference"):
		frappe.db.set_value("ENK Recurring Invoice", config, "customer_reference", reference)


def start_from_invoice(invoice, billing="Advance", title=None, lines=None):
	"""Gjør en fakturakladd til første periode i en ny fast faktura. Kalles i samme transaksjon som
	kladden lagres, så avtalen og fakturaen enten lages sammen eller ikke i det hele tatt.
	`lines` er malen fra `prepare_first_invoice`; uten den brukes fakturalinjene som de er."""
	if invoice.get("enk_recurring_invoice"):
		return invoice.enk_recurring_invoice
	if billing not in ("Advance", "Arrears"):
		frappe.throw("Velg om fakturaen gjelder denne eller forrige måned.")
	if invoice.docstatus != 0 or invoice.is_return:
		frappe.throw("Bare en ny fakturakladd kan bli fast faktura.")
	if (invoice.currency or "NOK") != "NOK" or invoice.enk_tax_treatment not in ("Not registered", "Domestic 25"):
		frappe.throw("Fast faktura støtter vanlige norske salg i NOK. Fjern avgiftsvalget eller valutaen.")
	if invoice.get("enk_payment_method") not in (None, "", "Unpaid"):
		frappe.throw("Et salg som allerede er betalt kan ikke gjentas. Velg «Ikke betalt ennå».")
	if any(row.get("enable_deferred_revenue") for row in invoice.items):
		frappe.throw("Fast faktura hver måned trenger ikke periodisering. Fjern abonnementsperioden.")
	period = invoice_period(billing, invoice.posting_date)
	day = min(getdate(invoice.posting_date).day, 28)
	first_line = (invoice.items[0].description or "").split("\n")[0].strip()
	config = frappe.get_doc(
		dict(
			doctype="ENK Recurring Invoice",
			company=invoice.company,
			title=((title or "").strip() or first_line or invoice.customer)[:140],
			customer=invoice.customer,
			customer_address=invoice.customer_address,
			customer_reference=invoice.po_no,
			billing=billing,
			day_of_month=day,
			due_days=max(0, (getdate(invoice.due_date) - getdate(invoice.posting_date)).days),
			first_period=period,
			items=[
				dict(
					product=row.get("product") or None,
					description=row["description"],
					quantity=flt(row.get("quantity", row.get("qty", 1))),
					unit_price=flt(row.get("unit_price", row.get("rate")), 2),
				)
				for row in lines
			]
			if lines
			else [
				dict(
					product=row.get("enk_product"),
					description=row.description,
					quantity=flt(row.qty),
					unit_price=flt(row.rate, 2),
				)
				for row in invoice.items
			],
		)
	)
	config.insert()
	config.db_set({"last_period": period, "last_invoice": invoice.name, "start_invoice": invoice.name})
	frappe.db.set_value(
		"Sales Invoice", invoice.name, {"enk_recurring_invoice": config.name, "enk_recurring_period": period}
	)
	return config.name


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


def _amount(config):
	return flt(sum(flt(row.quantity) * flt(row.unit_price) for row in config.items), 2)


def _summary(config):
	period = next_period(config)
	ended = _ended(config, period)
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
		end_period=str(config.end_period) if config.end_period else None,
		ended=ended,
		amount=str(_amount(config)),
		next_period=None if ended else str(period),
		next_label=None if ended else period_label(period),
		next_date=None if ended else str(generation_date(config, period)),
		last_invoice=config.last_invoice,
		items=[
			dict(
				product=row.product,
				description=row.description,
				quantity=flt(row.quantity),
				unit_price=str(flt(row.unit_price, 2)),
			)
			for row in config.items
		],
	)


def _history(config):
	"""Fakturaene avtalen har laget, nyeste først, med status for kontroll og rapport."""
	rows = frappe.get_list(
		"Sales Invoice",
		filters={"enk_recurring_invoice": config.name, "docstatus": ["!=", 2]},
		fields=[
			"name",
			"enk_recurring_period",
			"posting_date",
			"docstatus",
			"status",
			"grand_total",
			"outstanding_amount",
			"enk_ehf_status",
		],
		order_by="enk_recurring_period desc, creation desc",
		limit_page_length=24,
	)
	from enk_norge.mailing import sent_info
	from enk_norge.peppol import sent_info as ehf_sent

	names = [row.name for row in rows]
	mailed = sent_info("Sales Invoice", names)
	ehf = ehf_sent(names)
	return [
		dict(
			name=row.name,
			sent_at=max(filter(None, [mailed.get(row.name, {}).get("sent_at"), ehf.get(row.name)]), default=None),
			period=str(row.enk_recurring_period),
			label=period_label(row.enk_recurring_period),
			posting_date=str(row.posting_date),
			docstatus=row.docstatus,
			status=row.status,
			grand_total=str(flt(row.grand_total, 2)),
			outstanding=str(flt(row.outstanding_amount, 2)),
			ehf_status=row.enk_ehf_status,
		)
		for row in rows
	]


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
	config = _load(name)
	return dict(_summary(config), history=_history(config))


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
		"end_period",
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
					product=row.get("product") or None,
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
	if _ended(config, period):
		frappe.throw("Den faste fakturaen er avsluttet. Alle måneder er fakturert.")
	if period > add_months(_month(today()), 1):
		frappe.throw("Neste periode er mer enn en måned fram i tid.")
	if config.billing == "Arrears":
		if add_months(period, 1) > getdate(today()):
			frappe.throw("Etterskudd faktureres når måneden er over.")
		posting = getdate(today())
	else:
		# Fakturadatoen skal ligge i måneden den gjelder, også når kladden lages før.
		posting = max(getdate(today()), period)
	return dict(doctype="Sales Invoice", name=make_draft(config, period, posting))


@frappe.whitelist()
def template_from_invoice(name):
	"""Utgangspunkt for en ny fast faktura fra en eksisterende faktura."""
	doc = frappe.get_doc("Sales Invoice", name)
	doc.check_permission("read")
	if doc.get("enk_recurring_invoice"):
		frappe.throw("Fakturaen er allerede laget fra en fast faktura.")
	# Fakturaen dekker sin egen måned, så den faste fakturaen starter måneden etter.
	return dict(
		first_period=str(add_months(invoice_period("Advance", doc.posting_date), 1)),
		title=(doc.enk_delivery_description or doc.items[0].description or "").split("\n")[0][:140],
		customer=doc.customer,
		customer_address=doc.customer_address,
		customer_reference=doc.po_no,
		due_days=max(0, (getdate(doc.due_date) - getdate(doc.posting_date)).days) if doc.due_date else 14,
		items=[
			dict(
				product=row.get("enk_product"),
				description=row.description,
				quantity=flt(row.qty),
				unit_price=str(flt(row.rate, 2)),
			)
			for row in doc.items
		],
	)


def outdated_prices(item_code):
	"""Aktive faste fakturaer der produktet har en annen pris enn produktet nå."""
	price = flt(frappe.db.get_value("Item", item_code, "standard_rate"), 2)
	return frappe.db.sql(
		"""select distinct parent from `tabENK Recurring Invoice Item` row
		join `tabENK Recurring Invoice` config on config.name = row.parent
		where row.product = %s and config.active = 1 and round(row.unit_price, 2) != %s""",
		(item_code, price),
		pluck=True,
	)


@frappe.whitelist(methods=["POST"])
def apply_product_price(item_code):
	"""Gir aktive faste fakturaer produktets nye pris. Gjelder kladder som lages etterpå."""
	from enk_norge.products import _load as load_product

	item = load_product(item_code)
	updated = []
	for name in outdated_prices(item.name):
		config = frappe.get_doc("ENK Recurring Invoice", name)
		config.check_permission("write")
		for row in config.items:
			if row.product == item.name:
				row.unit_price = flt(item.standard_rate, 2)
		config.save()
		updated.append(config.name)
	return dict(updated=len(updated))
