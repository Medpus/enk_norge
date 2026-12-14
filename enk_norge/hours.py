"""Timeføring for ENK-siden.

ERPNexts Timesheet er fortsatt timegrunnlaget. Hver kunde har én åpen kladd som timene
samles i, og den sendes inn når timene faktureres.
"""

from datetime import timedelta

import frappe
from frappe.utils import flt, get_datetime, getdate

from enk_norge.api import _data
from enk_norge.setup import get_settings

HOURS_ITEM = "ENK Konsulenttimer"
# Brukeren har ikke sendt prosjekt, så raden beholder det den har fra før.
_KEEP = "__keep__"


def hours_item():
	if not frappe.db.exists("Item", HOURS_ITEM):
		from enk_norge.parties import _root

		if not frappe.db.count("Item Group"):
			# ENK-veiviseren kjører ikke ERPNexts fulle eksempeloppsett, så varetreet kan være tomt.
			frappe.get_doc(dict(doctype="Item Group", item_group_name="All Item Groups", is_group=1)).insert(
				ignore_permissions=True
			)
		group = _root("Item Group", "Services")
		# Fast teknisk vare for timefakturaer. Brukeren skal ikke trenge varerettigheter for å føre timer.
		frappe.get_doc(
			dict(
				doctype="Item",
				item_code=HOURS_ITEM,
				item_name="Konsulenttimer",
				description="Konsulenttimer",
				item_group=group,
				stock_uom="Hour" if frappe.db.exists("UOM", "Hour") else "Nos",
				is_stock_item=0,
				is_sales_item=1,
				is_purchase_item=0,
			)
		).insert(ignore_permissions=True)
	return HOURS_ITEM


def _positive(value, label, maximum=None):
	number = flt(value)
	if number <= 0 or (maximum and number > maximum):
		frappe.throw(f"Oppgi gyldig {label}.")
	return number


def _summary(timesheet):
	return dict(
		timesheet=timesheet.name,
		customer=timesheet.customer,
		customer_name=frappe.db.get_value("Customer", timesheet.customer, "customer_name"),
		docstatus=timesheet.docstatus,
		hours=flt(timesheet.total_billable_hours) - flt(timesheet.total_billed_hours),
		amount=str(flt(timesheet.total_billable_amount) - flt(timesheet.total_billed_amount)),
		logs=[
			dict(
				row=row.name,
				date=str(getdate(row.from_time)),
				hours=flt(row.hours),
				rate=str(flt(row.billing_rate)),
				amount=str(flt(row.billing_amount)),
				description=row.description,
				project=row.get("project"),
			)
			for row in timesheet.time_logs
			if row.is_billable and not row.sales_invoice
		],
	)


def _day_start(logs, work_date):
	"""Timer samme dag legges etter hverandre, så ERPNext ikke ser dem som overlappende."""
	start = get_datetime(f"{work_date} 08:00:00")
	for row in logs:
		if row.to_time and getdate(row.from_time) == work_date:
			start = max(start, get_datetime(row.to_time))
	return start


def _time_log(start, hours, rate, description, project=None):
	# ERPNext regner bare ut beløpet i nettleserskjemaet når ingen aktivitetstype har sats.
	amount = flt(hours * rate, 2)
	return dict(
		from_time=start,
		hours=hours,
		to_time=start + timedelta(hours=hours),
		is_billable=1,
		billing_hours=hours,
		billing_rate=rate,
		billing_amount=amount,
		base_billing_rate=rate,
		base_billing_amount=amount,
		description=description,
		project=project,
	)


def _check_projects(company, customer, projects):
	from enk_norge.projects import check_project

	for project in {p for p in projects if p and p != _KEEP}:
		check_project(company, project, customer)


@frappe.whitelist()
def open_hours(company):
	get_settings(company)
	names = frappe.get_list(
		"Timesheet",
		filters={"company": company, "docstatus": ["<", 2], "customer": ["is", "set"], "per_billed": ["<", 100]},
		pluck="name",
		order_by="modified desc",
	)
	result = []
	for name in names:
		summary = _summary(frappe.get_doc("Timesheet", name))
		if summary["logs"]:
			result.append(summary)
	return result


