"""Rapportene avstemmes mot hovedboken."""

import unittest
from decimal import Decimal

import frappe

from enk_norge import banking, reports
from enk_norge.api import create_credit_note, create_sale, dashboard, pay_purchase_privately
from enk_norge.tests.test_workflows import WorkflowsTest

D = Decimal


def gl_balance(account, **conditions):
	sql = "select coalesce(sum(debit - credit), 0) from `tabGL Entry` where account = %s and is_cancelled = 0"
	args = [account]
	for key, value in conditions.items():
		sql += f" and {key}"
		args.append(value)
	return D(str(frappe.db.sql(sql, args)[0][0]))


class ReportsTest(unittest.TestCase):
	setUp = WorkflowsTest.setUp
	tearDown = WorkflowsTest.tearDown
	sale = WorkflowsTest.sale
	purchase = WorkflowsTest.purchase
	attach = WorkflowsTest.attach

	YEAR = ("2026-01-01", "2026-12-31")

	def pay_sale(self, invoice, amount, date, reference):
		payment = banking.create_payment("Sales Invoice", invoice.name, amount, date, reference)
		frappe.get_doc("Payment Entry", payment["name"]).submit()

	def populate(self):
		self.settings.vat_registered = 1
		self.settings.vat_registration_date = "2026-01-01"
		self.settings.save()
		self.invoice = self.sale(tax_treatment="Domestic 25")
		self.invoice.submit()
		self.pay_sale(self.invoice, "4000", "2026-09-20", "Delbetaling 1")
		self.second = self.sale(unit_price="2000", posting_date="2026-10-05", due_date="2026-10-19")
		self.second.submit()
		buy = self.purchase(bill_no="LEV-1", gross_amount="1250")
		self.attach(buy)
		buy.submit()
		self.paid_buy = self.purchase(bill_no="LEV-2", gross_amount="500", vat_rate="0", tax_reason="Fiktiv leverandør uten MVA")
		self.attach(self.paid_buy)
		self.paid_buy.submit()
		self.buy = buy
		private = pay_purchase_privately(self.paid_buy.name, "2026-09-18")
		frappe.get_doc("Journal Entry", private["name"]).submit()
		deposit = banking.owner_transfer(self.company, "5000", "2026-09-18", "Deposit", "Innskudd test", "REF-INN-1")
		frappe.get_doc("Journal Entry", deposit["name"]).submit()

	def test_trial_balance_sums_to_zero_and_matches_ledger(self):
		self.populate()
		report = reports.trial_balance(self.company, *self.YEAR)
		self.assertTrue(report["balanced"])
		self.assertEqual(report["totals"]["opening"], "0.00")
		self.assertEqual(report["totals"]["closing"], "0.00")
		self.assertEqual(report["totals"]["debit"], report["totals"]["credit"])
		self.assertGreater(D(report["totals"]["debit"]), 0)
		by_account = {row["account"]: row for row in report["rows"]}
		for account in (self.settings.bank_ledger_account, self.settings.receivable_account, self.settings.income_account):
			self.assertEqual(D(by_account[account]["closing"]), gl_balance(account))
		bank = by_account[self.settings.bank_ledger_account]
		self.assertEqual(bank["closing"], str(D(bank["opening"]) + D(bank["debit"]) - D(bank["credit"])))
		self.assertEqual(D(bank["closing"]), D("4000") + D("5000"))

	def test_trial_balance_opening_balances_roll_forward(self):
		self.populate()
		later = reports.trial_balance(self.company, "2026-10-01", "2026-12-31")
		earlier = reports.trial_balance(self.company, "2026-01-01", "2026-09-30")
		self.assertTrue(later["balanced"] and earlier["balanced"])
		earlier_rows = {row["account"]: row for row in earlier["rows"]}
		for row in later["rows"]:
			if row["account"] in earlier_rows:
				self.assertEqual(row["opening"], earlier_rows[row["account"]]["closing"])
		self.assertEqual(later["totals"]["opening"], "0.00")

	def test_income_statement_matches_ledger_and_dashboard(self):
		self.populate()
		report = reports.income_statement(self.company, *self.YEAR)
		income = Decimal(report["income"]["total"])
		expenses = Decimal(report["expenses"]["total"])
		self.assertEqual(Decimal(report["result"]), income - expenses)
		self.assertEqual(income, D("10000") + D("2000"))
		self.assertEqual(expenses, D("1000") + D("500"))
		self.assertEqual(sum(Decimal(row["amount"]) for row in report["income"]["rows"]), income)
		self.assertEqual(sum(Decimal(row["amount"]) for row in report["expenses"]["rows"]), expenses)
		dash = dashboard(self.company)
		self.assertEqual((Decimal(dash["income"]), Decimal(dash["expenses"]), Decimal(dash["result"])), (income, expenses, income - expenses))
		self.assertIsNone(report["compare"])
		self.assertTrue(all(row["previous"] is None for row in report["income"]["rows"]))

	def test_dashboard_overview_and_income_statement_use_same_ledger_basis(self):
		from frappe.utils import getdate, today

		from enk_norge import documents, journal

		self.populate()
		year = getdate(today()).year
		# Poster datert senere i året (periodisering, omvendt MVA) skal også være med.
		entry = journal.create_other_entry(
			dict(
				company=self.company,
				posting_date=f"{year}-12-31",
				description="Periodisering fiktiv",
				reason="Test av felles grunnlag for oversikt og rapporter.",
				lines=[
					dict(account=self.settings.fees_account, debit="300"),
					dict(account=self.settings.income_account, credit="300"),
				],
			)
		)
		journal_entry = frappe.get_doc("Journal Entry", entry["name"])
		self.attach(journal_entry)
		journal_entry.submit()
		report = reports.income_statement(self.company, f"{year}-01-01", f"{year}-12-31")
		dash = dashboard(self.company)
		self.assertEqual(dash["year"], year)
		self.assertEqual(Decimal(dash["income"]), Decimal(report["income"]["total"]))
		self.assertEqual(Decimal(dash["expenses"]), Decimal(report["expenses"]["total"]))
		self.assertEqual(Decimal(dash["result"]), Decimal(report["result"]))
		overview = documents.overview(self.company, year)
		self.assertEqual(sum(D(str(c["amount"])) for c in overview["categories"]), Decimal(report["expenses"]["total"]))
		self.assertEqual(sum(D(str(m["income"])) for m in overview["months"]), Decimal(report["income"]["total"]))
		self.assertEqual(sum(D(str(m["expense"])) for m in overview["months"]), Decimal(report["expenses"]["total"]))

	def test_income_statement_periods_and_comparison(self):
		self.populate()
		september = reports.income_statement(self.company, "2026-09-01", "2026-09-30")
		october = reports.income_statement(self.company, "2026-10-01", "2026-10-31", "2026-09-01", "2026-09-30")
		self.assertEqual(september["income"]["total"], "10000.00")
		self.assertEqual(october["income"]["total"], "2000.00")
		self.assertEqual(october["income"]["previous_total"], "10000.00")
		self.assertEqual(october["previous_result"], september["result"])
		self.assertEqual(october["compare"], dict(from_date="2026-09-01", to_date="2026-09-30"))
		income_rows = {row["account"]: row for row in october["income"]["rows"]}
		self.assertEqual((income_rows[self.settings.income_account]["amount"], income_rows[self.settings.income_account]["previous"]), ("2000.00", "10000.00"))
		last_year = reports.income_statement(self.company, "2026-01-01", "2026-12-31", compare_previous_year=1)
		self.assertEqual(last_year["compare"], dict(from_date="2025-01-01", to_date="2025-12-31"))
		self.assertEqual((last_year["income"]["previous_total"], last_year["previous_result"]), ("0.00", "0.00"))
		with self.assertRaises(frappe.ValidationError):
			reports.income_statement(self.company, "2026-02-01", "2026-01-01")
		with self.assertRaises(frappe.ValidationError):
			reports.income_statement(self.company, None, "2026-01-01")

	def test_balance_sheet_balances_and_includes_result(self):
		self.populate()
		report = reports.balance_sheet(self.company, "2026-12-31")
		self.assertTrue(report["balanced"])
		assets = D(report["assets"]["total"])
		self.assertEqual(assets, D(report["liabilities"]["total"]) + D(report["equity"]["total"]) + D(report["result_to_date"]))
		result = reports.income_statement(self.company, *self.YEAR)["result"]
		self.assertEqual(report["result_to_date"], result)
		rows = {row["account"]: D(row["amount"]) for row in report["assets"]["rows"]}
		self.assertEqual(rows[self.settings.bank_ledger_account], D(dashboard(self.company)["bank_balance"]))
		self.assertEqual(rows[self.settings.receivable_account], D("12500") - D("4000") + D("2500"))
		equity = {row["account"]: D(row["amount"]) for row in report["equity"]["rows"]}
		self.assertEqual(equity[self.settings.owner_account], D("5000") + D("500"))
		early = reports.balance_sheet(self.company, "2026-09-19", compare_previous_year=1)
		self.assertTrue(early["balanced"])
		self.assertEqual(early["compare_as_of"], "2025-09-19")
		self.assertEqual(early["previous_result_to_date"], "0.00")
		compared = reports.balance_sheet(self.company, "2026-12-31", compare_as_of="2026-09-19")
		self.assertEqual(compared["previous_result_to_date"], early["result_to_date"])
		bank = next(row for row in compared["assets"]["rows"] if row["account"] == self.settings.bank_ledger_account)
		self.assertEqual((D(bank["amount"]), D(bank["previous"])), (D("9000"), D("5000")))

	def test_balance_sheet_balances_after_closing_voucher_rows(self):
		self.populate()
		retained = self.settings.owner_account
		income, _expense = self.settings.income_account, self.settings.expense_account
		# Et avslutningsbilag flytter resultatet til egenkapital. Balansen skal gå opp og resultatregnskapet ignorere det.
		frappe.get_doc(
			dict(
				doctype="GL Entry",
				company=self.company,
				posting_date="2026-12-31",
				account=income,
				debit=12000,
				debit_in_account_currency=12000,
				voucher_type="Period Closing Voucher",
				voucher_no="PCV-TEST",
				fiscal_year=frappe.db.get_value("Fiscal Year", {}, "name"),
			)
		).db_insert()
		frappe.get_doc(
			dict(
				doctype="GL Entry",
				company=self.company,
				posting_date="2026-12-31",
				account=retained,
				credit=12000,
				credit_in_account_currency=12000,
				voucher_type="Period Closing Voucher",
				voucher_no="PCV-TEST",
				fiscal_year=frappe.db.get_value("Fiscal Year", {}, "name"),
			)
		).db_insert()
		balance = reports.balance_sheet(self.company, "2026-12-31")
		self.assertTrue(balance["balanced"])
		self.assertEqual(reports.income_statement(self.company, *self.YEAR)["income"]["total"], "12000.00")
		self.assertTrue(reports.trial_balance(self.company, *self.YEAR)["balanced"])

	def test_general_ledger_has_running_balance_and_drill_down(self):
		self.populate()
		bank = self.settings.bank_ledger_account
		report = reports.general_ledger(self.company, bank, *self.YEAR)
		self.assertEqual((report["opening"], report["number"]), ("0.00", "A100"))
		self.assertEqual(report["closing"], "9000.00")
		self.assertEqual(D(report["total_debit"]) - D(report["total_credit"]), D(report["closing"]))
		running = D(0)
		for row in report["rows"]:
			running += D(row["debit"]) - D(row["credit"])
			self.assertEqual(D(row["balance"]), running)
			self.assertEqual((row["doctype"], row["name"]), (row["voucher_type"], row["voucher_no"]))
			self.assertTrue(frappe.db.exists(row["doctype"], row["name"]))
		self.assertEqual({row["doctype"] for row in report["rows"]}, {"Payment Entry", "Journal Entry"})
		later = reports.general_ledger(self.company, bank, "2026-09-19", "2026-12-31")
		self.assertEqual(later["opening"], "5000.00")
		self.assertEqual(later["closing"], "9000.00")
		self.assertEqual(len(later["rows"]), 1)
		clipped = reports.general_ledger(self.company, bank, *self.YEAR, limit=1)
		self.assertTrue(clipped["truncated"] and len(clipped["rows"]) == 1)
		self.assertFalse(report["truncated"])
		receivable = reports.general_ledger(self.company, self.settings.receivable_account, *self.YEAR)
		self.assertEqual(D(receivable["closing"]), gl_balance(self.settings.receivable_account))
		self.assertEqual(receivable["rows"][0]["party"], self.customer.name)

	def test_journal_lists_balanced_vouchers_with_paging(self):
		self.populate()
		report = reports.journal(self.company, *self.YEAR)
		distinct = frappe.db.sql(
			"select count(distinct voucher_no) from `tabGL Entry` where company=%s and is_cancelled=0", self.company
		)[0][0]
		self.assertEqual((report["total"], len(report["rows"])), (distinct, distinct))
		for voucher in report["rows"]:
			self.assertEqual(voucher["debit"], voucher["credit"])
			self.assertEqual(sum(D(line["debit"]) for line in voucher["lines"]), D(voucher["debit"]))
			self.assertTrue(all(line["number"] and line["name"] for line in voucher["lines"]))
		dates = [voucher["posting_date"] for voucher in report["rows"]]
		self.assertEqual(dates, sorted(dates))
		page = reports.journal(self.company, *self.YEAR, start=1, limit=2)
		self.assertEqual([v["name"] for v in page["rows"]], [v["name"] for v in report["rows"][1:3]])
		self.assertEqual(reports.journal(self.company, "2026-10-01", "2026-10-31")["total"], 1)

	def test_receivables_reconcile_with_ledger_and_age_correctly(self):
		self.populate()
		report = reports.receivables(self.company, "2026-11-30")
		party = report["parties"][0]
		self.assertEqual(len(report["parties"]), 1)
		by_voucher = {row["voucher_no"]: row for row in party["rows"]}
		self.assertEqual(by_voucher[self.invoice.name]["outstanding"], "8500.00")
		self.assertEqual(by_voucher[self.invoice.name]["total"], "12500.00")
		self.assertEqual(by_voucher[self.invoice.name]["days_overdue"], 60)
		self.assertEqual(by_voucher[self.invoice.name]["bucket"], "days_31_60")
		self.assertEqual(by_voucher[self.second.name]["bucket"], "days_31_60")
		self.assertEqual(D(party["outstanding"]), D(report["total"]))
		self.assertEqual(report["total"], "11000.00")
		self.assertEqual(sum(D(v) for v in report["buckets"].values()), D(report["total"]))
		self.assertEqual(sum(D(a["balance"]) for a in report["accounts"]), gl_balance(self.settings.receivable_account, **{"posting_date <= %s": "2026-11-30"}))
		before = reports.receivables(self.company, "2026-09-19")
		self.assertEqual(before["total"], "12500.00")
		self.assertEqual(before["buckets"]["not_due"], "12500.00")
		after = reports.receivables(self.company, "2026-09-20")
		self.assertEqual(after["total"], "8500.00")
		# Fullt betalt og kreditert faktura forsvinner fra åpne poster.
		self.pay_sale(self.invoice, "8500", "2026-11-02", "Delbetaling 2")
		credit = create_credit_note("Sales Invoice", self.second.name, "2026-11-03")
		frappe.get_doc("Sales Invoice", credit["name"]).submit()
		self.assertEqual(reports.receivables(self.company)["total"], "0.00")
		self.assertEqual(reports.receivables(self.company)["parties"], [])
		self.assertEqual(gl_balance(self.settings.receivable_account), 0)

	def test_payables_reconcile_with_ledger(self):
		self.populate()
		report = reports.payables(self.company)
		self.assertEqual(report["total"], "1250.00")
		row = report["parties"][0]["rows"][0]
		self.assertEqual((row["voucher_no"], row["bill_no"], row["outstanding"]), (self.buy.name, "LEV-1", "1250.00"))
		self.assertEqual(-gl_balance(self.settings.payable_account), D(report["total"]))
		self.assertEqual(sum(D(a["balance"]) for a in report["accounts"]), D(report["total"]))

	def test_foreign_currency_receivable_is_reconciled_per_account(self):
		if not frappe.db.exists("Currency", "EUR"):
			self.skipTest("ERPNext mangler EUR.")
		self.populate()
		customer = frappe.get_doc(
			dict(doctype="Customer", customer_name="Svensk kunde " + self.company[-6:], customer_type="Company", customer_group="Commercial", territory="Norway")
		).insert()
		address = frappe.get_doc(
			dict(
				doctype="Address",
				address_title=customer.name,
				address_type="Billing",
				address_line1="Kundvägen 1",
				city="Stockholm",
				pincode="11122",
				country="Sweden",
				links=[dict(link_doctype="Customer", link_name=customer.name)],
			)
		).insert()
		sale = frappe.get_doc(
			"Sales Invoice",
			create_sale(
				dict(
					company=self.company,
					customer=customer.name,
					customer_address=address.name,
					posting_date="2026-09-17",
					delivery_date="2026-09-17",
					due_date="2026-10-01",
					description="Fjernleverbar tjeneste",
					unit_price="100.00",
					currency="EUR",
					conversion_rate="11.000000",
					exchange_rate_source="Avtalt kurs på faktura",
					exchange_rate_date="2026-09-17",
					tax_treatment="Export services",
				)
			)["name"],
		)
		sale.submit()
		report = reports.receivables(self.company, "2026-12-31")
		row = next(r for party in report["parties"] for r in party["rows"] if r["voucher_no"] == sale.name)
		self.assertEqual((row["outstanding"], row["outstanding_in_currency"], row["currency"]), ("1100.00", "100.00", "EUR"))
		accounts = {a["account"]: a for a in report["accounts"]}
		self.assertGreaterEqual(len(accounts), 2)
		for name, account in accounts.items():
			self.assertEqual(D(account["balance"]), gl_balance(name))
		self.assertEqual(D(report["total"]), sum(D(a["balance"]) for a in accounts.values()))

	def test_cancelled_documents_disappear_from_all_reports(self):
		self.populate()
		extra = self.sale(unit_price="777", posting_date="2026-11-01", due_date="2026-11-15")
		extra.submit()
		self.assertEqual(reports.income_statement(self.company, *self.YEAR)["income"]["total"], "12777.00")
		extra.cancel()
		self.assertEqual(reports.income_statement(self.company, *self.YEAR)["income"]["total"], "12000.00")
		self.assertTrue(reports.trial_balance(self.company, *self.YEAR)["balanced"])
		self.assertTrue(reports.balance_sheet(self.company, "2026-12-31")["balanced"])
		# Med uforanderlig hovedbok blir originalen stående og kanselleringen føres som motpost.
		voucher = next(v for v in reports.journal(self.company, *self.YEAR)["rows"] if v["name"] == extra.name)
		self.assertEqual(voucher["debit"], voucher["credit"])
		self.assertEqual(
			sum(D(line["debit"]) - D(line["credit"]) for line in voucher["lines"] if line["account"] == self.settings.income_account),
			0,
		)
		self.assertEqual(reports.receivables(self.company)["total"], "11000.00")

	def test_empty_company_gives_empty_but_valid_reports(self):
		self.assertEqual(reports.income_statement(self.company, *self.YEAR)["result"], "0.00")
		self.assertTrue(reports.balance_sheet(self.company, "2026-12-31")["balanced"])
		self.assertTrue(reports.trial_balance(self.company, *self.YEAR)["balanced"])
		self.assertEqual(reports.journal(self.company, *self.YEAR)["rows"], [])
		self.assertEqual(reports.receivables(self.company)["parties"], [])
		self.assertEqual(reports.payables(self.company)["total"], "0.00")

	def test_account_from_another_company_is_rejected(self):
		with self.assertRaises(frappe.ValidationError):
			reports.general_ledger(self.company, "finnes-ikke", *self.YEAR)
		other = frappe.get_all("Account", filters={"company": ["!=", self.company], "is_group": 0}, pluck="name", limit=1)
		if other:
			with self.assertRaises(frappe.ValidationError):
				reports.general_ledger(self.company, other[0], *self.YEAR)
