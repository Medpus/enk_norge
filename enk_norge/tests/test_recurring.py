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
		# Fakturadatoen ligger i måneden den gjelder, så inntekten havner i riktig måned og år.
		self.assertEqual(str(doc.posting_date), "2026-04-01")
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
		self.assertEqual(recurring.get_recurring(config.name)["history"][0]["name"], made["name"])
		with self.assertRaises(frappe.ValidationError):
			recurring.template_from_invoice(made["name"])
		other = WorkflowsTest.sale(self, posting_date="2026-03-10", delivery_date="2026-03-10", due_date="2026-03-24")
		template = recurring.template_from_invoice(other.name)
		# Fakturaen dekker mars, så den faste fakturaen starter i april.
		self.assertEqual(template["first_period"], "2026-04-01")
		self.assertEqual(len(template["items"]), 1)

	def product(self, price="2500", interval="Month"):
		from enk_norge import products

		return products.create_product(
			dict(company=self.company, name="Drift " + uuid4().hex[:6], price=price, interval=interval)
		)

	def sale_with_recurring(self, posting="2026-03-05", billing="Advance", **overrides):
		from enk_norge.api import create_sale

		product = self.product()
		data = dict(
			company=self.company,
			customer=self.customer.name,
			customer_address=self.address.name,
			posting_date=posting,
			delivery_date=posting,
			due_date="2026-03-19",
			customer_reference="Kari Fiktiv",
			items=[dict(description="Drift og overvåking", quantity="1", unit_price="2500", product=product["item_code"])],
			recurring=dict(billing=billing),
		)
		data.update(overrides)
		return product, create_sale(data)

	def test_invoice_form_starts_recurring_and_month_is_not_made_twice(self):
		product, result = self.sale_with_recurring()
		config = frappe.get_doc("ENK Recurring Invoice", result["recurring"])
		self.assertEqual(str(config.first_period), "2026-03-01")
		self.assertEqual(str(config.last_period), "2026-03-01")
		self.assertEqual(config.day_of_month, 5)
		self.assertEqual(config.due_days, 14)
		self.assertEqual(config.customer_reference, "Kari Fiktiv")
		self.assertEqual(config.items[0].product, product["item_code"])
		self.assertEqual(config.start_invoice, result["name"])
		# Månedsproduktet får måneden i linjen, på første faktura som på de neste.
		self.assertEqual(config.items[0].description, "Drift og overvåking {periode}")
		self.assertEqual(config.title, "Drift og overvåking")
		first = frappe.get_doc("Sales Invoice", result["name"])
		self.assertEqual(first.enk_recurring_invoice, config.name)
		self.assertEqual(first.items[0].enk_product, product["item_code"])
		self.assertEqual(first.items[0].description, "Drift og overvåking mars 2026")
		self.assertEqual(first.enk_delivery_description, "Drift og overvåking, mars 2026")
		recurring.generate_all("2026-03-05")
		recurring.generate_all("2026-03-31")
		self.assertEqual([r.name for r in self.drafts(config)], [first.name])
		recurring.generate_all("2026-04-05")
		rows = self.drafts(config)
		self.assertEqual([str(r.enk_recurring_period) for r in rows], ["2026-03-01", "2026-04-01"])
		april = frappe.get_doc("Sales Invoice", rows[1].name)
		self.assertEqual(str(april.posting_date), "2026-04-05")
		self.assertEqual(april.items[0].enk_product, product["item_code"])
		self.assertEqual(april.items[0].description, "Drift og overvåking april 2026")
		self.assertEqual(april.enk_delivery_description, "Drift og overvåking, april 2026")

	def edit_first(self, result, product, **changes):
		from enk_norge.api import create_sale

		first = frappe.get_doc("Sales Invoice", result["name"])
		data = dict(
			company=self.company,
			customer=self.customer.name,
			customer_address=self.address.name,
			posting_date=str(first.posting_date),
			delivery_date=str(first.enk_delivery_date),
			due_date=str(first.due_date),
			customer_reference=first.po_no,
			items=[
				dict(description=row.description, quantity=str(row.qty), unit_price=str(row.rate), product=row.enk_product)
				for row in first.items
			],
			draft=first.name,
		)
		data.update(changes)
		create_sale(data)
		return frappe.get_doc("Sales Invoice", first.name)

	def test_moving_the_first_draft_moves_the_first_month(self):
		product, result = self.sale_with_recurring()
		# Lagret uendret: ingenting flytter seg.
		first = self.edit_first(result, product)
		self.assertEqual(first.items[0].description, "Drift og overvåking mars 2026")
		first = self.edit_first(result, product, posting_date="2026-04-10", delivery_date="2026-04-10", due_date="2026-04-24")
		self.assertEqual(first.items[0].description, "Drift og overvåking april 2026")
		self.assertEqual(str(first.enk_recurring_period), "2026-04-01")
		from enk_norge.documents import _edit_values

		self.assertEqual(_edit_values(first)["recurring"]["first"], True)
		config = frappe.get_doc("ENK Recurring Invoice", result["recurring"])
		self.assertEqual((str(config.first_period), str(config.last_period)), ("2026-04-01", "2026-04-01"))
		self.assertEqual(config.day_of_month, 10)
		recurring.generate_all("2026-04-30")
		self.assertEqual([r.name for r in self.drafts(config)], [first.name])
		recurring.generate_all("2026-05-10")
		self.assertEqual([str(r.enk_recurring_period) for r in self.drafts(config)], ["2026-04-01", "2026-05-01"])
		# Når neste måned er laget, er første kladd en vanlig kladd: den gjelder fortsatt april.
		first = self.edit_first(result, product, posting_date="2026-06-01", delivery_date="2026-06-01", due_date="2026-06-15")
		self.assertEqual(first.items[0].description, "Drift og overvåking april 2026")
		self.assertEqual(str(first.enk_recurring_period), "2026-04-01")
		self.assertEqual(str(frappe.db.get_value("ENK Recurring Invoice", config.name, "first_period")), "2026-04-01")

	def test_deleting_the_first_draft_removes_the_unused_recurring_invoice(self):
		from enk_norge.documents import delete_draft

		_product, result = self.sale_with_recurring()
		delete_draft("Sales Invoice", result["name"])
		self.assertFalse(frappe.db.exists("ENK Recurring Invoice", result["recurring"]))

		_product, result = self.sale_with_recurring()
		recurring.generate_all("2026-04-05")
		delete_draft("Sales Invoice", result["name"])
		self.assertTrue(frappe.db.exists("ENK Recurring Invoice", result["recurring"]))

	def test_reference_written_on_an_invoice_is_kept_for_next_months(self):
		from enk_norge.peppol import set_customer_reference

		product, result = self.sale_with_recurring(customer_reference="")
		reference = lambda: frappe.db.get_value("ENK Recurring Invoice", result["recurring"], "customer_reference")
		self.assertFalse(reference())
		self.edit_first(result, product, customer_reference="Kari Fiktiv")
		self.assertEqual(reference(), "Kari Fiktiv")
		# Har den faste fakturaen en referanse, gjelder en annen referanse bare den ene fakturaen.
		self.edit_first(result, product, customer_reference="Ordre 42")
		self.assertEqual(reference(), "Kari Fiktiv")

		# Referansen kan også skrives inn etter bokføring, når EHF-en mangler den.
		frappe.db.set_value("ENK Recurring Invoice", result["recurring"], "customer_reference", None)
		frappe.get_doc("Sales Invoice", result["name"]).submit()
		set_customer_reference(result["name"], "Ola Fiktiv")
		self.assertEqual(reference(), "Ola Fiktiv")
		recurring.generate_all("2026-04-05")
		april = self.drafts(frappe._dict(name=result["recurring"]))[1]
		self.assertEqual(frappe.db.get_value("Sales Invoice", april.name, "po_no"), "Ola Fiktiv")

	def test_month_written_by_hand_or_as_placeholder_follows_the_month(self):
		_product, result = self.sale_with_recurring(
			items=[
				dict(description="Support MARS 2026", quantity="1", unit_price="500"),
				dict(description="Lagring {periode}\nInkluderer backup", quantity="1", unit_price="100"),
			]
		)
		config = frappe.get_doc("ENK Recurring Invoice", result["recurring"])
		self.assertEqual([row.description for row in config.items], ["Support {periode}", "Lagring {periode}\nInkluderer backup"])
		first = frappe.get_doc("Sales Invoice", result["name"])
		self.assertEqual([row.description for row in first.items], ["Support mars 2026", "Lagring mars 2026\nInkluderer backup"])
		recurring.generate_all("2026-04-05")
		april = frappe.get_doc("Sales Invoice", self.drafts(config)[1].name)
		self.assertEqual(april.items[0].description, "Support april 2026")

	def test_arrears_from_invoice_form_covers_previous_month(self):
		_product, result = self.sale_with_recurring(posting="2026-04-03", billing="Arrears", due_date="2026-04-17")
		config = frappe.get_doc("ENK Recurring Invoice", result["recurring"])
		self.assertEqual(str(config.first_period), "2026-03-01")
		recurring.generate_all("2026-05-02")
		self.assertEqual(len(self.drafts(config)), 1)
		recurring.generate_all("2026-05-03")
		self.assertEqual([str(r.enk_recurring_period) for r in self.drafts(config)], ["2026-03-01", "2026-04-01"])

	def test_only_ordinary_unpaid_sales_in_nok_can_repeat(self):
		for overrides in (
			dict(payment_method="Bank"),
			dict(tax_treatment="Exempt", tax_reason="Fiktiv unntaksregel"),
		):
			with self.subTest(overrides=overrides), self.assertRaises(frappe.ValidationError):
				self.sale_with_recurring(**overrides)

	def test_line_product_must_belong_to_company(self):
		from enk_norge.api import create_sale

		from enk_norge.products import _item_group

		item = frappe.get_doc(
			dict(doctype="Item", item_code="FREMMED-" + uuid4().hex[:6], item_group=_item_group(), stock_uom="Nos", is_stock_item=0)
		).insert()
		with self.assertRaises(frappe.ValidationError):
			create_sale(
				dict(
					company=self.company,
					customer=self.customer.name,
					customer_address=self.address.name,
					posting_date="2026-03-05",
					delivery_date="2026-03-05",
					due_date="2026-03-19",
					items=[dict(description="Noe", quantity="1", unit_price="100", product=item.name)],
				)
			)

	def test_end_period_stops_drafts(self):
		config = self.config(end_period="2026-04-20")
		recurring.generate_all("2026-06-01")
		self.assertEqual([str(r.enk_recurring_period) for r in self.drafts(config)], ["2026-03-01", "2026-04-01"])
		summary = recurring.get_recurring(config.name)
		self.assertTrue(summary["ended"])
		self.assertIsNone(summary["next_date"])
		with self.assertRaises(frappe.ValidationError):
			recurring.generate_now(config.name)
		with self.assertRaises(frappe.ValidationError):
			self.config(end_period="2026-02-01")

	def test_arrears_is_not_made_before_month_is_over(self):
		config = self.config(billing="Arrears", first_period="2026-03-01")
		with patch.object(recurring, "today", return_value="2026-03-20"), self.assertRaises(frappe.ValidationError):
			recurring.generate_now(config.name)
		with patch.object(recurring, "today", return_value="2026-04-01"):
			made = recurring.generate_now(config.name)
		self.assertEqual(str(frappe.db.get_value("Sales Invoice", made["name"], "posting_date")), "2026-04-01")

	def test_new_product_price_can_be_given_to_agreements(self):
		from enk_norge import products

		product = self.product()
		config = self.config(
			items=[dict(product=product["item_code"], description="Drift {periode}", quantity=1, unit_price="2500")]
		)
		changed = products.update_product(product["item_code"], dict(price="3000"))
		self.assertEqual(changed["outdated_recurring"], 1)
		self.assertEqual(recurring.apply_product_price(product["item_code"])["updated"], 1)
		self.assertEqual(frappe.get_doc("ENK Recurring Invoice", config.name).items[0].unit_price, 3000)
		self.assertEqual(products.update_product(product["item_code"], dict(price="3000"))["outdated_recurring"], 0)
		self.assertEqual(products.list_products(self.company, search=product["name"])[0]["interval"], "Month")

	def test_sales_report_groups_by_customer_product_and_agreement(self):
		from enk_norge import reports

		product, result = self.sale_with_recurring()
		frappe.get_doc("Sales Invoice", result["name"]).submit()
		WorkflowsTest.sale(self, posting_date="2026-03-10", delivery_date="2026-03-10", due_date="2026-03-24", unit_price="1000").submit()
		self.assertEqual(recurring.get_recurring(result["recurring"])["history"][0]["sent_at"], None)
		data = reports.sales(self.company, "2026-03-01", "2026-03-31")
		self.assertEqual(data["total"], "3500.00")
		self.assertEqual(data["invoices"], 2)
		self.assertEqual(data["customers"], [dict(key=self.customer.name, label=self.customer.customer_name, amount="3500.00")])
		self.assertEqual(
			[(row["key"], row["amount"]) for row in data["products"]], [(product["item_code"], "2500.00"), (None, "1000.00")]
		)
		self.assertEqual([row["amount"] for row in data["recurring"]], ["2500.00", "1000.00"])
		# En kreditnota trekkes fra på den faste fakturaen den krediterer.
		from enk_norge.api import create_credit_note

		credit = create_credit_note("Sales Invoice", result["name"], "2026-03-20")
		frappe.get_doc("Sales Invoice", credit["name"]).submit()
		data = reports.sales(self.company, "2026-03-01", "2026-03-31")
		self.assertEqual(data["total"], "1000.00")
		by_agreement = {row["key"]: row["amount"] for row in data["recurring"]}
		self.assertEqual(by_agreement[result["recurring"]], "0.00")
		self.assertEqual(by_agreement[None], "1000.00")