STATES = ("unbilled", "draft", "billed")


@frappe.whitelist()
def list_hours(company, state=None, customer=None, from_date=None, to_date=None, project=None):
	"""Alle fakturerbare timer med tilstand: unbilled, draft (på ENK-fakturakladd) eller billed."""
	from enk_norge.documents import _status

	get_settings(company)
	if state and state not in STATES:
		frappe.throw("Ukjent tilstand.")
	filters = {"company": company, "docstatus": ["<", 2], "customer": ["is", "set"]}
	if customer:
		filters["customer"] = customer
	timesheets = [
		frappe.get_doc("Timesheet", name)
		for name in frappe.get_list("Timesheet", filters=filters, pluck="name", limit_page_length=0)
	]
	# Timene ligger bare på kladdefakturaen via fakturaens timesheet-rader. Bokførte timer har sales_invoice satt.
	links = frappe.get_all(
		"Sales Invoice Timesheet",
		filters={"time_sheet": ["in", [t.name for t in timesheets] or [""]]},
		fields=["parent", "timesheet_detail"],
	)
	drafts = {
		row.name
		for row in frappe.get_list(
			"Sales Invoice",
			filters={"name": ["in", [link.parent for link in links] or [""]], "docstatus": 0},
			fields=["name"],
		)
	}
	on_draft = {link.timesheet_detail: link.parent for link in links if link.parent in drafts}
	billed_names = {log.sales_invoice for t in timesheets for log in t.time_logs if log.sales_invoice}
	invoices = {
		row.name: row
		for row in frappe.get_list(
			"Sales Invoice",
			filters={"name": ["in", list(billed_names) or [""]]},
			fields=["name", "docstatus", "is_return", "outstanding_amount", "due_date"],
		)
	}
	customer_names = {
		row.name: row.customer_name
		for row in frappe.get_all(
			"Customer",
			filters={"name": ["in", list({t.customer for t in timesheets}) or [""]]},
			fields=["name", "customer_name"],
		)
	}
	# Prosjektet vises med navnet sitt i listen, ikke med nummeret.
	project_names = {
		row.name: row.project_name
		for row in frappe.get_all(
			"Project",
			filters={"name": ["in", list({log.project for t in timesheets for log in t.time_logs if log.get("project")}) or [""]]},
			fields=["name", "project_name"],
		)
	}
	locked_sheets = {
		t.name
		for t in timesheets
		if t.docstatus == 1 and (any(log.sales_invoice for log in t.time_logs) or _has_posted_invoice(t.name))
	}
	rows, latest_rate = [], {}
	for timesheet in timesheets:
		for log in timesheet.time_logs:
			if not log.is_billable:
				continue
			day = getdate(log.from_time)
			if log.sales_invoice:
				row_state, invoice = "billed", log.sales_invoice
			elif log.name in on_draft:
				row_state, invoice = "draft", on_draft[log.name]
			else:
				row_state, invoice = "unbilled", None
			if flt(log.billing_rate) and (timesheet.customer not in latest_rate or latest_rate[timesheet.customer][0] < get_datetime(log.from_time)):
				latest_rate[timesheet.customer] = (get_datetime(log.from_time), str(flt(log.billing_rate)))
			if (project and log.get("project") != project) or (state and row_state != state) or (from_date and day < getdate(from_date)) or (to_date and day > getdate(to_date)):
				continue
			if row_state == "billed":
				invoice_status = _status("Sales Invoice", invoices[invoice]) if invoice in invoices else None
			else:
				invoice_status = "draft" if invoice else None
			rows.append(
				dict(
					timesheet=timesheet.name,
					row=log.name,
					date=str(day),
					from_time=str(get_datetime(log.from_time)),
					customer=timesheet.customer,
					customer_name=customer_names.get(timesheet.customer) or timesheet.customer,
					description=log.description,
					project=log.get("project"),
					project_name=project_names.get(log.get("project"), log.get("project")),
					hours=flt(log.hours),
					rate=str(flt(log.billing_rate)),
					amount=str(flt(log.billing_amount)),
					state=row_state,
					invoice=invoice,
					invoice_status=invoice_status,
					# Ufakturerte timer i en timesheet med bokført faktura kan bare faktureres på nytt, ikke endres.
					locked=row_state == "unbilled" and timesheet.name in locked_sheets,
				)
			)
	rows.sort(key=lambda row: (row["date"], row["from_time"]), reverse=True)
	for row in rows:
		row.pop("from_time")
	return dict(rows=rows, rates={name: value[1] for name, value in latest_rate.items()})


