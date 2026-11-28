"""Kontantsalg: fakturaen er betalt samtidig som den bokføres."""

import unittest

import frappe

from enk_norge import documents
from enk_norge.tests.test_workflows import WorkflowsTest


class CashSaleTest(unittest.TestCase):
	setUp = WorkflowsTest.setUp
	tearDown = WorkflowsTest.tearDown
	sale = WorkflowsTest.sale

	def bank_balance(self):
		return frappe.db.sql(
			"select coalesce(sum(debit - credit), 0) from `tabGL Entry` where account = %s and is_cancelled = 0",
			self.settings.bank_ledger_account,
		)[0][0]

	def test_vipps_sale_is_paid_when_posted(self):
		draft = self.sale(payment_method="Vipps", due_date="2026-12-31")
		self.assertEqual(draft.due_date.isoformat(), "2026-09-17")
		self.assertEqual(draft.enk_payment_method, "Vipps")
		before = self.bank_balance()
		summary = documents.submit_document("Sales Invoice", draft.name)
		self.assertEqual((summary["status"], summary["outstanding_amount"]), ("paid", "0.0"))
		self.assertEqual(summary["payment_method"], "Vipps")
		self.assertEqual(len(summary["payments"]), 1)
		self.assertEqual(self.bank_balance() - before, 10000)
		payment = frappe.get_doc("Payment Entry", summary["payments"][0]["name"])
		self.assertEqual((payment.docstatus, str(payment.posting_date)), (1, "2026-09-17"))
		self.assertIn("Kontantsalg (Vipps)", payment.reference_no)
		listed = documents.list_documents(self.company, "sales", status="paid")
		self.assertEqual([row.name for row in listed], [draft.name])

	def test_card_and_bank_methods_work_and_vat_is_unchanged(self):
		self.settings.vat_registered = 1
		self.settings.vat_registration_date = "2026-01-01"
		self.settings.save()
		for method in ("Card", "Bank"):
			draft = self.sale(payment_method=method, tax_treatment="Domestic 25")
			summary = documents.submit_document("Sales Invoice", draft.name)
			self.assertEqual((summary["status"], summary["grand_total"]), ("paid", "12500.0"))
			self.assertEqual(summary["tax_total"], "2500.0")

	def test_unpaid_default_is_unchanged(self):
		for method in (None, "", "Unpaid"):
			draft = self.sale(due_date="2099-12-31", **({} if method is None else dict(payment_method=method)))
			summary = documents.submit_document("Sales Invoice", draft.name)
			self.assertEqual((summary["status"], summary["payments"]), ("unpaid", []))
			self.assertEqual(draft.due_date.isoformat(), "2099-12-31")

	def test_invalid_method_is_rejected(self):
		with self.assertRaises(frappe.ValidationError):
			self.sale(payment_method="Kontant")

	def test_draft_can_change_payment_method_before_posting(self):
		from enk_norge.api import create_sale

		draft = self.sale(payment_method="Vipps")
		edit = documents.get_document("Sales Invoice", draft.name)["edit"]
		self.assertEqual(edit["payment_method"], "Vipps")
		create_sale(
			dict(
				company=self.company,
				customer=self.customer.name,
				customer_address=self.address.name,
				posting_date="2026-09-17",
				delivery_date="2026-09-17",
				due_date="2099-12-31",
				description="Fiktivt programvareprodukt",
				unit_price="10000",
				payment_method="Unpaid",
				draft=draft.name,
			)
		)
		self.assertEqual(documents.submit_document("Sales Invoice", draft.name)["status"], "unpaid")

	def test_failed_payment_leaves_invoice_unposted(self):
		draft = self.sale(payment_method="Bank")
		frappe.db.savepoint("cash")
		self.settings.frozen_through = "2026-09-17"
		self.settings.save()
		with self.assertRaises(frappe.ValidationError):
			documents.submit_document("Sales Invoice", draft.name)
		frappe.db.rollback(save_point="cash")
		self.assertEqual(frappe.db.get_value("Sales Invoice", draft.name, "docstatus"), 0)
