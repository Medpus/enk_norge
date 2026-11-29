"""Tilgang, historikk og gjentatte forespørsler med faktiske Frappe-dokumenter."""

import unittest
from uuid import uuid4

import frappe

from enk_norge import hours
from enk_norge.api import create_credit_note, dashboard, pay_purchase_privately
from enk_norge.setup import create_company, get_settings, list_companies
from enk_norge.tests.test_saft_integration import _mod11
from enk_norge.tests.test_workflows import WorkflowsTest


class AccessTest(unittest.TestCase):
	setUp = WorkflowsTest.setUp
	sale = WorkflowsTest.sale
	purchase = WorkflowsTest.purchase
	attach = WorkflowsTest.attach

	def test_external_event_retries_and_changed_payload(self):
		first = self.sale(external_id="event-1")
		self.assertEqual(first.name, self.sale(external_id="event-1").name)
		with self.assertRaises(frappe.ValidationError):
			self.sale(external_id="event-1", unit_price="10001")
		self.assertNotEqual(self.sale().name, self.sale().name)

	def test_tax_exception_requires_documented_basis(self):
		with self.assertRaises(frappe.ValidationError):
			self.sale(tax_treatment="Exempt")
		invoice = self.sale(tax_treatment="Exempt", tax_reason="Fiktiv undervisning, mval. § 3-5")
		invoice.enk_tax_reason = ""
		with self.assertRaises(frappe.ValidationError):
			invoice.submit()

	def test_foreign_service_requires_supplier_country(self):
		with self.assertRaises(frappe.ValidationError):
			self.purchase(foreign_service=1, vat_rate="0")
		self.supplier.country = "United States"
		self.supplier.save()
		invoice = self.purchase(foreign_service=1, vat_rate="0")
		self.attach(invoice)
		self.supplier.country = "Norway"
		self.supplier.save()
		with self.assertRaises(frappe.ValidationError):
			invoice.submit()

	def test_native_purchase_cannot_change_private_allocation(self):
		self.settings.vat_registered = 1
		self.settings.vat_registration_date = "2026-01-01"
		self.settings.save()
		invoice = self.purchase(business_fraction="0.6", deductible_fraction="0.6")
		self.attach(invoice)
		invoice.items[-1].expense_account = self.settings.software_account
		with self.assertRaises(frappe.ValidationError):
			invoice.submit()

	def test_native_purchase_cannot_inflate_tax_basis(self):
		self.settings.vat_registered = 1
		self.settings.vat_registration_date = "2026-01-01"
		self.settings.save()
		invoice = self.purchase()
		self.attach(invoice)
		invoice.enk_vat_basis = 2000
		invoice.enk_deductible_fraction = 0.5
		with self.assertRaises(frappe.ValidationError):
			invoice.submit()

	def test_cancelled_external_event_is_not_reused(self):
		invoice = self.sale(external_id="cancelled-event")
		invoice.submit()
		invoice.cancel()
		with self.assertRaises(frappe.ValidationError):
			self.sale(external_id="cancelled-event")

	def test_full_credit_note_retry_and_duplicate_native_credit_are_rejected(self):
		from erpnext.controllers.sales_and_purchase_return import make_return_doc

		original = self.sale()
		original.submit()
		first = create_credit_note("Sales Invoice", original.name, "2026-09-18")
		retry = create_credit_note("Sales Invoice", original.name, "2026-09-18")
		self.assertEqual(first["name"], retry["name"])
		self.assertTrue(retry["reused"])
		frappe.get_doc("Sales Invoice", first["name"]).submit()
		with self.assertRaises(frappe.ValidationError):
			create_credit_note("Sales Invoice", original.name, "2026-09-18")
		duplicate = make_return_doc("Sales Invoice", original.name)
		duplicate.posting_date = "2026-09-18"
		duplicate.insert()
		with self.assertRaises(frappe.ValidationError):
			duplicate.submit()

	def test_native_partial_credits_cannot_exceed_original_line(self):
		from erpnext.controllers.sales_and_purchase_return import make_return_doc

		original = self.sale()
		original.submit()
		first = make_return_doc("Sales Invoice", original.name)
		first.posting_date = "2026-09-18"
		first.items[0].qty = -0.4
		first.insert()
		first.submit()
		second = make_return_doc("Sales Invoice", original.name)
		second.posting_date = "2026-09-18"
		self.assertEqual(second.items[0].qty, -0.6)
		second.insert()
		second.submit()
		over_credit = make_return_doc("Sales Invoice", original.name)
		over_credit.posting_date = "2026-09-18"
		over_credit.items[0].qty = -0.01
		over_credit.insert()
		with self.assertRaises(frappe.ValidationError):
			over_credit.submit()

	def test_purchase_credit_note_does_not_require_sales_deferral_field(self):
		purchase = self.purchase()
		self.attach(purchase)
		purchase.submit()
		credit = create_credit_note("Purchase Invoice", purchase.name, "2026-09-18")
		self.assertEqual(credit["doctype"], "Purchase Invoice")
		note = frappe.get_doc("Purchase Invoice", credit["name"])
		self.attach(note)
		note.submit()
		self.assertEqual(str(note.bill_date), "2026-09-18")

	def test_draft_with_attachment_can_be_deleted(self):
		from enk_norge.documents import delete_draft

		purchase = self.purchase()
		self.attach(purchase)
		delete_draft("Purchase Invoice", purchase.name)
		self.assertFalse(frappe.db.exists("Purchase Invoice", purchase.name))
		self.assertFalse(
			frappe.db.exists("File", {"attached_to_doctype": "Purchase Invoice", "attached_to_name": purchase.name})
		)

	def test_native_asset_sale_and_perpetual_inventory_are_not_available_to_enk(self):
		from enk_norge.validation import validate_company_perpetual_inventory

		invoice = self.sale()
		invoice.items[0].is_fixed_asset = 1
		with self.assertRaises(frappe.ValidationError):
			invoice.submit()
		company = frappe.get_doc("Company", self.company)
		company.enable_perpetual_inventory = 1
		with self.assertRaises(frappe.ValidationError):
			validate_company_perpetual_inventory(company)

	def test_unsupported_native_accounting_drivers_are_hooked_for_enk(self):
		from enk_norge.validation import validate_subscription, validate_unsupported_native_accounting

		for doctype in ("Stock Entry", "POS Invoice", "Delivery Note", "Purchase Receipt"):
			self.assertIn(
				"enk_norge.validation.validate_unsupported_native_accounting",
				frappe.get_hooks("doc_events")[doctype]["before_submit"],
			)
			doc = frappe.new_doc(doctype)
			doc.company = self.company
			doc.posting_date = "2026-09-18"
			with self.assertRaises(frappe.ValidationError):
				validate_unsupported_native_accounting(doc)
		self.assertIn(
			"enk_norge.validation.validate_subscription",
			frappe.get_hooks("doc_events")["Subscription"]["before_insert"],
		)
		with self.assertRaises(frappe.ValidationError):
			validate_subscription(frappe._dict(company=self.company, submit_invoice=1))

	def test_private_payment_retry_and_conflicting_date(self):
		purchase = self.purchase()
		self.attach(purchase)
		purchase.submit()
		first = pay_purchase_privately(purchase.name, "2026-09-17")
		self.assertEqual(first["name"], pay_purchase_privately(purchase.name, "2026-09-17")["name"])
		with self.assertRaises(frappe.ValidationError):
			pay_purchase_privately(purchase.name, "2026-09-18")
		frappe.get_doc("Journal Entry", first["name"]).submit()
		self.assertEqual(first["name"], pay_purchase_privately(purchase.name, "2026-09-17")["name"])

	def test_generated_payment_cannot_change_financial_content(self):
		from enk_norge.banking import owner_transfer

		name = owner_transfer(self.company, "100", "2026-09-18", "Deposit", "Testinnskudd", "CONTRACT-1")[
			"name"
		]
		entry = frappe.get_doc("Journal Entry", name)
		entry.accounts[0].debit_in_account_currency = 200
		entry.accounts[1].credit_in_account_currency = 200
		with self.assertRaises(frappe.ValidationError):
			entry.submit()

	def test_manual_entry_requires_source_and_reason(self):
		entry = frappe.get_doc(
			dict(
				doctype="Journal Entry",
				company=self.company,
				posting_date="2026-09-18",
				accounts=[
					dict(account=self.settings.software_account, debit_in_account_currency=100),
					dict(account=self.settings.bank_ledger_account, credit_in_account_currency=100),
				],
			)
		).insert()
		with self.assertRaises(frappe.ValidationError):
			entry.submit()
		entry.reload()
		entry.enk_manual_reason = "Dokumentert korreksjon til test"
		entry.save()
		with self.assertRaises(frappe.ValidationError):
			entry.submit()
		entry.reload()
		self.attach(entry)
		entry.submit()

	def test_registered_zero_vat_purchase_requires_reason(self):
		self.settings.vat_registered = 1
		self.settings.vat_registration_date = "2026-01-01"
		self.settings.save()
		with self.assertRaises(frappe.ValidationError):
			self.purchase(vat_rate="0")
		invoice = self.purchase(vat_rate="0", tax_reason="Fiktiv leverandør er ikke MVA-registrert")
		self.attach(invoice)
		invoice.submit()
		self.assertEqual(invoice.enk_tax_treatment, "No input VAT")

	def test_posted_setup_identity_and_mapping_are_preserved(self):
		self.sale().submit()
		self.settings.bank_account = "86011117963"
		with self.assertRaises(frappe.ValidationError):
			self.settings.save()
		self.settings.reload()
		self.settings.accounts[0].grouping_code = "1500"
		with self.assertRaises(frappe.ValidationError):
			self.settings.save()

	def test_company_user_permission_applies_to_endpoints(self):
		other = create_company(
			dict(
				company_name="Annet tilgangstestforetak " + uuid4().hex[:8],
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
		user = frappe.get_doc(
			dict(
				doctype="User",
				email=f"enk-test-{uuid4().hex}@example.invalid",
				first_name="Tilgangstest",
				send_welcome_email=0,
				roles=[dict(role="Accounts User")],
			)
		).insert()
		frappe.get_doc(
			dict(
				doctype="User Permission",
				user=user.name,
				allow="Company",
				for_value=self.company,
				apply_to_all_doctypes=1,
			)
		).insert()
		frappe.set_user(user.name)
		self.assertEqual(get_settings(self.company).company, self.company)
		self.assertIn(self.company, [row["company"] for row in list_companies()])
		self.assertNotIn(other, [row["company"] for row in list_companies()])
		with self.assertRaises(frappe.PermissionError):
			get_settings(other)
		with self.assertRaises(frappe.PermissionError):
			dashboard(other)
		with self.assertRaises(frappe.PermissionError):
			get_settings(self.company, write=True)


	def test_owner_hours_endpoints_respect_company_permission(self):
		from enk_norge import documents, hours
		from enk_norge.setup import OWNER_ROLES

		other = create_company(
			dict(
				company_name="Annet timeforetak " + uuid4().hex[:8],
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

		def log(company, description):
			return hours.log_hours(
				dict(company=company, customer=self.customer.name, rate="1000", date="2026-09-01", hours="2", description=description)
			)

		mine, foreign = log(self.company, "Egne timer"), log(other, "Andres timer")
		draft = hours.invoice_hours(
			dict(
				company=self.company,
				timesheet=mine["timesheet"],
				posting_date="2026-09-30",
				due_date="2026-10-14",
				delivery_description="Konsulenttimer",
			)
		)
		owner = frappe.get_doc(
			dict(
				doctype="User",
				email=f"enk-eier-{uuid4().hex}@example.invalid",
				first_name="Eier",
				user_type="System User",
				send_welcome_email=0,
				roles=[dict(role=role) for role in OWNER_ROLES],
			)
		).insert()
		frappe.get_doc(
			dict(doctype="User Permission", user=owner.name, allow="Company", for_value=self.company, apply_to_all_doctypes=1)
		).insert()
		frappe.set_user(owner.name)
		own_row = hours.list_hours(self.company)["rows"][0]
		self.assertEqual((own_row["state"], own_row["invoice"]), ("draft", draft["name"]))
		with self.assertRaises(frappe.PermissionError):
			hours.list_hours(other)
		with self.assertRaises(frappe.PermissionError):
			documents.document_counts(other)
		with self.assertRaises(frappe.PermissionError):
			documents.list_documents(other, "sales", status="draft")
		foreign_row = frappe.db.get_value("Timesheet Detail", {"parent": foreign["timesheet"]}, "name")
		change = dict(timesheet=foreign["timesheet"], row=foreign_row, date="2026-09-01", hours="1", rate="1", description="x")
		with self.assertRaises(frappe.PermissionError):
			hours.update_hours(change)
		with self.assertRaises(frappe.PermissionError):
			hours.remove_hours(foreign["timesheet"], foreign_row)
		self.assertEqual(documents.document_counts(self.company)["sales"]["counts"]["draft"], 1)
		self.assertEqual(len(documents.get_document("Sales Invoice", draft["name"])["hours_edit"]["logs"]), 1)
		hours.update_hours(dict(change, timesheet=own_row["timesheet"], row=own_row["row"], hours="3", rate="1100"))
		hours.update_hours_invoice(draft["name"], dict(logs=documents.get_document("Sales Invoice", draft["name"])["hours_edit"]["logs"]))
		self.assertEqual(documents.get_document("Sales Invoice", draft["name"])["grand_total"], "3300.0")

	def test_owner_new_endpoints_respect_company_permission(self):
		from unittest.mock import patch

		from enk_norge import documents, journal, mailing, products, projects, quotes, reports
		from enk_norge.setup import OWNER_ROLES

		other = create_company(
			dict(
				company_name="Annet nyfunksjonsforetak " + uuid4().hex[:8],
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
		quote_data = lambda company: dict(  # noqa: E731
			company=company,
			customer=self.customer.name,
			customer_address=self.address.name,
			transaction_date="2026-11-01",
			valid_till="2026-12-24",
			items=[dict(description="Workshop", quantity="1", unit_price="1000")],
		)
		foreign_quote = quotes.create_quote(quote_data(other))["name"]
		foreign_invoice = self.sale(company=other)
		foreign_invoice.submit()
		foreign_project = projects.create_project(dict(company=other, project_name="Andres prosjekt"))["name"]
		foreign_product = products.create_product(dict(company=other, name="Andres produkt", price="10"))["item_code"]
		owner = frappe.get_doc(
			dict(
				doctype="User",
				email=f"enk-eier-{uuid4().hex}@example.invalid",
				first_name="Eier",
				user_type="System User",
				send_welcome_email=0,
				roles=[dict(role=role) for role in OWNER_ROLES],
			)
		).insert()
		frappe.get_doc(
			dict(doctype="User Permission", user=owner.name, allow="Company", for_value=self.company, apply_to_all_doctypes=1)
		).insert()
		frappe.set_user(owner.name)
		year = ("2026-01-01", "2026-12-31")
		# Eierens egne kall fungerer med vanlige eierroller, uten Administrator.
		quote = quotes.create_quote(quote_data(self.company))["name"]
		self.assertEqual(quotes.get_quote(quote)["status"], "draft")
		self.assertEqual(quotes.list_quotes(self.company)[0]["name"], quote)
		self.assertEqual(quotes.quote_counts(self.company)["counts"]["draft"], 1)
		quotes.update_quote(quote, quote_data(self.company))
		self.assertEqual(quotes.set_quote_status(quote, "sent")["status"], "sent")
		product = products.create_product(dict(company=self.company, name="Eget produkt", price="100", unit="Hour"))
		self.assertEqual(products.update_product(product["item_code"], dict(price="150"))["price"], "150.0")
		self.assertEqual([row["name"] for row in products.list_products(self.company)], ["Eget produkt"])
		project = projects.create_project(dict(company=self.company, project_name="Eget prosjekt", customer=self.customer.name))["name"]
		self.assertEqual(projects.list_projects(self.company)[0]["name"], project)
		self.assertEqual(projects.project_detail(project)["name"], project)
		hours.log_hours(
			dict(company=self.company, customer=self.customer.name, rate="1000", date="2026-09-01", hours="2", description="Arbeid", project=project)
		)
		self.assertEqual(hours.list_hours(self.company, project=project)["rows"][0]["project"], project)
		entry = journal.create_other_entry(
			dict(
				company=self.company,
				posting_date="2026-09-18",
				description="Korrigering",
				reason="Fiktiv korrigering",
				lines=[
					dict(account=self.settings.fees_account, debit="10"),
					dict(account=self.settings.software_account, credit="10"),
				],
			)
		)
		self.assertTrue(journal.list_accounts(self.company))
		self.assertEqual(journal.other_entry_status(entry["name"])["missing"], ["Legg ved kildebilag (privat fil)."])
		invoice = self.sale()
		own = frappe.get_doc("Sales Invoice", invoice.name)
		own.submit()
		with patch.object(mailing, "_deliver"), patch.object(mailing, "_outgoing_account", return_value="firma@example.invalid"):
			self.assertTrue(mailing.mail_ready()["can_send"])
			self.assertTrue(mailing.mail_defaults("Sales Invoice", own.name)["subject"])
			self.assertTrue(mailing.send_invoice(own.name, "kunde@example.invalid")["sent_at"])
			self.assertTrue(mailing.send_quote(quote, "kunde@example.invalid")["sent_at"])
		self.assertTrue(documents.get_document("Sales Invoice", own.name)["sent_at"])
		self.assertTrue(reports.trial_balance(self.company, *year)["balanced"])
		self.assertTrue(reports.balance_sheet(self.company, "2026-12-31")["balanced"])
		self.assertEqual(reports.income_statement(self.company, *year)["income"]["total"], "10000.00")
		self.assertEqual(reports.general_ledger(self.company, self.settings.income_account, *year)["closing"], "-10000.00")
		self.assertEqual(len(reports.journal(self.company, *year)["rows"]), 1)
		self.assertEqual(reports.receivables(self.company)["total"], "10000.00")
		self.assertEqual(reports.payables(self.company)["total"], "0.00")
		# Andre foretak er stengt for alle nye endepunkter.
		denied = [
			lambda: quotes.list_quotes(other),
			lambda: quotes.quote_counts(other),
			lambda: quotes.create_quote(quote_data(other)),
			lambda: quotes.get_quote(foreign_quote),
			lambda: quotes.update_quote(foreign_quote, quote_data(other)),
			lambda: quotes.set_quote_status(foreign_quote, "sent"),
			lambda: quotes.delete_quote(foreign_quote),
			lambda: quotes.quote_to_invoice(foreign_quote),
			lambda: products.list_products(other),
			lambda: products.create_product(dict(company=other, name="Nytt", price="1")),
			lambda: products.update_product(foreign_product, dict(price="1")),
			lambda: products.set_product_active(foreign_product, 0),
			lambda: projects.list_projects(other),
			lambda: projects.create_project(dict(company=other, project_name="Nytt")),
			lambda: projects.project_detail(foreign_project),
			lambda: projects.update_project(foreign_project, dict(project_name="Hijack")),
			lambda: projects.set_project_status(foreign_project, "completed"),
			lambda: projects.delete_project(foreign_project),
			lambda: journal.list_accounts(other),
			lambda: journal.create_other_entry(dict(company=other)),
			lambda: mailing.mail_defaults("Sales Invoice", foreign_invoice.name),
			lambda: mailing.send_invoice(foreign_invoice.name, "kunde@example.invalid"),
			lambda: mailing.send_reminder(foreign_invoice.name, "kunde@example.invalid"),
			lambda: mailing.send_quote(foreign_quote, "kunde@example.invalid"),
			lambda: reports.income_statement(other, *year),
			lambda: reports.balance_sheet(other, "2026-12-31"),
			lambda: reports.trial_balance(other, *year),
			lambda: reports.general_ledger(other, get_settings(self.company).income_account, *year),
			lambda: reports.journal(other, *year),
			lambda: reports.receivables(other),
			lambda: reports.payables(other),
			lambda: documents.list_documents(other, "sales", project=foreign_project),
			lambda: hours.log_hours(dict(company=other, customer=self.customer.name, rate="1", date="2026-09-01", hours="1", description="x")),
		]
		for index, call in enumerate(denied):
			with self.subTest(call=index), self.assertRaises(frappe.PermissionError):
				call()

	def test_owner_bank_reconciliation_respects_company_permission(self):
		from enk_norge import bank_reconcile as br
		from enk_norge.banking import import_bank_csv
		from enk_norge.setup import OWNER_ROLES

		other = create_company(
			dict(
				company_name="Annet bankforetak " + uuid4().hex[:8],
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
		content = "transaction_id,date,amount,currency,description\n{}-1,2026-09-25,10000.00,NOK,Innbetaling\n"
		foreign_file = frappe.get_doc(dict(doctype="File", file_name="bank.csv", is_private=1, content=content.format("foreign"))).insert()
		import_bank_csv(other, foreign_file.file_url)
		foreign_line = frappe.db.get_value("Bank Transaction", {"company": other}, "name")
		invoice = self.sale()
		invoice.submit()
		owner = frappe.get_doc(
			dict(
				doctype="User",
				email=f"enk-bank-{uuid4().hex}@example.invalid",
				first_name="Bankeier",
				user_type="System User",
				send_welcome_email=0,
				roles=[dict(role=role) for role in OWNER_ROLES],
			)
		).insert()
		frappe.get_doc(
			dict(doctype="User Permission", user=owner.name, allow="Company", for_value=self.company, apply_to_all_doctypes=1)
		).insert()
		frappe.set_user(owner.name)
		own_file = frappe.get_doc(dict(doctype="File", file_name="bank.csv", is_private=1, content=content.format("own"))).insert()
		import_bank_csv(self.company, own_file.file_url)
		line = frappe.db.get_value("Bank Transaction", {"company": self.company}, "name")
		self.assertEqual(br.bank_status(self.company)["open"], 1)
		top = br.list_lines(self.company, "open")["rows"][0]["suggestions"][0]
		self.assertEqual(top["name"], invoice.name)
		self.assertTrue(br.link_candidates(self.company, line) == [])
		br.confirm_match(self.company, line, "Sales Invoice", invoice.name)
		self.assertEqual(br.bank_status(self.company)["open"], 0)
		br.undo_reconciliation(self.company, line)
		self.assertEqual(br.bank_status(self.company)["open"], 1)
		br.ignore_line(self.company, line, "Fiktiv grunn")
		denied = [
			lambda: br.bank_status(other),
			lambda: br.list_lines(other, "open"),
			lambda: br.link_candidates(other, foreign_line),
			lambda: br.confirm_match(other, foreign_line, "Sales Invoice", invoice.name),
			lambda: br.link_existing(other, foreign_line, "Payment Entry", "X"),
			lambda: br.reconcile_owner_transfer(other, foreign_line, "Deposit"),
			lambda: br.reconcile_fee(other, foreign_line),
			lambda: br.ignore_line(other, foreign_line, "Nei"),
			lambda: br.undo_reconciliation(other, foreign_line),
			# Riktig foretak, men banklinje fra et annet foretak.
			lambda: br.confirm_match(self.company, foreign_line, "Sales Invoice", invoice.name),
			lambda: br.ignore_line(self.company, foreign_line, "Nei"),
		]
		for index, call in enumerate(denied):
			with self.subTest(call=index), self.assertRaises((frappe.PermissionError, frappe.ValidationError)):
				call()


def run():
	if frappe.local.site != "test.localhost":
		raise RuntimeError("Kun test.localhost kan kjøre disse integrasjonstestene.")
	result = unittest.TextTestRunner(verbosity=2).run(
		unittest.defaultTestLoader.loadTestsFromTestCase(AccessTest)
	)
	frappe.db.rollback()
	if not result.wasSuccessful():
		raise RuntimeError("ENK-tilgangstestene feilet.")
	return {"tests": result.testsRun, "successful": True}