@frappe.whitelist(methods=["POST"])
def log_hours(data):
	data = _data(data)
	get_settings(data.company)
	frappe.get_doc("Customer", data.customer).check_permission("read")
	hours = _positive(data.hours, "antall timer", 24)
	rate = _positive(data.rate, "timepris")
	description = (data.description or "").strip()
	if not description:
		frappe.throw("Beskriv hva timene gjelder.")
	work_date = getdate(data.date)
	project = data.get("project") or None
	_check_projects(data.company, data.customer, [project])
	name = frappe.db.get_value(
		"Timesheet", {"company": data.company, "customer": data.customer, "docstatus": 0}, "name"
	)
	if name:
		timesheet = frappe.get_doc("Timesheet", name)
		timesheet.check_permission("write")
	else:
		frappe.has_permission("Timesheet", "create", throw=True)
		timesheet = frappe.new_doc("Timesheet")
		timesheet.update(dict(company=data.company, customer=data.customer, currency="NOK"))
	timesheet.append(
		"time_logs", _time_log(_day_start(timesheet.time_logs, work_date), hours, rate, description, project)
	)
	timesheet.save()
	return _summary(timesheet)


BILLED_MESSAGE = "Fakturerte timer rettes med kreditnota."


def _clean_log(values):
	values = frappe._dict(values)
	if not values.get("date"):
		frappe.throw("Oppgi dato.")
	description = (values.get("description") or "").strip()
	if not description:
		frappe.throw("Beskriv hva timene gjelder.")
	return dict(
		row=values.get("row"),
		date=getdate(values.date),
		hours=_positive(values.get("hours"), "antall timer", 24),
		rate=_positive(values.get("rate"), "timepris"),
		description=description,
		project=_KEEP if values.get("project", _KEEP) == _KEEP else (values.get("project") or None),
	)


def _layout(logs):
	"""Timene legges etter hverandre per dag fra 08:00, så ERPNext ikke ser dem som overlappende."""
	next_start, result = {}, []
	for log in logs:
		start = next_start.get(log["date"]) or get_datetime(f"{log['date']} 08:00:00")
		result.append(_time_log(start, log["hours"], log["rate"], log["description"], log.get("project")))
		next_start[log["date"]] = start + timedelta(hours=log["hours"])
	return result


def _log_values(log):
	return dict(
		row=log.name,
		date=str(getdate(log.from_time)),
		hours=flt(log.hours),
		rate=str(flt(log.billing_rate)),
		amount=str(flt(log.billing_amount)),
		description=log.description,
		project=log.get("project"),
	)


def _draft_invoice(timesheet):
	"""Fakturakladden som har timesheetens timer, hvis den finnes."""
	parents = frappe.get_all("Sales Invoice Timesheet", filters={"time_sheet": timesheet}, pluck="parent")
	return frappe.db.get_value("Sales Invoice", {"name": ["in", parents or [""]], "docstatus": 0}, "name")


def _has_posted_invoice(timesheet):
	parents = frappe.get_all("Sales Invoice Timesheet", filters={"time_sheet": timesheet}, pluck="parent")
	return bool(frappe.db.exists("Sales Invoice", {"name": ["in", parents or [""]], "docstatus": 1}))


def _find_log(timesheet, row):
	log = next((log for log in timesheet.time_logs if log.name == row), None)
	if not log:
		frappe.throw("Timen finnes ikke.")
	return log


def _open_timesheet(company, customer):
	name = frappe.db.get_value("Timesheet", {"company": company, "customer": customer, "docstatus": 0}, "name")
	if name:
		timesheet = frappe.get_doc("Timesheet", name)
		timesheet.check_permission("write")
		return timesheet
	frappe.has_permission("Timesheet", "create", throw=True)
	timesheet = frappe.new_doc("Timesheet")
	timesheet.update(dict(company=company, customer=customer, currency="NOK"))
	return timesheet


