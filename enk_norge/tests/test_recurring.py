"""Faste fakturaer som blir kladder hver måned. Bare fiktive data og faste datoer."""

import unittest
from unittest.mock import patch
from uuid import uuid4

import frappe
from frappe.utils import getdate

from enk_norge import recurring
from enk_norge.tests.test_workflows import WorkflowsTest


class RecurringTest(unittest.TestCase):
	tearDown = WorkflowsTest.tearDown

	def setUp(self):
		WorkflowsTest.setUp(self)
		frappe.db.set_value("Customer", self.customer.name, "tax_id", "123456785")
		# Jobben committer per periode. I testen skal alt rulles tilbake.
		patch.object(frappe.db, "commit", lambda: None).start()
		self.addCleanup(patch.stopall)

	def config(self, **overrides):
		data = dict(
			company=self.company,
			title="Drift for fiktiv app",
			customer=self.customer.name,
			customer_address=self.address.name,
			customer_reference="Kari Fiktiv",
			billing="Advance",
			day_of_month=1,
			due_days=14,
			first_period="2026-03-01",
			items=[
				dict(description="Drift og overvåking {periode}", quantity=1, unit_price="2500"),
				dict(description="Lagring", quantity=2, unit_price="100"),
			],
		)
		data.update(overrides)
		return frappe.get_doc("ENK Recurring Invoice", recurring.save_recurring(data)["name"])

	def drafts(self, config):
		return frappe.get_all(
			"Sales Invoice",
			filters={"enk_recurring_invoice": config.name},
			fields=["name", "enk_recurring_period", "posting_date", "docstatus"],
			order_by="enk_recurring_period asc",
		)

	def test_draft_is_made_on_the_day_with_period_text_and_reference(self):
		config = self.config(day_of_month=5)
		recurring.generate_all("2026-03-04")
		self.assertEqual(self.drafts(config), [])
		recurring.generate_all("2026-03-05")
		[row] = self.drafts(config)
		doc = frappe.get_doc("Sales Invoice", row.name)
		self.assertEqual(doc.docstatus, 0)
		self.assertEqual(str(doc.posting_date), "2026-03-05")
		self.assertEqual(str(doc.due_date), "2026-03-19")
		self.assertEqual(str(doc.enk_delivery_date), "2026-03-01")
		self.assertEqual(doc.po_no, "Kari Fiktiv")
		self.assertEqual(doc.enk_delivery_description, "Drift for fiktiv app, mars 2026")
		self.assertEqual(doc.items[0].description, "Drift og overvåking mars 2026")
		self.assertEqual(doc.grand_total, 2700)
		self.assertEqual(
			str(frappe.db.get_value("ENK Recurring Invoice", config.name, "last_period")), "2026-03-01"
		)

	def test_double_run_and_deleted_draft_do_not_make_a_new_one(self):
		config = self.config()
		recurring.generate_all("2026-03-01")
		recurring.generate_all("2026-03-01")
		[row] = self.drafts(config)
		frappe.delete_doc("Sales Invoice", row.name)
		recurring.generate_all("2026-03-20")
		self.assertEqual(self.drafts(config), [])
		recurring.generate_all("2026-04-01")
		self.assertEqual([str(r.enk_recurring_period) for r in self.drafts(config)], ["2026-04-01"])

	def test_arrears_bills_previous_month(self):
		config = self.config(billing="Arrears", first_period="2026-02-01")
		recurring.generate_all("2026-02-28")
		self.assertEqual(self.drafts(config), [])
		recurring.generate_all("2026-03-01")
		[row] = self.drafts(config)
		doc = frappe.get_doc("Sales Invoice", row.name)
		self.assertEqual(str(doc.enk_delivery_date), "2026-02-28")
		self.assertEqual(doc.enk_delivery_description, "Drift for fiktiv app, februar 2026")

	def test_missed_days_catch_up_and_year_changes(self):
		config = self.config(first_period="2026-10-01")
		recurring.generate_all("2027-01-02")
		self.assertEqual(
			[str(r.enk_recurring_period) for r in self.drafts(config)],
			["2026-10-01", "2026-11-01", "2026-12-01", "2027-01-01"],
		)
		config.reload()
		self.assertEqual(recurring.period_label(recurring.next_period(config)), "februar 2027")
		self.assertEqual({str(r.posting_date) for r in self.drafts(config)}, {"2027-01-02"})

	def test_fiscal_years_exist_for_this_year_and_from_december_next_year(self):
		from enk_norge.setup import ensure_fiscal_years

		self.addCleanup(frappe.cache().delete_key, "fiscal_years")
		# 2051 ligger utenfor ERPNexts testår på det lokale testsitet.
		ensure_fiscal_years("2051-11-30")
		self.assertTrue(frappe.db.exists("Fiscal Year", "2051"))
		self.assertFalse(frappe.db.exists("Fiscal Year", "2052"))
		ensure_fiscal_years("2051-12-01")
		ensure_fiscal_years("2051-12-02")
		self.assertEqual(
			frappe.db.get_value("Fiscal Year", "2052", ["year_start_date", "year_end_date"], as_dict=True),
			dict(year_start_date=getdate("2052-01-01"), year_end_date=getdate("2052-12-31")),
		)

	def test_inactive_is_skipped(self):
		config = self.config(active=0)
		recurring.generate_all("2026-03-10")
		self.assertEqual(self.drafts(config), [])

	def test_generated_draft_passes_ehf_rules(self):
		from enk_norge.einvoice import build_and_validate

		config = self.config()
		recurring.generate_all("2026-03-01")
		[row] = self.drafts(config)
		_xml, result = build_and_validate(frappe.get_doc("Sales Invoice", row.name), with_pdf=False)
		self.assertEqual(result["errors"], [], result)

	def test_generate_now_makes_next_period_early_but_not_far_ahead(self):
		config = self.config(first_period="2026-04-01")
		with patch.object(recurring, "today", return_value="2026-03-20"):
			made = recurring.generate_now(config.name)
		doc = frappe.get_doc("Sales Invoice", made["name"])
		self.assertEqual(str(doc.posting_date), "2026-03-20")
		self.assertEqual(str(doc.enk_recurring_period), "2026-04-01")
		recurring.generate_all("2026-04-01")
		self.assertEqual(len(self.drafts(config)), 1)
		config = self.config(first_period="2026-06-01")
		with (
			patch.object(recurring, "today", return_value="2026-03-20"),
			self.assertRaises(frappe.ValidationError),
		):
			recurring.generate_now(config.name)

	def test_validation(self):
		with self.assertRaises(frappe.ValidationError):
			self.config(day_of_month=31)
		with self.assertRaises(frappe.ValidationError):
			self.config(items=[])
		other = frappe.get_doc(
			dict(doctype="Customer", customer_name="Annen kunde " + uuid4().hex[:6], customer_type="Company")
		).insert()
		with self.assertRaises(frappe.ValidationError):
			self.config(customer=other.name)

	def test_owner_can_set_up_and_generate(self):
		from enk_norge.setup import OWNER_ROLES

		owner = frappe.get_doc(
			dict(
				doctype="User",
				email=f"eier-{uuid4().hex[:8]}@example.invalid",
				first_name="Fiktiv eier",
				user_type="System User",
				send_welcome_email=0,
				roles=[{"role": role} for role in OWNER_ROLES],
			)
		).insert()
		frappe.set_user(owner.name)
		config = self.config()
		self.assertEqual([row["title"] for row in recurring.list_recurring(self.company)], [config.title])
		with patch.object(recurring, "today", return_value="2026-03-02"):
			made = recurring.generate_now(config.name)
		self.assertEqual(
			getdate(frappe.db.get_value("Sales Invoice", made["name"], "posting_date")), getdate("2026-03-02")
		)
		template = recurring.template_from_invoice(made["name"])
		self.assertEqual(template["customer_reference"], "Kari Fiktiv")
		self.assertEqual(len(template["items"]), 2)
