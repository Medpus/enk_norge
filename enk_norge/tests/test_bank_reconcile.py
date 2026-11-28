"""Bankavstemming: forslag, bekreftelse, andre valg, angre og saldokontroll med fiktive bilag."""

import unittest

import frappe

from enk_norge import bank_reconcile as br
from enk_norge.banking import BankingError, _parse_bank_csv, create_payment, import_bank_csv
from enk_norge.tests.test_workflows import WorkflowsTest

HEADER = "transaction_id,date,amount,currency,description,balance\n"


@unittest.skipUnless(frappe.db.exists("DocType", "ENK Bank Import"), "Krever migrert ENK Bank Import")
class BankReconcileTest(unittest.TestCase):
	setUp = WorkflowsTest.setUp
	sale = WorkflowsTest.sale
	purchase = WorkflowsTest.purchase
	attach = WorkflowsTest.attach

	def lines(self, *rows):
		"""Importer fiktive banklinjer: (id, dato, beløp, tekst, saldo) og gi tilbake Bank Transaction-navn."""
		content = HEADER + "".join(
			f"{tid},{day},{amount},NOK,{text},{balance}\n" for tid, day, amount, text, balance in rows
		)
		file = frappe.get_doc(dict(doctype="File", file_name="bank.csv", is_private=1, content=content)).insert()
		result = import_bank_csv(self.company, file.file_url)
		return [frappe.db.get_value("Bank Transaction", {"transaction_id": row[0], "company": self.company}, "name") for row in rows], result

	def line(self, tid, day, amount, text="", balance=""):
		return self.lines((tid, day, amount, text, balance))[0][0]

	def open_suggestions(self, name):
		rows = br.list_lines(self.company, "open")["rows"]
		return next(row for row in rows if row["name"] == name)["suggestions"]

	def posted_sale(self, **overrides):
		invoice = self.sale(**overrides)
		invoice.submit()
		return invoice

	def bank_gl(self):
		rows = frappe.get_all(
			"GL Entry",
			filters={"company": self.company, "account": self.settings.bank_ledger_account, "is_cancelled": 0},
			fields=["debit", "credit"],
		)
		return round(sum(row.debit - row.credit for row in rows), 2)

	# Forslag

	def test_reference_in_text_is_strongest_signal(self):
		first = self.posted_sale()
		second = self.posted_sale()
		sequence = int(first.name.split("-")[-1])
		name = self.line("R-1", "2026-09-25", "10000.00", f"Innbetaling faktura {sequence}")
		top = self.open_suggestions(name)[0]
		self.assertEqual(top["name"], first.name)
		self.assertEqual(top["confidence"], "high")
		self.assertTrue(any("nevner faktura" in reason for reason in top["reasons"]))
		self.assertNotEqual(top["name"], second.name)

	def test_same_amount_without_signal_is_low_confidence_and_flagged(self):
		self.posted_sale()
		self.posted_sale()
		name = self.line("A-1", "2026-09-25", "10000.00", "Vipps")
		suggestions = self.open_suggestions(name)
		self.assertEqual(len(suggestions), 2)
		self.assertTrue(all(item["confidence"] == "low" for item in suggestions))
		self.assertTrue(any("samme beløp" in reason for item in suggestions for reason in item["reasons"]))

	def test_number_boundaries_and_dates(self):
		invoice = self.posted_sale()
		sequence = int(invoice.name.split("-")[-1])
		# 120 er ikke 12. Beløpet er også feil, så ingen forslag.
		name = self.line("B-1", "2026-09-25", "500.00", f"faktura {sequence}0")
		self.assertEqual(self.open_suggestions(name), [])
		# Linjer datert før fakturaen foreslås ikke.
		early = self.line("B-2", "2026-09-01", "10000.00", "Innbetaling")
		self.assertEqual(self.open_suggestions(early), [])
		# En innbetaling større enn utestående foreslås ikke.
		over = self.line("B-3", "2026-09-25", "10001.00", f"faktura {sequence}")
		self.assertEqual(self.open_suggestions(over), [])

	def test_purchase_suggestion_for_withdrawal(self):
		purchase = self.purchase(gross_amount="1250")
		self.attach(purchase)
		purchase.submit()
		name = self.line("P-1", "2026-09-20", "-1250.00", "Programvare TEST-1")
		top = self.open_suggestions(name)[0]
		self.assertEqual((top["doctype"], top["name"]), ("Purchase Invoice", purchase.name))
		self.assertEqual(top["confidence"], "high")

	def test_already_posted_payment_is_suggested_instead_of_new_payment(self):
		from enk_norge.documents import mark_paid

		invoice = self.posted_sale()
		mark_paid("Sales Invoice", invoice.name, "2026-09-25")
		name = self.line("E-1", "2026-09-25", "10000.00", "Innbetaling")
		top = self.open_suggestions(name)[0]
		self.assertEqual(top["kind"], "payment")
		self.assertFalse(any(item["kind"] == "invoice" for item in self.open_suggestions(name)))
		br.link_existing(self.company, name, top["doctype"], top["name"])
		self.assertEqual(frappe.db.get_value("Bank Transaction", name, "status"), "Reconciled")
		self.assertEqual(self.open_suggestions_names(), [])
		with self.assertRaisesRegex(frappe.ValidationError, "allerede avstemt"):
			br.link_existing(self.company, name, top["doctype"], top["name"])

	def open_suggestions_names(self):
		return [row["name"] for row in br.list_lines(self.company, "open")["rows"]]

	# Bekreft treff

	def test_confirm_match_posts_payment_and_reconciles(self):
		invoice = self.posted_sale()
		name = self.line("C-1", "2026-09-25", "10000.00", "Innbetaling")
		before = self.bank_gl()
		result = br.confirm_match(self.company, name, "Sales Invoice", invoice.name)
		payment = frappe.get_doc("Payment Entry", result["voucher"]["name"])
		bank = frappe.get_doc("Bank Transaction", name)
		invoice.reload()
		self.assertEqual(payment.docstatus, 1)
		self.assertEqual(str(payment.posting_date), "2026-09-25")
		self.assertEqual(invoice.outstanding_amount, 0)
		self.assertEqual(bank.status, "Reconciled")
		self.assertEqual(bank.unallocated_amount, 0)
		self.assertEqual(bank.payment_entries[0].payment_entry, payment.name)
		self.assertEqual(self.bank_gl() - before, 10000)
		with self.assertRaisesRegex(frappe.ValidationError, "allerede avstemt"):
			br.confirm_match(self.company, name, "Sales Invoice", invoice.name)
		self.assertEqual(len(frappe.get_all("Payment Entry", filters={"company": self.company})), 1)

	def test_fee_and_partial_payment_follow_mark_paid(self):
		invoice = self.posted_sale()
		name = self.line("F-1", "2026-09-25", "9975.00", "Stripe utbetaling")
		br.confirm_match(self.company, name, "Sales Invoice", invoice.name, fee="25")
		invoice.reload()
		self.assertEqual(invoice.outstanding_amount, 0)
		self.assertEqual(self.bank_gl(), 9975)
		fees = frappe.get_all("GL Entry", filters={"company": self.company, "account": self.settings.fees_account, "is_cancelled": 0}, fields=["debit"])
		self.assertEqual(sum(row.debit for row in fees), 25)
		other = self.posted_sale()
		part = self.line("F-2", "2026-09-26", "4000.00", "Delbetaling")
		br.confirm_match(self.company, part, "Sales Invoice", other.name)
		other.reload()
		self.assertEqual(other.outstanding_amount, 6000)
		self.assertEqual(frappe.db.get_value("Bank Transaction", part, "status"), "Reconciled")

	def test_purchase_payment_with_fee(self):
		purchase = self.purchase(gross_amount="1250")
		self.attach(purchase)
		purchase.submit()
		name = self.line("PF-1", "2026-09-20", "-1260.00", "Leverandør")
		br.confirm_match(self.company, name, "Purchase Invoice", purchase.name, fee="10")
		purchase.reload()
		self.assertEqual(purchase.outstanding_amount, 0)
		self.assertEqual(self.bank_gl(), -1260)

	def test_confirm_rejects_wrong_direction_amount_and_other_company_line(self):
		invoice = self.posted_sale()
		out = self.line("W-1", "2026-09-25", "-10000.00", "Feil retning")
		with self.assertRaisesRegex(frappe.ValidationError, "Innbetalinger hører til"):
			br.confirm_match(self.company, out, "Sales Invoice", invoice.name)
		big = self.line("W-2", "2026-09-25", "20000.00", "For mye")
		with self.assertRaisesRegex(frappe.ValidationError, "større enn utestående"):
			br.confirm_match(self.company, big, "Sales Invoice", invoice.name)
		early = self.line("W-3", "2026-09-01", "10000.00", "For tidlig")
		with self.assertRaisesRegex(frappe.ValidationError, "datert før"):
			br.confirm_match(self.company, early, "Sales Invoice", invoice.name)
		with self.assertRaises(frappe.ValidationError):
			br.confirm_match("Finnes ikke", out, "Sales Invoice", invoice.name)

	def test_retry_after_confirm_does_not_double_post(self):
		invoice = self.posted_sale()
		name = self.line("D-1", "2026-09-25", "10000.00", "Innbetaling")
		br.confirm_match(self.company, name, "Sales Invoice", invoice.name)
		with self.assertRaises(frappe.ValidationError):
			br.confirm_match(self.company, name, "Sales Invoice", invoice.name)
		self.assertEqual(self.bank_gl(), 10000)

	# Andre valg

	def test_owner_transfer_fee_and_ignore(self):
		deposit = self.line("O-1", "2026-09-18", "500.00", "Overføring fra privat")
		out = self.line("O-2", "2026-09-19", "-300.00", "Til privat")
		fee = self.line("O-3", "2026-09-20", "-85.50", "Bankgebyr")
		noise = self.line("O-4", "2026-09-21", "-10.00", "Feilført")
		with self.assertRaisesRegex(frappe.ValidationError, "Innskudd passer"):
			br.reconcile_owner_transfer(self.company, out, "Deposit")
		br.reconcile_owner_transfer(self.company, deposit, "Deposit")
		br.reconcile_owner_transfer(self.company, out, "Withdrawal")
		inbound_open = self.line("O-5", "2026-09-22", "20.00", "Renter")
		with self.assertRaisesRegex(frappe.ValidationError, "utbetaling"):
			br.reconcile_fee(self.company, inbound_open)
		br.reconcile_fee(self.company, fee)
		self.assertEqual(self.bank_gl(), 500 - 300 - 85.5)
		expense = frappe.get_all("GL Entry", filters={"company": self.company, "account": self.settings.fees_account, "is_cancelled": 0}, fields=["debit", "cost_center"])
		self.assertEqual(sum(row.debit for row in expense), 85.5)
		self.assertTrue(all(row.cost_center for row in expense))
		with self.assertRaisesRegex(frappe.ValidationError, "hvorfor"):
			br.ignore_line(self.company, noise, "  ")
		br.ignore_line(self.company, noise, "Feilført, ikke foretaket")
		self.assertEqual(self.open_suggestions_names(), [inbound_open])
		done = br.list_lines(self.company, "done")
		self.assertEqual(done["total"], 4)
		self.assertEqual({row["state"] for row in done["rows"]}, {"reconciled", "ignored"})
		with self.assertRaisesRegex(frappe.ValidationError, "ignorert"):
			br.reconcile_fee(self.company, noise)
		br.undo_reconciliation(self.company, noise)
		self.assertEqual(sorted(self.open_suggestions_names()), sorted([noise, inbound_open]))

	def test_undo_cancels_created_payment_and_line_can_be_confirmed_again(self):
		invoice = self.posted_sale()
		name = self.line("U-1", "2026-09-25", "10000.00", "Innbetaling")
		first = br.confirm_match(self.company, name, "Sales Invoice", invoice.name)
		row = br.list_lines(self.company, "done")["rows"][0]
		self.assertEqual(row["undo"], "cancel")
		result = br.undo_reconciliation(self.company, name)
		self.assertEqual(result["cancelled"], [first["voucher"]["name"]])
		invoice.reload()
		self.assertEqual(invoice.outstanding_amount, 10000)
		self.assertEqual(frappe.db.get_value("Bank Transaction", name, "status"), "Unreconciled")
		self.assertEqual(self.bank_gl(), 0)
		# Kansellert betaling står igjen i hovedboken med motpost, men skal ikke vises som postering.
		self.assertNotIn(first["voucher"]["name"], [r["name"] for r in br.list_bank_postings(self.company)["rows"]])
		again = br.confirm_match(self.company, name, "Sales Invoice", invoice.name)
		self.assertNotEqual(again["voucher"]["name"], first["voucher"]["name"])
		self.assertEqual(self.bank_gl(), 10000)
		with self.assertRaisesRegex(frappe.ValidationError, "ikke avstemt"):
			br.undo_reconciliation(self.company, self.line("U-2", "2026-09-26", "1.00", "Ikke avstemt"))

	def test_undo_link_only_removes_the_link(self):
		from enk_norge.documents import mark_paid

		invoice = self.posted_sale()
		mark_paid("Sales Invoice", invoice.name, "2026-09-25")
		name = self.line("L-1", "2026-09-25", "10000.00", "Innbetaling")
		candidate = br.link_candidates(self.company, name)[0]
		self.assertTrue(candidate["same_amount"])
		br.link_existing(self.company, name, candidate["doctype"], candidate["name"])
		self.assertEqual(br.list_lines(self.company, "done")["rows"][0]["undo"], "unlink")
		br.undo_reconciliation(self.company, name)
		invoice.reload()
		self.assertEqual(invoice.outstanding_amount, 0)
		self.assertEqual(frappe.db.get_value("Payment Entry", candidate["name"], "docstatus"), 1)
		self.assertEqual(frappe.db.get_value("Bank Transaction", name, "status"), "Unreconciled")

	def test_link_rejects_wrong_direction_and_foreign_voucher(self):
		invoice = self.posted_sale()
		payment = frappe.get_doc("Payment Entry", create_payment("Sales Invoice", invoice.name, "10000", "2026-09-25", "X-1")["name"])
		payment.submit()
		out = self.line("K-1", "2026-09-25", "-10000.00", "Utbetaling")
		with self.assertRaisesRegex(frappe.ValidationError, "motsatt vei"):
			br.link_existing(self.company, out, "Payment Entry", payment.name)
		with self.assertRaises(frappe.ValidationError):
			br.link_existing(self.company, out, "Sales Invoice", invoice.name)

	# Saldokontroll

	def test_balance_check_uses_file_balance_on_last_date(self):
		invoice = self.posted_sale()
		lines, _ = self.lines(
			("S-1", "2026-09-24", "500.00", "Innskudd", "500.00"),
			("S-2", "2026-09-25", "10000.00", "Innbetaling", "10500.00"),
			("S-3", "2026-09-25", "-100.00", "Gebyr", "10400.00"),
		)
		status = br.bank_status(self.company)
		self.assertEqual(status["open"], 3)
		self.assertEqual(status["check"]["date"], "2026-09-25")
		self.assertEqual(status["check"]["bank"], "10400.00")
		self.assertEqual(status["check"]["ledger"], "0.00")
		br.confirm_match(self.company, lines[1], "Sales Invoice", invoice.name)
		br.reconcile_owner_transfer(self.company, lines[0], "Deposit")
		br.reconcile_fee(self.company, lines[2])
		status = br.bank_status(self.company)
		self.assertEqual(status["open"], 0)
		self.assertEqual(status["check"]["ledger"], "10400.00")
		self.assertEqual(status["check"]["difference"], "0.00")

	def test_balance_is_optional_and_validated(self):
		self.line("N-1", "2026-09-25", "10.00", "Uten saldo")
		self.assertIsNone(br.bank_status(self.company)["check"])
		with self.assertRaisesRegex(BankingError, "ugyldig saldo"):
			_parse_bank_csv(
				"transaction_id,date,amount,currency,description,balance\nx,2026-09-25,1.00,NOK,t,abc\n",
				frappe.utils.getdate("2026-01-01"),
			)
		# Saldoen er ikke med i kontrollsummen, så gamle filer uten kolonnen leses likt.
		old = _parse_bank_csv("transaction_id,date,amount,currency,description\nx,2026-09-25,1.00,NOK,t\n", frappe.utils.getdate("2026-01-01"))
		new = _parse_bank_csv(HEADER + "x,2026-09-25,1.00,NOK,t,5.00\n", frappe.utils.getdate("2026-01-01"))
		self.assertEqual(old[0]["row_hash"], new[0]["row_hash"])

	def test_endpoints_are_whitelisted_and_writes_are_post(self):
		for name in ("confirm_match", "link_existing", "reconcile_owner_transfer", "reconcile_fee", "ignore_line", "undo_reconciliation"):
			self.assertIn(getattr(br, name), frappe.whitelisted)
			self.assertEqual(frappe.allowed_http_methods_for_whitelisted_func[getattr(br, name)], ["POST"])
		for name in ("list_lines", "link_candidates", "bank_status"):
			self.assertIn(getattr(br, name), frappe.whitelisted)

	def test_bank_postings_only_list_vouchers_on_the_bank_account(self):
		from enk_norge.documents import mark_paid

		invoice = self.posted_sale()
		mark_paid("Sales Invoice", invoice.name, "2026-09-25")
		deposit = self.line("Q-1", "2026-09-26", "300.00", "Innskudd")
		br.reconcile_owner_transfer(self.company, deposit, "Deposit")
		result = br.list_bank_postings(self.company)
		self.assertEqual(result["total"], 2)
		self.assertEqual({(row["direction"], row["amount"], row["reconciled"]) for row in result["rows"]}, {("in", "10000.00", False), ("in", "300.00", True)})
		self.assertTrue(all(not row["text"].startswith("ENK ") for row in result["rows"]))