def _reopen(timesheet):
	"""Flytt de ufakturerte timene i en innsendt timesheet til kundens åpne kladd-timesheet.

	Den innsendte timesheeten kan ikke endres, så den kanselleres. Det går bare når ingen
	bokført faktura peker på den. Returnerer kladd-timesheeten og nye radnavn per gammelt radnavn.
	"""
	if any(log.sales_invoice for log in timesheet.time_logs) or _has_posted_invoice(timesheet.name):
		frappe.throw("Timene hører til en bokført faktura og kan ikke endres. Fakturer dem på nytt eller før nye timer.")
	target = _open_timesheet(timesheet.company, timesheet.customer)
	first = len(target.time_logs)
	moved = [log for log in timesheet.time_logs if log.is_billable]
	for log in moved:
		target.append(
			"time_logs",
			_time_log(
				_day_start(target.time_logs, getdate(log.from_time)),
				flt(log.hours),
				flt(log.billing_rate),
				log.description,
				log.get("project"),
			),
		)
	target.save()
	timesheet.cancel()
	return target, {old.name: new.name for old, new in zip(moved, target.time_logs[first:], strict=True)}


def _pack(timesheet, days):
	"""Legg dagens timer etter hverandre på nytt etter en endring, i rekkefølgen de har."""
	for day in days:
		start = get_datetime(f"{day} 08:00:00")
		for log in sorted((log for log in timesheet.time_logs if getdate(log.from_time) == day), key=lambda log: log.from_time):
			log.from_time = start
			log.to_time = start + timedelta(hours=flt(log.hours))
			start = log.to_time


def _edit_row(timesheet, row, values):
	log = _find_log(timesheet, row)
	old_day = getdate(log.from_time)
	if values["date"] != old_day:
		# Flyttede timer havner sist på den nye dagen.
		log.from_time = get_datetime(f"{values['date']} 23:59:59")
	amount = flt(values["hours"] * values["rate"], 2)
	log.update(
		dict(
			hours=values["hours"],
			billing_hours=values["hours"],
			billing_rate=values["rate"],
			billing_amount=amount,
			base_billing_rate=values["rate"],
			base_billing_amount=amount,
			description=values["description"],
		)
	)
	if values.get("project") != _KEEP:
		log.project = values.get("project")
	_pack(timesheet, {old_day, values["date"]})


