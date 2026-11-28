"""Annet bilag: fri postering som kladd med kontroller før bokføring."""

import unittest
from uuid import uuid4

import frappe

from enk_norge import documents, journal
from enk_norge.setup import create_company, get_settings
from enk_norge.tests.test_saft_integration import _mod11
from enk_norge.tests.test_workflows import WorkflowsTest


class JournalTest(unittest.TestCase):
	setUp = WorkflowsTest.setUp
	tearDown = WorkflowsTest.tearDown
	attach = WorkflowsTest.attach
	purchase = WorkflowsTest.purchase

	def data(self, **overrides):
		data = dict(
			company=self.company,
			posting_date="2026-09-18",
			description="Korrigering av feilført gebyr",
			reason="Gebyr ble ført som programvare. Flyttes til gebyrkonto.",
			lines=[
				dict(account=self.settings.fees_account, debit="125.50"),
				dict(account=self.settings.software_account, credit="125.50"),
			],
		)
		data.update(overrides)
		return data

	def other_company(self):
		return create_company(
			dict(
				company_name="Annet bilagsforetak " + uuid4().hex[:8],
				abbr=uuid4().hex[:5].upper(),
				organization_number=_mod11("12345678", (3, 2, 7, 6, 5, 4, 3, 2)),
				bank_account=_mod11("8601111795", (5, 4, 3, 2, 7, 6, 5, 4, 3, 2)),
				start_date="2026-01-01",
				address_line="Testveien 2",
				postal_code="0001",
				city="Oslo",
				phone="00000000",
				bank_name="Testbank",
				history_confirmed=1,
			)
		)["company"]

	def test_account_list_only_has_postable_accounts_from_own_chart(self):
		accounts = {row["account"]: row for row in journal.list_accounts(self.company)}
		for purpose in ("bank_ledger", "fees", "software", "income", "owner", "withdrawal"):
			self.assertIn(self.settings.get(purpose + "_account"), accounts)
		for purpose in ("input_vat", "output_vat", "reverse_vat", "receivable", "payable"):
			self.assertNotIn(self.settings.get(purpose + "_account"), accounts)
		self.assertTrue(all(row["number"] and row["name"] and row["root_type"] for row in accounts.values()))

	def test_entry_is_draft_edited_and_posted_with_attachment(self):
		result = journal.create_other_entry(self.data())
		entry = frappe.get_doc("Journal Entry", result["name"])
		self.assertEqual((entry.docstatus, entry.voucher_type, entry.total_debit, entry.total_credit), (0, "Journal Entry", 125.5, 125.5))
		self.assertEqual(entry.enk_manual_reason, "Gebyr ble ført som programvare. Flyttes til gebyrkonto.")
		self.assertFalse(entry.enk_posting_contract)
		summary = documents.get_document("Journal Entry", entry.name)
		self.assertEqual(summary["edit"]["lines"][0], dict(account=self.settings.fees_account, debit="125.5", credit="0.0"))
		self.assertEqual(summary["edit"]["reason"], entry.enk_manual_reason)
		# Skriv om uten å få nytt bilagsnummer.
		again = journal.create_other_entry(
			self.data(
				draft=entry.name,
				lines=[
					dict(account=self.settings.fees_account, debit="200"),
					dict(account=self.settings.software_account, credit="150"),
					dict(account=self.settings.expense_account, credit="50"),
				],
			)
		)
		self.assertEqual(again["name"], entry.name)
		self.assertEqual(frappe.get_doc("Journal Entry", entry.name).total_debit, 200)
		status = journal.other_entry_status(entry.name)
		self.assertFalse(status["can_post"])
		self.assertEqual(status["missing"], ["Legg ved kildebilag (privat fil)."])
		with self.assertRaises(frappe.ValidationError):
			documents.submit_document("Journal Entry", entry.name)
		self.attach(entry)
		self.assertTrue(journal.other_entry_status(entry.name)["can_post"])
		posted = documents.submit_document("Journal Entry", entry.name)
		self.assertEqual(posted["status"], "posted")
		debit, credit = frappe.db.sql(
			"select sum(debit), sum(credit) from `tabGL Entry` where voucher_no=%s and is_cancelled=0", entry.name
		)[0]
		self.assertEqual((debit, credit), (200, 200))
		with self.assertRaises(frappe.ValidationError):
			journal.update_other_entry(entry.name, self.data())
		with self.assertRaises(frappe.ValidationError):
			documents.delete_draft("Journal Entry", entry.name)

	def test_draft_can_be_deleted(self):
		name = journal.create_other_entry(self.data())["name"]
		documents.delete_draft("Journal Entry", name)
		self.assertFalse(frappe.db.exists("Journal Entry", name))

	def test_input_validation(self):
		s = self.settings
		cases = [
			dict(lines=[dict(account=s.fees_account, debit="100"), dict(account=s.software_account, credit="99.99")]),
			dict(lines=[dict(account=s.fees_account, debit="100", credit="100"), dict(account=s.software_account, credit="100")]),
			dict(lines=[dict(account=s.fees_account), dict(account=s.software_account, credit="0")]),
			dict(lines=[dict(account=s.fees_account, debit="100")]),
			dict(lines=[dict(account=s.fees_account, debit="-100"), dict(account=s.software_account, credit="-100")]),
			dict(lines=[dict(account=s.fees_account, debit="10.123"), dict(account=s.software_account, credit="10.123")]),
			dict(lines=[dict(account=s.fees_account, debit="100"), dict(account="Finnes ikke", credit="100")]),
			dict(lines=[dict(account=s.fees_account, debit="100"), dict(account=s.output_vat_account, credit="100")]),
			dict(lines=[dict(account=s.fees_account, debit="100"), dict(account=s.receivable_account, credit="100")]),
			dict(lines=[dict(account=s.fees_account, debit="1")] * 31),
			dict(description=" "),
			dict(reason=""),
			dict(posting_date=None),
			dict(posting_date="2025-12-31"),
			dict(posting_date="2027-01-02"),
		]
		for case in cases:
			with self.subTest(case=str(case)[:80]), self.assertRaises(frappe.ValidationError):
				journal.create_other_entry(self.data(**case))
		root = frappe.db.get_value("Account", {"company": self.company, "is_group": 1, "root_type": "Expense"}, "name")
		with self.assertRaises(frappe.ValidationError):
			journal.create_other_entry(self.data(lines=[dict(account=root, debit="1"), dict(account=s.software_account, credit="1")]))
		self.assertEqual(frappe.db.count("Journal Entry", {"company": self.company}), 0)

	def test_other_companys_account_is_rejected(self):
		other = get_settings(self.other_company())
		with self.assertRaises(frappe.ValidationError):
			journal.create_other_entry(
				self.data(lines=[dict(account=other.fees_account, debit="10"), dict(account=self.settings.software_account, credit="10")])
			)

	def test_system_generated_entries_cannot_be_edited_as_other_entries(self):
		from enk_norge.api import pay_purchase_privately

		purchase = self.purchase()
		self.attach(purchase)
		purchase.submit()
		payment = pay_purchase_privately(purchase.name, "2026-09-17")
		with self.assertRaises(frappe.ValidationError):
			journal.update_other_entry(payment["name"], self.data())
		with self.assertRaises(frappe.ValidationError):
			journal.other_entry_status(payment["name"])
		self.assertIsNone(documents.get_document("Journal Entry", payment["name"])["edit"])

	def test_vat_account_is_blocked_at_posting_too(self):
		entry = frappe.get_doc(
			dict(
				doctype="Journal Entry",
				company=self.company,
				posting_date="2026-09-18",
				enk_manual_reason="Test",
				accounts=[
					dict(account=self.settings.fees_account, debit_in_account_currency=10),
					dict(account=self.settings.output_vat_account, credit_in_account_currency=10),
				],
			)
		).insert()
		self.attach(entry)
		with self.assertRaises(frappe.ValidationError):
			entry.submit()
