"""Prosjekter, og prosjekt på timer og fakturaer."""

import unittest

import frappe

from enk_norge import documents, hours, projects
from enk_norge.tests.test_workflows import WorkflowsTest


class ProjectsTest(unittest.TestCase):
	setUp = WorkflowsTest.setUp
	tearDown = WorkflowsTest.tearDown
	sale = WorkflowsTest.sale

	def project(self, name="Nettbutikk", **extra):
		return projects.create_project(dict(company=self.company, project_name=name, customer=self.customer.name, **extra))

	def log(self, project=None, date="2026-09-01", hours_=2, rate="1000", description="Arbeid"):
		return hours.log_hours(
			dict(
				company=self.company,
				customer=self.customer.name,
				rate=rate,
				date=date,
				hours=hours_,
				description=description,
				project=project,
			)
		)

	def invoice_draft(self):
		sheet = frappe.db.get_value("Timesheet", {"company": self.company, "docstatus": 0}, "name")
		return hours.invoice_hours(
			dict(
				company=self.company,
				timesheet=sheet,
				posting_date="2026-09-30",
				due_date="2026-10-14",
				delivery_description="Konsulenttimer",
			)
		)

	def test_project_crud_and_validation(self):
		created = self.project(expected_end_date="2026-12-31")
		self.assertEqual((created["status"], created["customer_name"], created["hours_total"]), ("open", self.customer.customer_name, 0))
		with self.assertRaises(frappe.ValidationError):
			self.project()
		with self.assertRaises(frappe.ValidationError):
			projects.create_project(dict(company=self.company, project_name=" "))
		with self.assertRaises(frappe.ValidationError):
			self.project("Feil dato", expected_start_date="2026-05-01", expected_end_date="2026-04-01")
		updated = projects.update_project(created["name"], dict(project_name="Nettbutikk 2", notes="Fiktivt notat"))
		self.assertEqual((updated["project_name"], updated["notes"]), ("Nettbutikk 2", "Fiktivt notat"))
		self.assertEqual(projects.set_project_status(created["name"], "completed")["status"], "completed")
		self.assertEqual(projects.list_projects(self.company, status="open"), [])
		self.assertEqual(len(projects.list_projects(self.company, status="completed")), 1)
		self.assertEqual(projects.list_projects(self.company, search="ingen-treff"), [])
		self.assertEqual(projects.set_project_status(created["name"], "open")["status"], "open")
		projects.delete_project(created["name"])
		self.assertFalse(frappe.db.exists("Project", created["name"]))

	def test_hours_and_invoices_are_attributed_to_project(self):
		project = self.project()["name"]
		other = self.project("Annet prosjekt")["name"]
		self.log(project, hours_=2)
		self.log(project, date="2026-09-02", hours_=3, rate="1200")
		self.log(other, hours_=1)
		rows = hours.list_hours(self.company, project=project)["rows"]
		self.assertEqual(len(rows), 2)
		self.assertTrue(all(row["project"] == project for row in rows))
		self.assertEqual({row["project_name"] for row in rows}, {"Nettbutikk"})
		listed = {row["name"]: row for row in projects.list_projects(self.company)}
		self.assertEqual((listed[project]["hours_total"], listed[project]["hours_unbilled"]), (5, 5))
		self.assertEqual(listed[project]["amount_unbilled"], "5600.0")
		self.assertEqual((listed[project]["invoiced_net"], listed[project]["draft_net"]), ("0.0", "0.0"))
		with self.assertRaises(frappe.ValidationError):
			projects.delete_project(project)

	def test_single_project_sheet_gives_invoice_project_and_billed_numbers(self):
		project = self.project()["name"]
		self.log(project, hours_=2)
		self.log(project, date="2026-09-02", hours_=3, rate="1200")
		draft = self.invoice_draft()
		invoice = frappe.get_doc("Sales Invoice", draft["name"])
		self.assertEqual(invoice.project, project)
		row = projects.list_projects(self.company)[0]
		self.assertEqual((row["draft_net"], row["invoiced_net"]), ("5600.0", "0.0"))
		self.assertEqual(documents.get_document("Sales Invoice", invoice.name)["project"], project)
		documents.submit_document("Sales Invoice", invoice.name)
		row = projects.list_projects(self.company)[0]
		self.assertEqual((row["hours_billed"], row["hours_unbilled"], row["invoiced_net"], row["draft_net"]), (5, 0, "5600.0", "0.0"))
		self.assertEqual(row["amount_unbilled"], "0.0")
		detail = projects.project_detail(project)
		self.assertEqual({r["state"] for r in detail["hours"]}, {"billed"})
		self.assertEqual([d.name for d in detail["documents"]], [invoice.name])
		self.assertEqual([d.name for d in documents.list_documents(self.company, "sales", project=project)], [invoice.name])
		self.assertEqual(documents.list_documents(self.company, "sales", project="finnes-ikke"), [])

	def test_mixed_projects_on_one_sheet_leave_invoice_without_project(self):
		first, second = self.project()["name"], self.project("Annet prosjekt")["name"]
		self.log(first)
		self.log(second, date="2026-09-02")
		draft = self.invoice_draft()
		self.assertIsNone(frappe.db.get_value("Sales Invoice", draft["name"], "project"))

	def test_project_survives_row_edit_reopen_and_draft_refill(self):
		project = self.project()["name"]
		other = self.project("Annet prosjekt")["name"]
		self.log(project)
		row = hours.list_hours(self.company)["rows"][0]
		# Redigering uten prosjektfelt beholder prosjektet.
		hours.update_hours(dict(timesheet=row["timesheet"], row=row["row"], date="2026-09-01", hours="4", rate="1000", description="Endret"))
		row = hours.list_hours(self.company)["rows"][0]
		self.assertEqual((row["project"], row["hours"]), (project, 4))
		draft = self.invoice_draft()
		row = hours.list_hours(self.company)["rows"][0]
		self.assertEqual(row["state"], "draft")
		# Rediger time på kladd: kladden skrives på nytt, og prosjektet følger med.
		hours.update_hours(dict(timesheet=row["timesheet"], row=row["row"], date="2026-09-01", hours="5", rate="1000", description="Endret igjen"))
		row = hours.list_hours(self.company)["rows"][0]
		self.assertEqual((row["project"], row["hours"], row["invoice"]), (project, 5, draft["name"]))
		self.assertEqual(frappe.db.get_value("Sales Invoice", draft["name"], "project"), project)
		# Bytt prosjekt eksplisitt på kladden.
		hours.update_hours(dict(timesheet=row["timesheet"], row=row["row"], date="2026-09-01", hours="5", rate="1000", description="Endret igjen", project=other))
		row = hours.list_hours(self.company)["rows"][0]
		self.assertEqual(row["project"], other)
		self.assertEqual(frappe.db.get_value("Sales Invoice", draft["name"], "project"), other)
		# Rediger hele kladden via fakturaen.
		edit = documents.get_document("Sales Invoice", draft["name"])["hours_edit"]
		self.assertEqual(edit["logs"][0]["project"], other)
		hours.update_hours_invoice(draft["name"], dict(logs=edit["logs"]))
		self.assertEqual(frappe.db.get_value("Sales Invoice", draft["name"], "project"), other)
		# Slett kladden: timene blir ufakturerte, og prosjektet beholdes når de flyttes tilbake.
		documents.delete_draft("Sales Invoice", draft["name"])
		row = hours.list_hours(self.company)["rows"][0]
		self.assertEqual(row["state"], "unbilled")
		hours.update_hours(dict(timesheet=row["timesheet"], row=row["row"], date="2026-09-01", hours="6", rate="1000", description="Flyttet"))
		row = hours.list_hours(self.company)["rows"][0]
		self.assertEqual((row["project"], row["hours"]), (other, 6))

	def test_project_must_match_company_and_customer(self):
		other_customer = frappe.get_doc(
			dict(doctype="Customer", customer_name="Annen kunde " + self.customer.name[-4:], customer_type="Company", customer_group="Commercial", territory="Norway")
		).insert()
		foreign = projects.create_project(dict(company=self.company, project_name="Andres", customer=other_customer.name))["name"]
		with self.assertRaises(frappe.ValidationError):
			self.log(foreign)
		general = projects.create_project(dict(company=self.company, project_name="Uten kunde"))["name"]
		self.log(general)
		with self.assertRaises(frappe.ValidationError):
			projects.update_project(general, dict(customer=other_customer.name))
		own = self.project()["name"]
		self.log(own)
		with self.assertRaises(frappe.ValidationError):
			projects.update_project(own, dict(customer=other_customer.name))
		with self.assertRaises(frappe.ValidationError):
			projects.check_project("annet-foretak", general)
		frappe.db.set_value("Project", own, "status", "Cancelled")
		with self.assertRaises(frappe.ValidationError):
			self.log(own)

	def test_sale_can_be_attached_to_project(self):
		project = self.project()["name"]
		draft = self.sale(project=project)
		self.assertEqual(documents.get_document("Sales Invoice", draft.name)["edit"]["project"], project)
		posted = documents.submit_document("Sales Invoice", draft.name)
		self.assertEqual(posted["project"], project)
		row = projects.list_projects(self.company)[0]
		self.assertEqual(row["invoiced_net"], "10000.0")
		with self.assertRaises(frappe.ValidationError):
			self.sale(project="finnes-ikke")