def _update_invoice(draft, data):
	"""Skriv en timebasert fakturakladd på nytt med endrede timer. Returnerer ny timesheet og nye radnavn per gammelt radnavn."""
	from enk_norge.billing import refill_timesheet_invoice_draft

	get_settings(draft.company)
	draft.check_permission("write")
	if draft.docstatus != 0 or not (draft.get("enk_external_id") or "").startswith("timesheet:"):
		frappe.throw("Bare fakturakladder laget fra timer kan redigeres her.")
	sheets = {row.time_sheet for row in draft.timesheets}
	if len(sheets) != 1:
		frappe.throw("Kladden har ikke ett entydig timegrunnlag.")
	old = frappe.get_doc("Timesheet", sheets.pop())
	if old.docstatus != 1 or old.customer != draft.customer or any(log.sales_invoice for log in old.time_logs):
		frappe.throw("Timegrunnlaget kan ikke endres. Slett kladden og fakturer timene på nytt.")
	logs = data.get("logs")
	if isinstance(logs, str):
		logs = frappe.parse_json(logs)
	if not isinstance(logs, list) or len(logs) > 500:
		frappe.throw("Ugyldige timer.")
	if not logs:
		frappe.throw("Kladden må ha minst én time. Slett kladden i stedet.")
	known = {log.name for log in old.time_logs if log.is_billable}
	cleaned = [_clean_log(entry) for entry in logs]
	given = [log["row"] for log in cleaned if log["row"]]
	if len(given) != len(set(given)) or not set(given) <= known:
		frappe.throw("Timene tilhører ikke kladden.")
	old_projects = {log.name: log.get("project") for log in old.time_logs}
	for log in cleaned:
		if log["project"] == _KEEP:
			log["project"] = old_projects.get(log["row"]) if log["row"] else None
	_check_projects(draft.company, draft.customer, [log["project"] for log in cleaned])
	# Stabil sortering: rekkefølgen innen dagen beholdes, nye timer havner sist.
	order = sorted(range(len(cleaned)), key=lambda i: cleaned[i]["date"])
	cleaned = [cleaned[i] for i in order]
	if "extra_lines" in data:
		# Ugyldige ekstralinjer skal stoppes før den gamle timesheeten kanselleres.
		from enk_norge.billing import _extra_items

		_extra_items(data)
	old.cancel()
	new = frappe.get_doc(
		dict(
			doctype="Timesheet",
			company=old.company,
			customer=old.customer,
			currency="NOK",
			amended_from=old.name,
			time_logs=_layout(cleaned),
		)
	).insert()
	new.submit()
	billing = dict(
		company=draft.company,
		timesheet=new.name,
		customer=draft.customer,
		customer_address=draft.customer_address,
		item_code=hours_item(),
		posting_date=data.get("posting_date") or str(draft.posting_date),
		due_date=data.get("due_date") or str(draft.due_date),
		delivery_date=str(max(log["date"] for log in cleaned)),
		delivery_description=data.get("delivery_description") or draft.enk_delivery_description,
		tax_treatment=(data.get("tax_treatment") or None) if "tax_treatment" in data else draft.enk_tax_treatment,
		tax_reason=(data.get("tax_reason") or None) if "tax_reason" in data else draft.enk_tax_reason,
		customer_reference=data.get("customer_reference") if "customer_reference" in data else draft.get("po_no"),
	)
	# Uten extra_lines beholdes produkt- og fritekstlinjene som står på kladden.
	if "extra_lines" in data:
		billing["extra_lines"] = data.get("extra_lines")
	refill_timesheet_invoice_draft(draft, billing)
	return new, {log["row"]: new.time_logs[index].name for index, log in enumerate(cleaned) if log["row"]}


def _row_context(timesheet, row):
	"""(tilstand, kladd) for en time: unbilled_draft, unbilled_submitted, draft eller billed."""
	log = _find_log(timesheet, row)
	if timesheet.docstatus == 2:
		frappe.throw("Timene tilhører en kansellert timeliste.")
	if log.sales_invoice:
		return "billed", None
	if timesheet.docstatus == 0:
		return "unbilled", None
	invoice = _draft_invoice(timesheet.name)
	return ("draft", invoice) if invoice else ("unbilled_submitted", None)


def _draft_logs(timesheet):
	return [_log_values(log) for log in timesheet.time_logs if log.is_billable and not log.sales_invoice]


@frappe.whitelist(methods=["POST"])
def update_hours(data):
	"""Endre dato, timer, pris og beskrivelse på én time, uansett om den er ufakturert eller på en kladd."""
	data = _data(data)
	timesheet = frappe.get_doc("Timesheet", data.timesheet)
	get_settings(timesheet.company)
	timesheet.check_permission("write" if timesheet.docstatus == 0 else "read")
	state, invoice = _row_context(timesheet, data.row)
	if state == "billed":
		frappe.throw(BILLED_MESSAGE)
	values = _clean_log(data)
	_check_projects(timesheet.company, timesheet.customer, [values["project"]])
	if state == "draft":
		draft = frappe.get_doc("Sales Invoice", invoice, for_update=True)
		logs = [values | dict(date=str(values["date"])) if log["row"] == data.row else log for log in _draft_logs(timesheet)]
		new, moved = _update_invoice(draft, dict(logs=logs))
		return dict(state="draft", invoice=draft.name, timesheet=new.name, row=moved[data.row])
	row = data.row
	if state == "unbilled_submitted":
		timesheet, moved = _reopen(timesheet)
		row = moved[row]
	_edit_row(timesheet, row, values)
	timesheet.save()
	return dict(state="unbilled", invoice=None, timesheet=timesheet.name, row=row)


