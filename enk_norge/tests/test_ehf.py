"""EHF-bygging og validering mot de offisielle Peppol-reglene. Bare fiktive foretak.

Valideringstestene henter reglene første gang (låst versjon og sjekksum) og legger dem i
ENK_EHF_RULES_DIR, eller i en mappe under systemets tmp. De krever nettverk første gang.
"""

import copy
import os
import tempfile
import unittest

from lxml import etree

from enk_norge import ehf, ehf_rules

RULES = os.environ.get("ENK_EHF_RULES_DIR") or os.path.join(tempfile.gettempdir(), "enk-ehf-rules")

BASE = dict(
	kind="invoice",
	number="ENK-2027-0001",
	issue_date="2027-01-04",
	due_date="2027-01-18",
	currency="NOK",
	buyer_reference="Kari Fiktiv",
	delivery_date="2027-01-04",
	period_start="2027-01-01",
	period_end="2027-01-31",
	tax_treatment="Not registered",
	seller=dict(
		name="Testfirma Olsen",
		org_number="987654325",
		vat_registered=False,
		address_line="Testveien 1",
		postal_code="0150",
		city="Oslo",
		phone="+47 40000000",
		email="post@example.invalid",
	),
	buyer=dict(
		name="Eksempelkunde AS",
		org_number="123456785",
		address_line1="Kundegata 2",
		postal_code="5003",
		city="Bergen",
		country_code="NO",
	),
	payment=dict(account="1234.56.78903"),
	lines=[
		dict(name="Driftsavtale januar", qty=1, unit="Nos", price=4500, amount=4500),
		dict(name="Konsulenttimer", description="Feilretting", qty=2.5, unit="Hour", price=1150, amount=2875),
	],
	expected_total=7375,
)


def model(**changes):
	result = copy.deepcopy(BASE)
	result.update(changes)
	return result


class TestCheck(unittest.TestCase):
	def test_valid_model_has_no_errors(self):
		self.assertEqual(ehf.check(model()), [])

	def test_missing_buyer_reference_stops(self):
		self.assertIn("kundens referanse", " ".join(ehf.check(model(buyer_reference=" "))))

	def test_total_mismatch_stops(self):
		errors = ehf.check(model(expected_total=7375.01))
		self.assertTrue(any("stemmer ikke med fakturaens sum" in e for e in errors), errors)

	def test_line_arithmetic_stops(self):
		lines = copy.deepcopy(BASE["lines"])
		lines[1]["amount"] = 2876
		self.assertTrue(any("Linje 2" in e for e in ehf.check(model(lines=lines, expected_total=7376))))

	def test_unknown_unit_stops(self):
		lines = copy.deepcopy(BASE["lines"])
		lines[0]["unit"] = "Pallet"
		self.assertTrue(any("enhet" in e for e in ehf.check(model(lines=lines))))

	def test_invalid_org_numbers_stop(self):
		buyer = dict(BASE["buyer"], org_number="123456789")
		self.assertTrue(any("Kunden mangler gyldig" in e for e in ehf.check(model(buyer=buyer))))
		seller = dict(BASE["seller"], org_number="")
		self.assertTrue(any("Foretakets organisasjonsnummer" in e for e in ehf.check(model(seller=seller))))

	def test_foreign_buyer_stops(self):
		buyer = dict(BASE["buyer"], country_code="SE")
		self.assertTrue(any("norske kunder" in e for e in ehf.check(model(buyer=buyer))))

	def test_vat_status_must_match_treatment(self):
		self.assertTrue(ehf.check(model(tax_treatment="Domestic 25")))
		seller = dict(BASE["seller"], vat_registered=True)
		self.assertTrue(ehf.check(model(seller=seller)))

	def test_unsupported_treatment_stops(self):
		self.assertTrue(
			any("Avgiftsbehandlingen" in e for e in ehf.check(model(tax_treatment="Export services")))
		)

	def test_bad_bank_account_stops(self):
		self.assertTrue(
			any("kontonummer" in e for e in ehf.check(model(payment=dict(account="12345678900"))))
		)

	def test_build_refuses_invalid_model(self):
		with self.assertRaises(ehf.EHFError):
			ehf.build(model(buyer_reference=""))


class TestBuild(unittest.TestCase):
	def test_not_registered_invoice_uses_category_o_without_vat_id(self):
		root = etree.fromstring(ehf.build(model()))
		ns = {"cac": ehf.CAC, "cbc": ehf.CBC}
		self.assertEqual(root.findtext("cbc:BuyerReference", namespaces=ns), "Kari Fiktiv")
		self.assertEqual(root.find(".//cac:AccountingSupplierParty//cac:PartyTaxScheme", ns), None)
		self.assertEqual({e.text for e in root.iterfind(".//cac:ClassifiedTaxCategory/cbc:ID", ns)}, {"O"})
		self.assertEqual(
			root.findtext(".//cac:LegalMonetaryTotal/cbc:PayableAmount", namespaces=ns), "7375.00"
		)
		self.assertEqual(root.findtext(".//cac:PayeeFinancialAccount/cbc:ID", namespaces=ns), "12345678903")
		self.assertEqual(root.find(".//cbc:InvoicedQuantity", ns).get("unitCode"), "EA")

	def test_price_keeps_precision(self):
		lines = [dict(name="Lisens", qty=3, unit="Nos", price="33.335", amount="100.01")]
		root = etree.fromstring(ehf.build(model(lines=lines, expected_total="100.01")))
		self.assertEqual(root.findtext(".//{%s}PriceAmount" % ehf.CBC), "33.335")


class TestOfficialRules(unittest.TestCase):
	@classmethod
	def setUpClass(cls):
		# Ingen skip: uten reglene er ikke EHF-en testet.
		ehf_rules.prepare(RULES)

	def assertValid(self, data):
		result = ehf_rules.validate(ehf.build(data), RULES)
		self.assertEqual(result["errors"], [], result)
		return result

	def test_not_registered_invoice_is_valid(self):
		self.assertValid(model())

	def test_invoice_with_pdf_attachment_is_valid(self):
		self.assertValid(model(attachment=dict(filename="ENK-2027-0001.pdf", content=b"%PDF-1.4 test")))

	def test_vat_registered_invoice_with_two_rates_is_valid(self):
		seller = dict(BASE["seller"], vat_registered=True)
		lines = [
			dict(name="Tjeneste", qty=2, unit="Hour", price=1000, amount=2000, vat_rate=25),
			dict(name="Transport", qty=1, unit="Nos", price=200, amount=200, vat_rate=12),
		]
		self.assertValid(model(seller=seller, tax_treatment="Domestic 25", lines=lines, expected_total=2724))

	def test_credit_note_is_valid(self):
		self.assertValid(
			model(
				kind="credit_note",
				number="ENK-2027-0002",
				due_date=None,
				billing_reference=dict(number="ENK-2027-0001", date="2027-01-04"),
			)
		)

	def test_rules_catch_broken_total(self):
		xml = ehf.build(model()).replace(
			b'<cbc:PayableAmount currencyID="NOK">7375.00', b'<cbc:PayableAmount currencyID="NOK">7000.00'
		)
		errors = ehf_rules.validate(xml, RULES)["errors"]
		self.assertTrue(any("BR-CO-16" in e for e in errors), errors)

	def test_rules_catch_schema_error(self):
		xml = ehf.build(model()).replace(b"<cbc:IssueDate>2027-01-04</cbc:IssueDate>", b"")
		self.assertTrue(ehf_rules.validate(xml, RULES)["errors"])


if __name__ == "__main__":
	unittest.main()
