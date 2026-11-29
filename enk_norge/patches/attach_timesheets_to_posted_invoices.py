"""Legg timelisten ved bokførte timefakturaer som mangler den."""

import frappe

from enk_norge.printing import attach_timesheet


def execute():
	companies = frappe.get_all("ENK Settings", pluck="name")
	if not companies:
		return
	invoices = frappe.get_all(
		"Sales Invoice",
		filters={"docstatus": 1, "is_return": 0, "company": ["in", companies]},
		pluck="name",
	)
	for name in invoices:
		if not frappe.db.exists("Sales Invoice Timesheet", {"parent": name}):
			continue
		try:
			attach_timesheet(frappe.get_doc("Sales Invoice", name))
			frappe.db.commit()
		except Exception:
			frappe.db.rollback()
			frappe.log_error(f"Kunne ikke legge timeliste ved {name}", frappe.get_traceback())
