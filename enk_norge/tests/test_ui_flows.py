"""Rettelser funnet ved ende-til-ende-testing av den nye brukerflaten."""

import unittest

import frappe

from enk_norge import api, documents
from enk_norge.tests.test_workflows import WorkflowsTest


class UiFlowsTest(unittest.TestCase):
	setUp = WorkflowsTest.setUp
	tearDown = WorkflowsTest.tearDown
	sale = WorkflowsTest.sale

	def test_submit_over_threshold_needs_confirmation_flag(self):
		self.sale(unit_price="45000").submit()
		crossing = self.sale(unit_price="10000")
		with self.assertRaisesRegex(frappe.ValidationError, "50 000"):
			documents.submit_document("Sales Invoice", crossing.name)
		documents.submit_document("Sales Invoice", crossing.name, vat_pending=1)
		crossing.reload()
		self.assertEqual((crossing.docstatus, crossing.enk_vat_registration_pending), (1, 1))

	def test_vat_pending_flag_is_ignored_below_threshold_and_not_set_by_default(self):
		draft = self.sale(unit_price="1000")
		documents.submit_document("Sales Invoice", draft.name)
		draft.reload()
		self.assertEqual(draft.enk_vat_registration_pending, 0)

	def test_credit_note_hides_erpnext_notice(self):
		original = self.sale()
		original.submit()
		frappe.local.message_log = []
		created = api.create_credit_note("Sales Invoice", original.name, "2026-09-17")
		self.assertEqual(frappe.local.message_log, [])
		documents.submit_document("Sales Invoice", created["name"])
		self.assertEqual(frappe.local.message_log, [])

	def test_payment_lines_carry_invoice_currency(self):
		invoice = self.sale()
		invoice.submit()
		payment = documents.mark_paid("Sales Invoice", invoice.name, "2026-09-17")
		name = payment["payments"][0]["name"]
		lines = documents.get_document("Payment Entry", name)["lines"]
		self.assertEqual(lines[0]["currency"], "NOK")
