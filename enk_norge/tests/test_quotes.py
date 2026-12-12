"""Tilbud og produkter."""

import unittest
from unittest.mock import patch
from uuid import uuid4

import frappe

from enk_norge import documents, products, quotes
from enk_norge.tests.test_workflows import WorkflowsTest


class QuotesTest(unittest.TestCase):
	setUp = WorkflowsTest.setUp
	tearDown = WorkflowsTest.tearDown

	def quote(self, **overrides):
		data = dict(
			company=self.company,
			customer=self.customer.name,
			customer_address=self.address.name,
			transaction_date="2026-11-01",
			valid_till="2026-11-30",
			description="Rådgivning høst",
			items=[
				dict(description="Workshop", quantity="2", unit_price="1500"),
				dict(description="Rapport", quantity="1", unit_price="500.50"),
			],
		)
		data.update(overrides)
		return quotes.create_quote(data)["name"]

	def test_quote_is_created_as_draft_with_totals(self):
		name = self.quote()
		quote = quotes.get_quote(name)
		self.assertEqual((quote["status"], quote["state"]), ("draft", "draft"))
		self.assertEqual(quote["grand_total"], "3500.5")
		self.assertEqual(quote["net_total"], "3500.5")
		self.assertEqual([line["description"] for line in quote["lines"]], ["Workshop", "Rapport"])
		self.assertTrue(quote["can_edit"] and quote["can_convert"])
		self.assertEqual(quote["edit"]["items"][0]["unit_price"], "1500.0")
		self.assertEqual(frappe.get_doc("Quotation", name).docstatus, 0)

	def test_quote_validation(self):
		with self.assertRaises(frappe.ValidationError):
			self.quote(valid_till=None)
		with self.assertRaises(frappe.ValidationError):
			self.quote(valid_till="2026-10-01")
		with self.assertRaises(frappe.ValidationError):
			self.quote(items=[dict(description="", quantity="1", unit_price="1")])
		with self.assertRaises(frappe.ValidationError):
			self.quote(tax_treatment="Domestic 25")
		with self.assertRaises(frappe.ValidationError):
			self.quote(tax_treatment="Exempt")
		other = frappe.get_doc(
			dict(
				doctype="Address",
				address_title="Annen",
				address_type="Billing",
				address_line1="Annenveien 1",
				city="Oslo",
				pincode="0001",
				country="Norway",
			)
		).insert()
		with self.assertRaises(frappe.ValidationError):
			self.quote(customer_address=other.name)

	def test_vat_registered_quote_has_tax_row(self):
		self.settings.vat_registered = 1
		self.settings.vat_registration_date = "2026-01-01"
		self.settings.save()
		frappe.get_system_settings("rounding_method")
		with patch.object(frappe.local.system_settings, "rounding_method", "Banker's Rounding"):
			quote = quotes.get_quote(self.quote())
		self.assertEqual(quote["tax_total"], "875.12")
		self.assertEqual(quote["grand_total"], "4375.62")
		self.assertEqual(quote["tax_treatment"], "Domestic 25")

	def test_edit_status_and_list(self):
		name = self.quote()
		quotes.update_quote(
			name,
			dict(
				company=self.company,
				customer=self.customer.name,
				customer_address=self.address.name,
				transaction_date="2026-11-01",
				valid_till="2026-12-24",
				items=[dict(description="Workshop", quantity="3", unit_price="1000")],
			),
		)
		self.assertEqual(quotes.get_quote(name)["grand_total"], "3000.0")
		self.assertEqual(quotes.get_quote(name)["valid_till"], "2026-12-24")
		self.assertEqual(quotes.quote_counts(self.company)["counts"]["draft"], 1)
		self.assertEqual(quotes.set_quote_status(name, "sent")["status"], "sent")
		self.assertEqual(quotes.quote_counts(self.company)["open_value"], "3000.0")
		self.assertEqual([row["name"] for row in quotes.list_quotes(self.company, status="sent")], [name])
		self.assertEqual(quotes.list_quotes(self.company, status="draft"), [])
		self.assertEqual(quotes.list_quotes(self.company, search="ingen-treff"), [])
		self.assertEqual(quotes.set_quote_status(name, "declined")["status"], "declined")
		with self.assertRaises(frappe.ValidationError):
			quotes.update_quote(name, dict(company=self.company))
		with self.assertRaises(frappe.ValidationError):
			quotes.set_quote_status(name, "draft")

	def test_sent_quote_past_valid_till_is_expired(self):
		name = self.quote(transaction_date="2026-01-01", valid_till="2026-01-31")
		self.assertEqual(quotes.get_quote(name)["status"], "draft")
		self.assertEqual(quotes.set_quote_status(name, "sent")["status"], "expired")
		self.assertEqual(quotes.quote_counts(self.company)["counts"]["expired"], 1)

	def test_convert_to_invoice_is_idempotent_and_editable(self):
		name = self.quote()
		first = quotes.quote_to_invoice(name, posting_date="2026-11-10", delivery_date="2026-11-10")
		self.assertFalse(first["reused"])
		self.assertEqual(first["quote"], name)
		again = quotes.quote_to_invoice(name, posting_date="2026-11-10")
		self.assertEqual((again["name"], again["reused"]), (first["name"], True))
		invoice = documents.get_document("Sales Invoice", first["name"])
		self.assertEqual(invoice["grand_total"], "3500.5")
		self.assertEqual(invoice["due_date"], "2026-11-24")
		self.assertEqual(invoice["lines"][1]["description"], "Rapport")
		# Fakturakladden er en vanlig kladd som kan redigeres.
		self.assertIsNotNone(invoice["edit"])
		quote = quotes.get_quote(name)
		self.assertEqual((quote["status"], quote["invoice"], quote["can_edit"]), ("accepted", first["name"], False))
		with self.assertRaises(frappe.ValidationError):
			quotes.delete_quote(name)
		with self.assertRaises(frappe.ValidationError):
			quotes.set_quote_status(name, "declined")
		documents.submit_document("Sales Invoice", first["name"])

	def test_convert_after_invoice_deleted_makes_new_draft(self):
		name = self.quote()
		first = quotes.quote_to_invoice(name, posting_date="2026-11-10")
		documents.delete_draft("Sales Invoice", first["name"])
		second = quotes.quote_to_invoice(name, posting_date="2026-11-10")
		self.assertFalse(second["reused"])

	def test_declined_quote_cannot_be_converted(self):
		name = self.quote()
		quotes.set_quote_status(name, "declined")
		with self.assertRaises(frappe.ValidationError):
			quotes.quote_to_invoice(name)

	def test_exempt_reason_follows_to_invoice(self):
		name = self.quote(tax_treatment="Exempt", tax_reason="Fiktiv undervisning, mval. § 3-5")
		invoice = quotes.quote_to_invoice(name, posting_date="2026-11-10")
		doc = frappe.get_doc("Sales Invoice", invoice["name"])
		self.assertEqual((doc.enk_tax_treatment, doc.enk_tax_reason), ("Exempt", "Fiktiv undervisning, mval. § 3-5"))

	def test_delete_quote(self):
		name = self.quote()
		quotes.delete_quote(name)
		self.assertFalse(frappe.db.exists("Quotation", name))

	def test_quote_print_format_renders_without_invoice_content(self):
		name = self.quote()
		html = frappe.get_print("Quotation", name, "ENK Tilbud")
		self.assertIn("TILBUD", html)
		self.assertIn("Workshop", html)
		self.assertIn("Gyldig til", html)
		self.assertIn("30.11.2026", html)
		self.assertNotIn("Betalingsinformasjon", html)
		self.assertNotIn("FAKTURA", html)
		from enk_norge.printing import enk_document_pdf

		pdf = enk_document_pdf(frappe.get_doc("Quotation", name), "ENK Tilbud")
		self.assertTrue(pdf.startswith(b"%PDF"))

	def test_invoice_print_format_is_unchanged(self):
		self.assertEqual(frappe.db.get_value("Print Format", "ENK Faktura", "doc_type"), "Sales Invoice")
		self.assertEqual(frappe.db.get_value("Print Format", "ENK Tilbud", "doc_type"), "Quotation")