@frappe.whitelist(methods=["POST"])
def remove_hours(timesheet, row):
	doc = frappe.get_doc("Timesheet", timesheet)
	get_settings(doc.company)
	doc.check_permission("write" if doc.docstatus == 0 else "read")
	state, invoice = _row_context(doc, row)
	if state == "billed":
		frappe.throw(BILLED_MESSAGE)
	if state == "draft":
		draft = frappe.get_doc("Sales Invoice", invoice, for_update=True)
		logs = [log for log in _draft_logs(doc) if log["row"] != row]
		if not logs:
			frappe.throw("Dette er den siste timen på fakturakladden. Slett kladden i stedet.")
		new, _ = _update_invoice(draft, dict(logs=logs))
		return dict(state="draft", invoice=draft.name, timesheet=new.name)
	if state == "unbilled_submitted":
		doc, moved = _reopen(doc)
		row = moved[row]
	doc.time_logs = [log for log in doc.time_logs if log.name != row]
	if not doc.time_logs:
		frappe.delete_doc("Timesheet", doc.name)
		return None
	doc.save()
	return _summary(doc)


@frappe.whitelist(methods=["POST"])
def update_hours_invoice(invoice, data):
	"""Rediger en timebasert fakturakladd uten å miste fakturanummeret."""
	data = _data(data)
	draft = frappe.get_doc("Sales Invoice", invoice, for_update=True)
	new, _ = _update_invoice(draft, data)
	return dict(doctype="Sales Invoice", name=draft.name, timesheet=new.name)


def hours_edit_values(doc):
	"""Verdiene skjemaet trenger for å redigere en timebasert fakturakladd."""
	if not (doc.get("enk_external_id") or "").startswith("timesheet:"):
		return None
	sheets = {row.time_sheet for row in doc.timesheets}
	if len(sheets) != 1:
		return None
	timesheet = frappe.get_doc("Timesheet", sheets.pop())
	if timesheet.docstatus != 1:
		return None
	return dict(
		customer=doc.customer,
		timesheet=timesheet.name,
		posting_date=str(doc.posting_date) if doc.posting_date else None,
		due_date=str(doc.due_date) if doc.due_date else None,
		delivery_description=doc.enk_delivery_description,
		tax_treatment="" if doc.enk_tax_treatment in ("Not registered", "Domestic 25") else doc.enk_tax_treatment,
		tax_reason=doc.enk_tax_reason,
		customer_reference=doc.get("po_no"),
		logs=_draft_logs(timesheet),
		extra_lines=[
			dict(description=row.description or row.item_name, quantity=str(flt(row.qty)), unit_price=str(flt(row.rate)))
			for row in doc.items
			if row.get("enk_extra_line")
		],
	)


@frappe.whitelist(methods=["POST"])
def invoice_hours(data):
	data = _data(data)
	from enk_norge.billing import create_timesheet_invoice_draft
	from enk_norge.parties import billing_address

	timesheet = frappe.get_doc("Timesheet", data.timesheet)
	get_settings(timesheet.company)
	if timesheet.company != data.company:
		frappe.throw("Timene tilhører et annet foretak.")
	address = billing_address(timesheet.customer)
	if not address:
		frappe.throw("Kunden mangler fakturaadresse. Legg til adressen på kunden først.")
	# Rettighetene sjekkes før hours_item(), som kan opprette varen uten rettighetssjekk.
	timesheet.check_permission("submit" if timesheet.docstatus == 0 else "read")
	item = hours_item()
	if timesheet.docstatus == 0:
		timesheet.submit()
	last_day = max(getdate(row.from_time) for row in timesheet.time_logs if row.is_billable)
	return create_timesheet_invoice_draft(
		dict(
			company=timesheet.company,
			timesheet=timesheet.name,
			customer=timesheet.customer,
			customer_address=address.name,
			item_code=item,
			posting_date=data.posting_date,
			delivery_date=str(last_day),
			delivery_description=data.delivery_description,
			due_date=data.due_date,
			tax_treatment=data.get("tax_treatment"),
			tax_reason=data.get("tax_reason"),
			customer_reference=data.get("customer_reference"),
			**({"extra_lines": data.extra_lines} if data.get("extra_lines") else {}),
		)
	)
