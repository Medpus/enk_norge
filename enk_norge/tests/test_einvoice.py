"""EHF fra ekte ENK-bilag på testsitet, validert mot de offisielle reglene. Bare fiktive data."""

import unittest

import frappe
from lxml import etree

from enk_norge import ehf, einvoice
from enk_norge.api import create_credit_note
from enk_norge.tests.test_workflows import WorkflowsTest

NS = {"cac": ehf.CAC, "cbc": ehf.CBC}


class EInvoiceTest(unittest.TestCase):
	tearDown = WorkflowsTest.tearDown
	sale = WorkflowsTest.sale

	def setUp(self):
		WorkflowsTest.setUp(self)
		frappe.db.set_value("Customer", self.customer.name, "tax_id", "123456785")

	def test_draft_with_reference_passes_official_rules(self):
		draft = self.sale(customer_reference="Kari Fiktiv")
		result = einvoice.ehf_check(draft.name)
		self.assertEqual(result["errors"], [], result)
		self.assertEqual(result["warnings"], [], result)

	def test_draft_without_reference_is_stopped(self):
		result = einvoice.ehf_check(self.sale().name)
		self.assertTrue(any("kundens referanse" in e for e in result["errors"]), result)

	def test_customer_without_org_number_is_stopped(self):
		frappe.db.set_value("Customer", self.customer.name, "tax_id", None)
		result = einvoice.ehf_check(self.sale(customer_reference="Kari Fiktiv").name)
		self.assertTrue(any("organisasjonsnummer" in e for e in result["errors"]), result)

	def test_posted_invoice_uses_snapshot_and_embeds_pdf(self):
		invoice = self.sale(customer_reference="Kari Fiktiv")
		invoice.submit()
		xml, result = einvoice.build_and_validate(invoice)
		self.assertEqual(result["errors"], [], result)
		root = etree.fromstring(xml)
		self.assertEqual(root.findtext("cbc:ID", namespaces=NS), invoice.name)
		self.assertEqual(
			root.findtext(".//cac:LegalMonetaryTotal/cbc:PayableAmount", namespaces=NS), "10000.00"
		)
		self.assertEqual(
			root.findtext(".//cac:AccountingSupplierParty//cbc:EndpointID", namespaces=NS), "974761076"
		)
		self.assertEqual(
			root.findtext(".//cac:AccountingCustomerParty//cbc:EndpointID", namespaces=NS), "123456785"
		)
		binary = root.find(".//cbc:EmbeddedDocumentBinaryObject", NS)
		self.assertEqual(binary.get("mimeCode"), "application/pdf")
		self.assertEqual(binary.get("filename"), f"{invoice.name}.pdf")

	def test_credit_note_passes_official_rules(self):
		invoice = self.sale(customer_reference="Kari Fiktiv")
		invoice.submit()
		credit = create_credit_note("Sales Invoice", invoice.name, "2026-09-21")
		credit = frappe.get_doc(credit["doctype"], credit["name"])
		xml, result = einvoice.build_and_validate(credit, with_pdf=False)
		self.assertEqual(result["errors"], [], result)
		root = etree.fromstring(xml)
		self.assertEqual(etree.QName(root).localname, "CreditNote")
		self.assertEqual(root.findtext(".//cac:InvoiceDocumentReference/cbc:ID", namespaces=NS), invoice.name)
		self.assertEqual(
			root.findtext(".//cac:LegalMonetaryTotal/cbc:PayableAmount", namespaces=NS), "10000.00"
		)
