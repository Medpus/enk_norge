"""Prosjekter. Timer og fakturaer kan knyttes til et prosjekt, og oversikten viser fakturert og ufakturert.

ERPNexts Project er dokumentet. Timene bærer prosjektet i `Timesheet Detail.project`. En timefaktura
får prosjektet bare når alle timene på den hører til samme prosjekt.
"""

import frappe
from frappe.utils import flt, getdate

from enk_norge.api import _data
from enk_norge.setup import get_settings

STATUSES = {"open": "Open", "completed": "Completed", "cancelled": "Cancelled"}
STATUS_KEYS = {value: key for key, value in STATUSES.items()}


def check_project(company, project, customer=None):
	"""Kontroller at prosjektet finnes i foretaket og passer kunden. Returnerer prosjektnavnet."""
	doc = frappe.get_doc("Project", project)
	doc.check_permission("read")
	if doc.company != company:
		frappe.throw("Prosjektet tilhører et annet foretak.")
	if doc.customer and customer and doc.customer != customer:
		frappe.throw("Prosjektet tilhører en annen kunde.")
	if doc.status == "Cancelled":
		frappe.throw("Prosjektet er kansellert.")
	return doc.name


def _load(name, ptype="read"):
	doc = frappe.get_doc("Project", name)
	doc.check_permission(ptype)
	get_settings(doc.company)
	return doc


def _clean(value, label):
	value = (value or "").strip()
	if not value:
		frappe.throw(f"Oppgi {label}.")
	return value[:140]


def _customer(value):
	if not value:
		return None
	frappe.get_doc("Customer", value).check_permission("read")
	return value


def _dates(data):
	end = getdate(data.expected_end_date) if data.get("expected_end_date") else None
	start = getdate(data.expected_start_date) if data.get("expected_start_date") else None
	if start and end and end < start:
		frappe.throw("Sluttdatoen kan ikke være før startdatoen.")
	return start, end


def _stats(company, names):
	"""Timer og fakturert beløp per prosjekt. Beløp er tekst med punktum."""
	stats = {
		name: dict(hours_total=0.0, hours_billed=0.0, amount_unbilled=0.0, amount_billed_hours=0.0, invoiced_net=0.0, draft_net=0.0)
		for name in names
	}
	if not names:
		return stats
	for row in frappe.db.sql(
		"""select d.project, d.hours, d.billing_amount, d.sales_invoice
		from `tabTimesheet Detail` d join `tabTimesheet` t on t.name = d.parent
		where t.company = %(company)s and t.docstatus < 2 and d.is_billable = 1 and d.project in %(names)s""",
		dict(company=company, names=tuple(names)),
		as_dict=True,
	):
		item = stats[row.project]
		item["hours_total"] += flt(row.hours)
		if row.sales_invoice:
			item["hours_billed"] += flt(row.hours)
			item["amount_billed_hours"] += flt(row.billing_amount)
		else:
			item["amount_unbilled"] += flt(row.billing_amount)
	for row in frappe.db.sql(
		"""select project, docstatus, sum(base_net_total) net from `tabSales Invoice`
		where company = %(company)s and docstatus < 2 and project in %(names)s group by project, docstatus""",
		dict(company=company, names=tuple(names)),
		as_dict=True,
	):
		stats[row.project]["invoiced_net" if row.docstatus == 1 else "draft_net"] += flt(row.net)
	return stats


def _row(doc, stats):
	customer_name = frappe.db.get_value("Customer", doc.customer, "customer_name") if doc.customer else None
	return dict(
		name=doc.name,
		project_name=doc.project_name,
		customer=doc.customer,
		customer_name=customer_name,
		status=STATUS_KEYS.get(doc.status, "open"),
		expected_start_date=str(doc.expected_start_date) if doc.expected_start_date else None,
		expected_end_date=str(doc.expected_end_date) if doc.expected_end_date else None,
		notes=doc.notes,
		hours_total=flt(stats["hours_total"], 2),
		hours_billed=flt(stats["hours_billed"], 2),
		hours_unbilled=flt(stats["hours_total"] - stats["hours_billed"], 2),
		amount_unbilled=str(flt(stats["amount_unbilled"], 2)),
		invoiced_net=str(flt(stats["invoiced_net"], 2)),
		draft_net=str(flt(stats["draft_net"], 2)),
	)


