"""E-post med PDF, purring, sendt-logg og kontantsalg."""

import unittest
from unittest.mock import MagicMock, patch

import frappe

from enk_norge import documents, mailing, quotes
from enk_norge.tests.test_workflows import WorkflowsTest

SENDER = "firma@example.invalid"


class MailingTest(unittest.TestCase):
	tearDown = WorkflowsTest.tearDown
	sale = WorkflowsTest.sale

	def setUp(self):
		WorkflowsTest.setUp(self)
		frappe.db.set_value("Customer", self.customer.name, "email_id", "kunde@example.invalid")
		self.sent = []
		self.deliver = patch.object(mailing, "_deliver", side_effect=lambda *args: self.sent.append(args)).start()
		self.account = patch.object(mailing, "_outgoing_account", return_value=SENDER).start()
		self.addCleanup(patch.stopall)

	def posted(self, **overrides):
		invoice = self.sale(**overrides)
		invoice.submit()
		return invoice

	def test_defaults_prefill_recipient_subject_and_message(self):
		invoice = self.posted()
		result = mailing.mail_defaults("Sales Invoice", invoice.name)
		self.assertEqual(result["recipients"], ["kunde@example.invalid"])
		self.assertEqual(result["kind"], "invoice")
		self.assertIn(invoice.name, result["subject"])
		self.assertIn("NOK 10\u00a0000,00", result["message"])
		self.assertIn("01.10.2026", result["message"])
		self.assertEqual((result["can_send"], result["sender"], result["error"]), (True, SENDER, None))
		self.assertEqual(result["filename"], f"{invoice.name}.pdf")

	def test_send_invoice_attaches_pdf_and_logs_time(self):
		invoice = self.posted()
		self.assertIsNone(documents.get_document("Sales Invoice", invoice.name)["sent_at"])
		result = mailing.send_invoice(invoice.name, "kunde@example.invalid, ekstra@example.invalid")
		self.assertEqual(result["recipients"], ["kunde@example.invalid", "ekstra@example.invalid"])
		_recipients, subject, _message, attachments, doctype, name, sender, _reply_to = self.sent[0]
		self.assertEqual((doctype, name), ("Sales Invoice", invoice.name))
		self.assertEqual(attachments[0]["fname"], f"{invoice.name}.pdf")
		self.assertTrue(attachments[0]["fcontent"].startswith(b"%PDF"))
		self.assertIn(invoice.name, subject)
		self.assertIn(SENDER, sender)
		summary = documents.get_document("Sales Invoice", invoice.name)
		self.assertEqual(summary["sent_at"], result["sent_at"])
		self.assertEqual(summary["mail_log"][0]["kind"], "invoice")
		rows = documents.list_documents(self.company, "sales")
		self.assertEqual(rows[0].sent_at, result["sent_at"])
		self.assertIsNone(rows[0].reminded_at)

	def test_custom_subject_and_message_are_used(self):
		invoice = self.posted()
		mailing.send_invoice(invoice.name, ["kunde@example.invalid"], "Mitt emne", "Hei <b>du</b>")
		_, subject, message, *_ = self.sent[0]
		self.assertEqual(subject, "Mitt emne")
		self.assertIn("&lt;b&gt;du&lt;/b&gt;", message)

	def test_no_outgoing_account_gives_clear_norwegian_error(self):
		invoice = self.posted()
		self.account.return_value = None
		self.assertFalse(mailing.mail_ready()["can_send"])
		self.assertFalse(mailing.mail_defaults("Sales Invoice", invoice.name)["can_send"])
		with self.assertRaises(frappe.ValidationError) as caught:
			mailing.send_invoice(invoice.name, "kunde@example.invalid")
		self.assertIn("utgående e-postkonto", str(caught.exception))
		self.assertEqual(self.sent, [])
		self.assertEqual(documents.get_document("Sales Invoice", invoice.name)["mail_log"], [])

	def test_failed_delivery_is_not_logged_as_sent(self):
		invoice = self.posted()
		self.deliver.side_effect = frappe.ValidationError("E-posten kunne ikke sendes.")
		with self.assertRaises(frappe.ValidationError):
			mailing.send_invoice(invoice.name, "kunde@example.invalid")
		self.assertIsNone(documents.get_document("Sales Invoice", invoice.name)["sent_at"])

	def test_recipient_and_draft_validation(self):
		invoice = self.posted()
		for bad in ("", "ikke-en-adresse", ",".join(f"a{i}@example.invalid" for i in range(6))):
			with self.assertRaises(frappe.ValidationError):
				mailing.send_invoice(invoice.name, bad)
		draft = self.sale()
		with self.assertRaises(frappe.ValidationError):
			mailing.send_invoice(draft.name, "kunde@example.invalid")
		self.assertEqual(self.sent, [])

	def test_reminder_only_for_overdue_unpaid_invoice(self):
		not_due = self.posted(due_date="2099-01-01")
		with self.assertRaises(frappe.ValidationError):
			mailing.send_reminder(not_due.name, "kunde@example.invalid")
		overdue = self.posted(due_date="2026-10-01")
		defaults = mailing.mail_defaults("Sales Invoice", overdue.name, "reminder")
		self.assertIn("Purring", defaults["subject"])
		self.assertIn("NOK 10\u00a0000,00", defaults["message"])
		self.assertNotIn("gebyr", defaults["message"].lower())
		first = mailing.send_reminder(overdue.name, "kunde@example.invalid")
		mailing.send_reminder(overdue.name, "kunde@example.invalid")
		summary = documents.get_document("Sales Invoice", overdue.name)
		self.assertIsNotNone(first["sent_at"])
		self.assertIsNotNone(summary["reminded_at"])
		self.assertEqual([row["kind"] for row in summary["mail_log"]], ["reminder", "reminder"])
		self.assertIsNone(summary["sent_at"])
		row = next(r for r in documents.list_documents(self.company, "sales") if r.name == overdue.name)
		self.assertIsNotNone(row.reminded_at)
		self.assertIsNone(row.sent_at)
		from enk_norge.banking import create_payment

		payment = create_payment("Sales Invoice", overdue.name, "10000", "2026-11-02", "Innbetaling test")
		frappe.get_doc("Payment Entry", payment["name"]).submit()
		with self.assertRaises(frappe.ValidationError):
			mailing.send_reminder(overdue.name, "kunde@example.invalid")

	def test_credit_note_can_be_mailed_but_not_reminded(self):
		from enk_norge.api import create_credit_note

		invoice = self.posted()
		credit = create_credit_note("Sales Invoice", invoice.name, "2026-09-18")
		frappe.get_doc("Sales Invoice", credit["name"]).submit()
		mailing.send_invoice(credit["name"], "kunde@example.invalid")
		self.assertIn("Kreditnota", self.sent[0][1])
		with self.assertRaises(frappe.ValidationError):
			mailing.send_reminder(credit["name"], "kunde@example.invalid")

	def test_send_quote_marks_it_sent(self):
		name = quotes.create_quote(
			dict(
				company=self.company,
				customer=self.customer.name,
				customer_address=self.address.name,
				transaction_date="2026-11-01",
				valid_till="2026-12-24",
				items=[dict(description="Workshop", quantity="1", unit_price="1000")],
			)
		)["name"]
		defaults = mailing.mail_defaults("Quotation", name)
		self.assertEqual(defaults["kind"], "quote")
		self.assertIn("24.12.2026", defaults["message"])
		result = mailing.send_quote(name, "kunde@example.invalid")
		attachments = self.sent[0][3]
		self.assertTrue(attachments[0]["fcontent"].startswith(b"%PDF"))
		quote = quotes.get_quote(name)
		self.assertEqual((quote["status"], quote["sent_at"]), ("sent", result["sent_at"]))
		self.assertEqual(quotes.list_quotes(self.company)[0]["sent_at"], result["sent_at"])
		# Ny utsendelse endrer ikke en status som allerede er akseptert.
		quotes.set_quote_status(name, "accepted")
		mailing.send_quote(name, "kunde@example.invalid")
		self.assertEqual(quotes.get_quote(name)["status"], "accepted")
		with self.assertRaises(frappe.ValidationError):
			mailing.mail_defaults("Quotation", name, "invoice")

	def test_delivery_error_marks_queue_entry_failed_so_it_is_not_resent(self):
		patch.stopall()
		queue = MagicMock()
		queue.name = "EMAIL-QUEUE-1"
		queue.send.side_effect = RuntimeError("SMTP nede")
		with (
			patch.object(frappe, "sendmail", return_value=queue),
			patch.object(frappe, "are_emails_muted", return_value=False),
			patch.object(frappe, "log_error"),
			patch.object(frappe.db, "set_value") as set_value,
			patch.object(frappe.db, "commit") as commit,
		):
			with self.assertRaises(frappe.ValidationError) as caught:
				mailing._deliver(["a@example.invalid"], "Emne", "<p>x</p>", [], "Sales Invoice", "X", "F <f@example.invalid>", None)
		self.assertIn("kunne ikke sendes", str(caught.exception))
		set_value.assert_called_once_with("Email Queue", "EMAIL-QUEUE-1", "status", "Error")
		commit.assert_called_once()

	def test_successful_delivery_requires_sent_status(self):
		patch.stopall()
		queue = MagicMock()
		queue.name = "EMAIL-QUEUE-2"
		with (
			patch.object(frappe, "sendmail", return_value=queue) as sendmail,
			patch.object(frappe, "are_emails_muted", return_value=False),
			patch.object(frappe.db, "get_value", return_value="Sent"),
		):
			mailing._deliver(["a@example.invalid"], "Emne", "<p>x</p>", [], "Sales Invoice", "X", "F <f@example.invalid>", "r@example.invalid")
		queue.send.assert_called_once()
		self.assertFalse(sendmail.call_args.kwargs["add_unsubscribe_link"])
		self.assertEqual(sendmail.call_args.kwargs["reply_to"], "r@example.invalid")
		with patch.object(frappe, "are_emails_muted", return_value=True), self.assertRaises(frappe.ValidationError):
			mailing._deliver(["a@example.invalid"], "Emne", "<p>x</p>", [], "Sales Invoice", "X", "F <f@example.invalid>", None)

	def test_outgoing_account_lookup_uses_default_outgoing_account(self):
		patch.stopall()
		path = "frappe.email.doctype.email_account.email_account.EmailAccount.find_default_outgoing"
		with patch(path, return_value=None):
			self.assertIsNone(mailing._outgoing_account())
		with patch(path, return_value=frappe._dict(email_id=SENDER, name="Konto")):
			self.assertEqual(mailing._outgoing_account(), SENDER)
