"""EHF-faktura og kreditnota etter Peppol BIS Billing 3.0.

Ren modul uten Frappe. `build` tar en ferdig fakturamodell (dict) og gir UBL-XML. Modellen lages
fra Sales Invoice i `einvoice.py`. Alle beløp regnes på nytt her og må stemme med bilaget før XML
lages; avvik stopper utsendingen i stedet for å sende en faktura med feil sum.
"""

import base64
from decimal import ROUND_HALF_UP, Decimal

from lxml import etree

from enk_norge.norway_rules import validate_bank_account, validate_org_number

CUSTOMIZATION_ID = "urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0"
PROFILE_ID = "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0"
ORG_SCHEME = "0192"

NS = {
	"invoice": "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2",
	"credit_note": "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2",
}
CAC = "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
CBC = "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"

# ERPNext-enhet til UN/ECE rec. 20/21. Enheter utenfor listen stopper EHF i stedet for å gjette.
UNIT_CODES = {
	"Nos": "EA",
	"Unit": "EA",
	"Hour": "HUR",
	"Day": "DAY",
	"Week": "WEE",
	"Month": "MON",
	"Kg": "KGM",
	"Meter": "MTR",
	"Litre": "LTR",
	"Box": "XBX",
}

# Avgiftsbehandling i ENK til avgiftskategori i EN 16931.
VAT_CATEGORIES = {
	"Not registered": "O",
	"Domestic 25": "S",
	"Domestic 15": "S",
	"Domestic 12": "S",
	"Exempt": "E",
}
NOT_REGISTERED_REASON = "Selger er ikke registrert i Merverdiavgiftsregisteret"


class EHFError(ValueError):
	"""Fakturaen kan ikke sendes som EHF. Meldingen er ment for brukeren."""