@frappe.whitelist()
def list_projects(company, status=None, search="", customer=None):
	"""Prosjekter med timer og beløp.

	Hver rad: name, project_name, customer, customer_name, status (open, completed, cancelled),
	hours_total, hours_billed, hours_unbilled (tall), amount_unbilled, invoiced_net (eks. MVA,
	bokførte fakturaer), draft_net (fakturakladder) som tekst med punktum.
	"""
	get_settings(company)
	if status and status not in STATUSES:
		frappe.throw("Ukjent status.")
	filters = {"company": company}
	if status:
		filters["status"] = STATUSES[status]
	if customer:
		filters["customer"] = customer
	search = (search or "").strip()
	docs = frappe.get_list(
		"Project",
		filters=filters,
		or_filters={"project_name": ["like", f"%{search}%"], "name": ["like", f"%{search}%"]} if search else None,
		fields=["name"],
		order_by="modified desc",
		limit_page_length=500,
		pluck="name",
	)
	projects = [frappe.get_doc("Project", name) for name in docs]
	stats = _stats(company, [project.name for project in projects])
	return [_row(project, stats[project.name]) for project in projects]


@frappe.whitelist()
def project_detail(project):
	"""Prosjektet med timene (som `hours.list_hours`) og bilagene (som `documents.list_documents`)."""
	from enk_norge.documents import list_documents
	from enk_norge.hours import list_hours

	doc = _load(project)
	summary = _row(doc, _stats(doc.company, [doc.name])[doc.name])
	summary["hours"] = list_hours(doc.company, project=doc.name)["rows"]
	summary["documents"] = list_documents(doc.company, "sales", project=doc.name)
	return summary


@frappe.whitelist(methods=["POST"])
def create_project(data):
	"""Lag prosjekt. `data`: company, project_name, customer (valgfri), expected_start_date, expected_end_date, notes."""
	data = _data(data)
	get_settings(data.company)
	frappe.has_permission("Project", "create", throw=True)
	start, end = _dates(data)
	name = _clean(data.project_name, "prosjektnavn")
	if frappe.db.exists("Project", {"company": data.company, "project_name": name, "status": ["!=", "Cancelled"]}):
		frappe.throw("Du har allerede et prosjekt med dette navnet.")
	doc = frappe.get_doc(
		dict(
			doctype="Project",
			project_name=name,
			company=data.company,
			customer=_customer(data.get("customer")),
			status="Open",
			expected_start_date=start,
			expected_end_date=end,
			notes=(data.get("notes") or "").strip() or None,
		)
	).insert()
	return _row(doc, _stats(doc.company, [doc.name])[doc.name])


@frappe.whitelist(methods=["POST"])
def update_project(name, data):
	"""Endre navn, kunde, datoer og notat. Kunden kan ikke byttes når prosjektet har timer eller fakturaer."""
	data = _data(data)
	doc = _load(name, "write")
	start, end = _dates(data)
	new_name = _clean(data.get("project_name", doc.project_name), "prosjektnavn")
	customer = _customer(data.get("customer")) if "customer" in data else doc.customer
	if customer != doc.customer and _in_use(doc):
		frappe.throw("Prosjektet har timer eller fakturaer og kan ikke bytte kunde.")
	doc.project_name = new_name
	doc.customer = customer
	doc.expected_start_date = start
	doc.expected_end_date = end
	if "notes" in data:
		doc.notes = (data.notes or "").strip() or None
	doc.save()
	return _row(doc, _stats(doc.company, [doc.name])[doc.name])


@frappe.whitelist(methods=["POST"])
def set_project_status(name, status):
	"""Åpne eller avslutt et prosjekt (`open` eller `completed`)."""
	if status not in ("open", "completed"):
		frappe.throw("Velg åpen eller avsluttet.")
	doc = _load(name, "write")
	doc.status = STATUSES[status]
	doc.is_active = "Yes" if status == "open" else "No"
	doc.save()
	return _row(doc, _stats(doc.company, [doc.name])[doc.name])


def _in_use(doc):
	return bool(
		frappe.db.exists("Timesheet Detail", {"project": doc.name, "parenttype": "Timesheet"})
		or frappe.db.exists("Sales Invoice", {"project": doc.name, "docstatus": ["<", 2]})
	)


@frappe.whitelist(methods=["POST"])
def delete_project(name):
	doc = _load(name, "delete")
	if _in_use(doc):
		frappe.throw("Prosjektet har timer eller fakturaer. Avslutt det i stedet for å slette det.")
	company = doc.company
	frappe.delete_doc("Project", name)
	return dict(company=company)