class ProductsTest(unittest.TestCase):
	setUp = WorkflowsTest.setUp
	tearDown = WorkflowsTest.tearDown

	def test_product_lifecycle(self):
		units = {row["unit"]: row["label"] for row in products.list_units()}
		self.assertEqual(units["Nos"], "stk")
		self.assertEqual(units["Hour"], "time")
		created = products.create_product(
			dict(company=self.company, name="Konsulenttime", price="1250", unit="Hour", description="Rådgivning per time")
		)
		self.assertEqual((created["price"], created["unit"], created["unit_label"]), ("1250.0", "Hour", "time"))
		self.assertTrue(created["item_code"].startswith("ENKP-"))
		item = frappe.get_doc("Item", created["item_code"])
		self.assertEqual((item.is_stock_item, item.enk_company), (0, self.company))
		listed = products.list_products(self.company)
		self.assertEqual([row["name"] for row in listed], ["Konsulenttime"])
		self.assertEqual(products.list_products(self.company, search="Rådgivning")[0]["description"], "Rådgivning per time")
		self.assertEqual(products.list_products(self.company, search="ingen-treff"), [])
		with self.assertRaises(frappe.ValidationError):
			products.create_product(dict(company=self.company, name="konsulenttime", price="1"))
		updated = products.update_product(created["item_code"], dict(name="Konsulenttime senior", price="1500", unit="Day"))
		self.assertEqual((updated["name"], updated["price"], updated["unit"]), ("Konsulenttime senior", "1500.0", "Day"))
		hidden = products.set_product_active(created["item_code"], 0)
		self.assertTrue(hidden["disabled"])
		self.assertEqual(products.list_products(self.company), [])
		self.assertEqual(len(products.list_products(self.company, include_disabled=1)), 1)
		products.set_product_active(created["item_code"], 1)
		self.assertEqual(len(products.list_products(self.company)), 1)

	def test_validation(self):
		with self.assertRaises(frappe.ValidationError):
			products.create_product(dict(company=self.company, name="", price="1"))
		with self.assertRaises(frappe.ValidationError):
			products.create_product(dict(company=self.company, name="X", price="-5"))
		with self.assertRaises(frappe.ValidationError):
			products.create_product(dict(company=self.company, name="X", price="10.123"))
		with self.assertRaises(frappe.ValidationError):
			products.create_product(dict(company=self.company, name="X", price="10", unit="Abampere"))

	def test_products_are_scoped_to_company_and_hours_item_is_not_listed(self):
		from enk_norge.hours import hours_item

		hours_item()
		products.create_product(dict(company=self.company, name="Eget produkt", price="10"))
		self.assertEqual([row["name"] for row in products.list_products(self.company)], ["Eget produkt"])
		self.assertEqual(products.list_products(self.company, search="Konsulenttimer"), [])
		other = frappe.get_doc(dict(doctype="Item", item_code="ANNET-" + uuid4().hex[:6], item_name="Ikke ENK", item_group=products._item_group(), stock_uom="Nos", is_stock_item=0)).insert()
		with self.assertRaises(frappe.ValidationError):
			products.update_product(other.name, dict(name="Hijack"))