def money(value):
	return Decimal(str(value or 0)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def _quantity(value):
	value = Decimal(str(value))
	return value.normalize() if value == value.to_integral() else value


def _text(value):
	return " ".join(str(value or "").split())


def _account(value):
	return str(value or "").replace(" ", "").replace(".", "")


def _price(value):
	# Prisen sendes med full presisjon, så antall ganger pris gir linjebeløpet (PEPPOL-EN16931-R120).
	value = Decimal(str(value or 0))
	return f"{value:.2f}" if value.as_tuple().exponent >= -2 else str(value.normalize())


def check(model):
	"""Stopper alt som gjør at EHF-en blir feil eller avvist. Gir liste med meldinger."""
	errors = []
	seller, buyer = model.get("seller") or {}, model.get("buyer") or {}
	if model.get("kind") not in NS:
		errors.append("Ukjent dokumenttype.")
	if not _text(model.get("number")):
		errors.append("Fakturaen mangler nummer.")
	if model.get("currency") != "NOK":
		errors.append("EHF fra ENK støtter bare faktura i NOK.")
	if not validate_org_number(seller.get("org_number")):
		errors.append("Foretakets organisasjonsnummer mangler eller er ugyldig.")
	for key, label in (
		("name", "navn"),
		("address_line", "adresse"),
		("postal_code", "postnummer"),
		("city", "poststed"),
	):
		if not _text(seller.get(key)):
			errors.append(f"Foretaket mangler {label}.")
	if not validate_org_number(buyer.get("org_number")):
		errors.append("Kunden mangler gyldig norsk organisasjonsnummer.")
	if not _text(buyer.get("name")):
		errors.append("Kunden mangler navn.")
	if (buyer.get("country_code") or "NO") != "NO":
		errors.append("EHF fra ENK støtter bare norske kunder.")
	if not (_text(buyer.get("postal_code")) and _text(buyer.get("city"))):
		errors.append("Kundens fakturaadresse mangler postnummer eller poststed.")
	if not _text(model.get("buyer_reference")):
		errors.append("Oppgi kundens referanse (Deres ref.). Den er påkrevd i EHF.")
	if model.get("kind") == "invoice":
		if not model.get("due_date"):
			errors.append("Fakturaen mangler forfallsdato.")
		if not validate_bank_account(_account((model.get("payment") or {}).get("account"))):
			errors.append("Foretaket mangler gyldig kontonummer.")
	if model.get("kind") == "credit_note" and not _text((model.get("billing_reference") or {}).get("number")):
		errors.append("Kreditnotaen mangler referanse til fakturaen den krediterer.")
	if model.get("period_start") and model.get("period_end") and model["period_start"] > model["period_end"]:
		errors.append("Perioden slutter før den starter.")

	category = VAT_CATEGORIES.get(model.get("tax_treatment"))
	if not category:
		errors.append("Avgiftsbehandlingen kan ikke sendes som EHF ennå.")
	if category == "O" and seller.get("vat_registered"):
		errors.append("Foretaket er MVA-registrert, men fakturaen er merket som uten MVA-registrering.")
	if category in ("S", "E") and not seller.get("vat_registered"):
		errors.append("Fakturaen har MVA, men foretaket er ikke MVA-registrert.")
	if category == "E" and not _text(model.get("exemption_reason")):
		errors.append("Oppgi grunnlaget for fritaket.")

	lines = model.get("lines") or []
	if not lines:
		errors.append("Fakturaen har ingen linjer.")
	for index, line in enumerate(lines, 1):
		if not _text(line.get("name")):
			errors.append(f"Linje {index} mangler beskrivelse.")
		if line.get("unit") not in UNIT_CODES:
			errors.append(f"Linje {index} har en enhet som ikke kan sendes som EHF.")
		if Decimal(str(line.get("qty") or 0)) <= 0:
			errors.append(f"Linje {index} må ha positivt antall.")
		if money(line.get("price")) < 0:
			errors.append(f"Linje {index} har negativ pris.")
		elif money(Decimal(str(line.get("qty") or 0)) * Decimal(str(line.get("price") or 0))) != money(
			line.get("amount")
		):
			errors.append(f"Linje {index}: antall ganger pris stemmer ikke med linjebeløpet.")
		if category == "S" and not money(line.get("vat_rate")):
			errors.append(f"Linje {index} mangler MVA-sats.")
	if not errors:
		totals = _totals(model)
		if totals["payable"] != money(model.get("expected_total")):
			errors.append(
				f"Summen i EHF ({totals['payable']}) stemmer ikke med fakturaens sum ({money(model.get('expected_total'))})."
			)
		if totals["payable"] <= 0:
			errors.append("Beløpet å betale må være positivt.")
	return errors


def _totals(model):
	category = VAT_CATEGORIES[model["tax_treatment"]]
	net = sum((money(line["amount"]) for line in model["lines"]), Decimal("0.00"))
	groups = {}
	for line in model["lines"]:
		rate = money(line.get("vat_rate")) if category == "S" else Decimal("0.00")
		groups.setdefault(rate, Decimal("0.00"))
		groups[rate] += money(line["amount"])
	subtotals = [(rate, base, money(base * rate / 100)) for rate, base in sorted(groups.items())]
	vat = sum((row[2] for row in subtotals), Decimal("0.00"))
	return dict(net=net, vat=vat, gross=net + vat, payable=net + vat, subtotals=subtotals, category=category)


def build(model):
	"""Lager UBL-XML (bytes) fra fakturamodellen. Kaster EHFError når `check` finner feil."""
	if errors := check(model):
		raise EHFError("\n".join(errors))
	kind = model["kind"]
	totals = _totals(model)
	category = totals["category"]
	root = etree.Element(
		"{%s}%s" % (NS[kind], "Invoice" if kind == "invoice" else "CreditNote"),
		nsmap={None: NS[kind], "cac": CAC, "cbc": CBC},
	)

	def cbc(parent, tag, value, **attrs):
		element = etree.SubElement(parent, f"{{{CBC}}}{tag}", attrs)
		element.text = str(value)
		return element

	def cac(parent, name):
		return etree.SubElement(parent, f"{{{CAC}}}{name}")

	def amount(parent, name, value):
		return cbc(parent, name, f"{money(value):.2f}", currencyID="NOK")

	def tax_category(parent, tag, rate):
		element = cac(parent, tag)
		cbc(element, "ID", category)
		if category == "S":
			cbc(element, "Percent", f"{rate:.2f}".rstrip("0").rstrip("."))
		if tag == "TaxCategory" and category == "O":
			cbc(element, "TaxExemptionReason", NOT_REGISTERED_REASON)
		if tag == "TaxCategory" and category == "E":
			cbc(element, "TaxExemptionReason", _text(model["exemption_reason"]))
		cbc(cac(element, "TaxScheme"), "ID", "VAT")

	cbc(root, "CustomizationID", CUSTOMIZATION_ID)
	cbc(root, "ProfileID", PROFILE_ID)
	cbc(root, "ID", _text(model["number"]))
	cbc(root, "IssueDate", model["issue_date"])
	if kind == "invoice":
		cbc(root, "DueDate", model["due_date"])
		cbc(root, "InvoiceTypeCode", "380")
	else:
		cbc(root, "CreditNoteTypeCode", "381")
	if note := _text(model.get("note")):
		cbc(root, "Note", note)
	cbc(root, "DocumentCurrencyCode", "NOK")
	cbc(root, "BuyerReference", _text(model["buyer_reference"]))
	if model.get("period_start") and model.get("period_end"):
		period = cac(root, "InvoicePeriod")
		cbc(period, "StartDate", model["period_start"])
		cbc(period, "EndDate", model["period_end"])
	if order := _text(model.get("order_reference")):
		cbc(cac(root, "OrderReference"), "ID", order)
	if kind == "credit_note":
		reference = cac(cac(root, "BillingReference"), "InvoiceDocumentReference")
		cbc(reference, "ID", _text(model["billing_reference"]["number"]))
		if model["billing_reference"].get("date"):
			cbc(reference, "IssueDate", model["billing_reference"]["date"])
	if attachment := model.get("attachment"):
		reference = cac(root, "AdditionalDocumentReference")
		cbc(reference, "ID", _text(model["number"]))
		cbc(reference, "DocumentDescription", "Faktura" if kind == "invoice" else "Kreditnota")
		binary = cbc(
			cac(reference, "Attachment"),
			"EmbeddedDocumentBinaryObject",
			base64.b64encode(attachment["content"]).decode(),
			mimeCode="application/pdf",
			filename=attachment["filename"],
		)
		binary.tail = None

	seller, buyer = model["seller"], model["buyer"]
	party = cac(cac(root, "AccountingSupplierParty"), "Party")
	cbc(party, "EndpointID", seller["org_number"], schemeID=ORG_SCHEME)
	cbc(cac(party, "PartyName"), "Name", _text(seller["name"]))
	address = cac(party, "PostalAddress")
	cbc(address, "StreetName", _text(seller["address_line"]))
	cbc(address, "CityName", _text(seller["city"]))
	cbc(address, "PostalZone", _text(seller["postal_code"]))
	cbc(cac(address, "Country"), "IdentificationCode", "NO")
	if seller.get("vat_registered"):
		scheme = cac(party, "PartyTaxScheme")
		cbc(scheme, "CompanyID", f"NO{seller['org_number']}MVA")
		cbc(cac(scheme, "TaxScheme"), "ID", "VAT")
	legal = cac(party, "PartyLegalEntity")
	cbc(legal, "RegistrationName", _text(seller["name"]))
	cbc(legal, "CompanyID", seller["org_number"], schemeID=ORG_SCHEME)
	if seller.get("phone") or seller.get("email"):
		contact = cac(party, "Contact")
		if seller.get("phone"):
			cbc(contact, "Telephone", _text(seller["phone"]))
		if seller.get("email"):
			cbc(contact, "ElectronicMail", _text(seller["email"]))

	party = cac(cac(root, "AccountingCustomerParty"), "Party")
	cbc(party, "EndpointID", buyer["org_number"], schemeID=ORG_SCHEME)
	cbc(cac(party, "PartyName"), "Name", _text(buyer["name"]))
	address = cac(party, "PostalAddress")
	if street := _text(buyer.get("address_line1")):
		cbc(address, "StreetName", street)
	if extra := _text(buyer.get("address_line2")):
		cbc(address, "AdditionalStreetName", extra)
	cbc(address, "CityName", _text(buyer["city"]))
	cbc(address, "PostalZone", _text(buyer["postal_code"]))
	cbc(cac(address, "Country"), "IdentificationCode", "NO")
	legal = cac(party, "PartyLegalEntity")
	cbc(legal, "RegistrationName", _text(buyer["name"]))
	cbc(legal, "CompanyID", buyer["org_number"], schemeID=ORG_SCHEME)

	if model.get("delivery_date"):
		cbc(cac(root, "Delivery"), "ActualDeliveryDate", model["delivery_date"])
	if kind == "invoice":
		means = cac(root, "PaymentMeans")
		cbc(means, "PaymentMeansCode", "30", name="Credit transfer")
		account = cac(means, "PayeeFinancialAccount")
		cbc(account, "ID", _account(model["payment"]["account"]))
		if model["payment"].get("bank_name"):
			cbc(account, "Name", _text(model["payment"]["bank_name"]))
		if terms := _text(model.get("payment_terms")):
			cbc(cac(root, "PaymentTerms"), "Note", terms)

	tax_total = cac(root, "TaxTotal")
	amount(tax_total, "TaxAmount", totals["vat"])
	for rate, base, vat in totals["subtotals"]:
		subtotal = cac(tax_total, "TaxSubtotal")
		amount(subtotal, "TaxableAmount", base)
		amount(subtotal, "TaxAmount", vat)
		tax_category(subtotal, "TaxCategory", rate)

	monetary = cac(root, "LegalMonetaryTotal")
	amount(monetary, "LineExtensionAmount", totals["net"])
	amount(monetary, "TaxExclusiveAmount", totals["net"])
	amount(monetary, "TaxInclusiveAmount", totals["gross"])
	amount(monetary, "PayableAmount", totals["payable"])

	line_tag, qty_tag = (
		("InvoiceLine", "InvoicedQuantity") if kind == "invoice" else ("CreditNoteLine", "CreditedQuantity")
	)
	for index, line in enumerate(model["lines"], 1):
		row = cac(root, line_tag)
		cbc(row, "ID", str(index))
		cbc(row, qty_tag, _quantity(line["qty"]), unitCode=UNIT_CODES[line["unit"]])
		amount(row, "LineExtensionAmount", line["amount"])
		item = cac(row, "Item")
		description = _text(line.get("description"))
		name = _text(line["name"])
		if description and description != name:
			cbc(item, "Description", description)
		cbc(item, "Name", name[:200])
		tax_category(item, "ClassifiedTaxCategory", money(line.get("vat_rate")))
		cbc(cac(row, "Price"), "PriceAmount", _price(line["price"]), currencyID="NOK")

	return etree.tostring(root, xml_declaration=True, encoding="UTF-8", pretty_print=True)
