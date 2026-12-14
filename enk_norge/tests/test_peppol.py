"""Sending av EHF gjennom Recommand, med en falsk Recommand. Bare fiktive data.

Testene committer ikke: `frappe.db.commit` er byttet ut, så databasen rulles tilbake som ellers.
"""

import unittest
from unittest.mock import patch

import frappe

from enk_norge import peppol
from enk_norge.api import create_credit_note
from enk_norge.tests.test_workflows import WorkflowsTest

ADDRESS = "0192:123456785"
REAL_CONFIG = peppol._config


class FakeRecommand:
	"""Holder styr på sendinger per idempotensnøkkel, slik Recommand gjør."""

	def __init__(self):
		self.calls = []
		self.sent = {}
		self.reachable = True
		self.supported = list(peppol.DOCTYPE_IDS.values())
		self.next_send = None
		self.documents = {}
		self.playground = False
		self.companies = []

	def __call__(self, config, method, path, payload=None, headers=None):
		self.calls.append((method, path, payload, headers))
		if path == "/api/v1/verify":
			if not self.reachable:
				return 200, {"success": True, "isValid": False}
			return 200, {
				"success": True,
				"isValid": True,
				"companyName": "Fiktiv kunde AS",
				"supportedDocuments": [{"docTypeId": d, "name": "x"} for d in self.supported],
			}
		if path == "/api/v1/companies":
			return 200, {"success": True, "companies": self.companies}
		if path == "/api/v1/playgrounds/current":
			return 200, {"success": True, "playground": {"isPlayground": self.playground}}
		if path.endswith("/send"):
			key = headers["Idempotency-Key"]
			if key in self.sent:
				return self.sent[key]
			if self.next_send:
				result, self.next_send = self.next_send, None
				if isinstance(result, Exception):
					raise result
			else:
				doc_id = f"doc_{len(self.sent) + 1}"
				result = (200, {"success": True, "id": doc_id, "deliveryStatus": "pending", "deliveries": []})
				self.documents[doc_id] = dict(
					id=doc_id, deliveryStatus="pending", receiverId=payload["recipient"]
				)
			self.sent[key] = result
			return result
		if path.startswith("/api/v1/documents/"):
			doc = self.documents.get(path.rsplit("/", 1)[1])
			return (
				(200, {"success": True, "document": doc}) if doc else (404, {"success": False, "errors": {}})
			)
		if path.startswith("/api/v1/documents?"):
			return 200, {"success": True, "documents": list(self.documents.values()), "pagination": {}}
		raise AssertionError(f"Uventet kall {method} {path}")

	def sends(self):
		return [call for call in self.calls if call[1].endswith("/send")]


class PeppolTest(unittest.TestCase):
	tearDown = WorkflowsTest.tearDown
	sale = WorkflowsTest.sale

	def setUp(self):
		WorkflowsTest.setUp(self)
		frappe.db.set_value("Customer", self.customer.name, "tax_id", "123456785")
		self.fake = FakeRecommand()
		patch.object(peppol, "_request", side_effect=self.fake).start()
		patch.object(
			peppol, "_config", return_value=frappe._dict(key="k", secret="s", company_id="c_1")
		).start()
		patch.object(frappe.db, "commit", lambda: None).start()
		self.addCleanup(patch.stopall)

	def posted(self, **overrides):
		invoice = self.sale(customer_reference="Kari Fiktiv", **overrides)
		invoice.submit()
		return invoice

	def status(self, invoice):
		return frappe.db.get_value("Sales Invoice", invoice.name, "enk_ehf_status")

	def test_keys_can_be_saved_from_desk_after_posting_and_company_id_is_found(self):
		import json

		self.posted()
		# Desk sender hele dokumentet som JSON, med datoer som tekst.
		data = json.loads(frappe.as_json(frappe.get_doc("ENK Settings", self.settings.name).as_dict()))
		data.update(ehf_api_key="fiktiv-nokkel", ehf_api_secret="fiktiv-hemmelighet", ehf_company_id=None)
		frappe.client.save(data)
		self.fake.companies = [
			dict(id="c_annen", enterpriseNumberScheme="0192", enterpriseNumber="123456785"),
			dict(id="c_mitt", enterpriseNumberScheme="0192", enterpriseNumber="974761076"),
		]
		self.addCleanup(frappe.cache().delete_keys, "enk_ehf_company_miss")
		config = REAL_CONFIG(self.company)
		self.assertEqual((config.key, config.secret, config.company_id), ("fiktiv-nokkel", "fiktiv-hemmelighet", "c_mitt"))
		self.assertEqual(frappe.db.get_value("ENK Settings", self.settings.name, "ehf_company_id"), "c_mitt")

	def test_unknown_company_is_not_configured_and_miss_is_remembered(self):
		settings = frappe.get_doc("ENK Settings", self.settings.name)
		settings.ehf_api_key = "fiktiv-nokkel-2"
		settings.ehf_api_secret = "fiktiv-hemmelighet"
		settings.save()
		self.addCleanup(frappe.cache().delete_keys, "enk_ehf_company_miss")
		self.assertIsNone(REAL_CONFIG(self.company))
		self.assertIsNone(REAL_CONFIG(self.company))
		self.assertEqual(len([c for c in self.fake.calls if c[1] == "/api/v1/companies"]), 1)

	def test_send_stores_xml_and_marks_pending(self):
		invoice = self.posted()
		result = peppol.send_ehf(invoice.name)
		self.assertEqual(result["status"], "Pending")
		self.assertEqual(result["recipient"], ADDRESS)
		_method, path, payload, headers = self.fake.sends()[0]
		self.assertEqual(path, "/api/v1/c_1/send")
		self.assertEqual(payload["documentType"], "xml")
		self.assertEqual(payload["doctypeId"], peppol.DOCTYPE_IDS["invoice"])
		self.assertNotIn("email", payload)
		self.assertIn(f"<cbc:ID>{invoice.name}</cbc:ID>", payload["document"])
		self.assertIn("EmbeddedDocumentBinaryObject", payload["document"])
		stored = frappe.get_doc("File", frappe.db.get_value("Sales Invoice", invoice.name, "enk_ehf_file"))
		self.assertTrue(stored.is_private)
		content = stored.get_content()
		self.assertEqual(content.decode() if isinstance(content, bytes) else content, payload["document"])
		self.assertTrue(headers["Idempotency-Key"].startswith("enk-"))

	def test_second_send_is_refused(self):
		invoice = self.posted()
		peppol.send_ehf(invoice.name)
		with self.assertRaises(frappe.ValidationError):
			peppol.send_ehf(invoice.name)
		self.assertEqual(len(self.fake.sends()), 1)

	def test_paid_invoice_is_not_sent(self):
		from enk_norge.documents import mark_paid

		invoice = self.posted()
		mark_paid("Sales Invoice", invoice.name, str(invoice.posting_date))
		with self.assertRaisesRegex(frappe.ValidationError, "betalt"):
			peppol.send_ehf(invoice.name)
		self.assertEqual(self.fake.sends(), [])

	def test_reference_can_be_added_after_posting_but_not_after_sending(self):
		invoice = self.sale()
		invoice.submit()
		self.assertTrue(peppol.ehf_readiness(invoice.name)["missing_reference"])
		peppol.set_customer_reference(invoice.name, "  Kari Fiktiv ")
		self.assertEqual(frappe.db.get_value("Sales Invoice", invoice.name, "po_no"), "Kari Fiktiv")
		self.assertFalse(peppol.ehf_readiness(invoice.name)["missing_reference"])
		peppol.send_ehf(invoice.name)
		with self.assertRaises(frappe.ValidationError):
			peppol.set_customer_reference(invoice.name, "Ola Fiktiv")

	def test_reference_suggestion_uses_contact_person_but_not_company_name(self):
		from enk_norge.parties import last_reference

		link = [dict(link_doctype="Customer", link_name=self.customer.name)]
		frappe.get_doc(dict(doctype="Contact", first_name=self.customer.customer_name, links=link)).insert()
		self.assertIsNone(last_reference(self.customer.name))
		frappe.get_doc(dict(doctype="Contact", first_name="Kari", last_name="Fiktiv", links=link)).insert()
		self.assertEqual(last_reference(self.customer.name), "Kari Fiktiv")
		self.posted()
		self.assertEqual(last_reference(self.customer.name), "Kari Fiktiv")

	def test_draft_is_refused(self):
		draft = self.sale(customer_reference="Kari Fiktiv")
		with self.assertRaises(frappe.ValidationError):
			peppol.send_ehf(draft.name)
		self.assertEqual(self.fake.sends(), [])

	def test_customer_not_on_peppol_is_refused_without_sending(self):
		invoice = self.posted()
		self.fake.reachable = False
		with self.assertRaises(frappe.ValidationError) as caught:
			peppol.send_ehf(invoice.name)
		self.assertIn("kan ikke motta EHF", str(caught.exception))
		self.assertEqual(self.fake.sends(), [])
		self.assertFalse(self.status(invoice))

	def test_invalid_ehf_is_not_sent(self):
		invoice = self.sale()
		invoice.submit()
		with self.assertRaises(frappe.ValidationError) as caught:
			peppol.send_ehf(invoice.name)
		self.assertIn("kundens referanse", str(caught.exception))
		self.assertEqual(self.fake.sends(), [])

	def test_timeout_is_unknown_and_retry_reuses_key_and_bytes(self):
		invoice = self.posted()
		self.fake.next_send = peppol.Unreachable("tidsavbrudd")
		self.assertEqual(peppol.send_ehf(invoice.name)["status"], "Unknown")
		with self.assertRaises(frappe.ValidationError):
			peppol.send_ehf(invoice.name)
		result = peppol.retry_ehf(invoice.name)
		self.assertEqual(result["status"], "Pending")
		first, second = self.fake.sends()
		self.assertEqual(first[3]["Idempotency-Key"], second[3]["Idempotency-Key"])
		self.assertEqual(first[2]["document"], second[2]["document"])

	def test_unknown_resolves_from_recommand_without_resending(self):
		invoice = self.posted()
		self.fake.next_send = (422, {"success": False, "errors": {}, "outcomeUnknown": True})
		self.assertEqual(peppol.send_ehf(invoice.name)["status"], "Unknown")
		self.fake.documents["doc_x"] = dict(
			id="doc_x", deliveryStatus="delivered", receiverId=ADDRESS, parsed={"invoiceNumber": invoice.name}
		)
		self.assertEqual(peppol.retry_ehf(invoice.name)["status"], "Delivered")
		self.assertEqual(len(self.fake.sends()), 1)

	def test_definite_failure_allows_new_attempt_with_new_key(self):
		invoice = self.posted()
		self.fake.next_send = (
			422,
			{
				"success": False,
				"errors": {},
				"outcomeUnknown": False,
				"deliveryFailure": {"category": "transport", "channel": "peppol"},
			},
		)
		result = peppol.send_ehf(invoice.name)
		self.assertEqual(result["status"], "Failed")
		self.assertEqual(result["error"], "Dokumentet kunne ikke overføres.")
		self.assertEqual(peppol.send_ehf(invoice.name)["status"], "Pending")
		first, second = self.fake.sends()
		self.assertNotEqual(first[3]["Idempotency-Key"], second[3]["Idempotency-Key"])

	def test_recommand_validation_error_is_shown(self):
		invoice = self.posted()
		self.fake.next_send = (400, {"success": False, "errors": {"document": ["BR-SBDH-1 feil avsender"]}})
		result = peppol.send_ehf(invoice.name)
		self.assertEqual(result["status"], "Failed")
		self.assertIn("BR-SBDH-1", result["error"])

	def test_poll_marks_delivered(self):
		invoice = self.posted()
		peppol.send_ehf(invoice.name)
		self.fake.documents["doc_1"]["deliveryStatus"] = "delivered"
		peppol.poll_pending()
		self.assertEqual(self.status(invoice), "Delivered")

	def test_poll_marks_failed_with_reason(self):
		invoice = self.posted()
		peppol.send_ehf(invoice.name)
		self.fake.documents["doc_1"].update(
			deliveryStatus="failed",
			deliveries=[
				{"status": "failed", "failure": {"category": "recipient_rejected", "message": "Avvist"}}
			],
		)
		peppol.poll_pending()
		self.assertEqual(self.status(invoice), "Failed")
		self.assertIn("avviste", frappe.db.get_value("Sales Invoice", invoice.name, "enk_ehf_error"))

	def test_credit_note_is_sent_as_credit_note(self):
		invoice = self.posted()
		credit = create_credit_note("Sales Invoice", invoice.name, "2026-09-21")
		frappe.get_doc("Sales Invoice", credit["name"]).submit()
		self.assertEqual(peppol.send_ehf(credit["name"])["status"], "Pending")
		payload = self.fake.sends()[0][2]
		self.assertEqual(payload["doctypeId"], peppol.DOCTYPE_IDS["credit_note"])
		self.assertIn("<CreditNote", payload["document"])

	def test_readiness_reports_errors_on_draft(self):
		draft = self.sale()
		result = peppol.ehf_readiness(draft.name)
		self.assertTrue(result["reachable"])
		self.assertTrue(any("kundens referanse" in e for e in result["errors"]))
		ready = peppol.ehf_readiness(self.sale(customer_reference="Kari Fiktiv").name)
		self.assertEqual(ready["errors"], [])

	def test_give_up_only_for_unknown(self):
		invoice = self.posted()
		peppol.send_ehf(invoice.name)
		with self.assertRaises(frappe.ValidationError):
			peppol.give_up_ehf(invoice.name)

	def test_sent_ehf_shows_as_sent_and_failures_need_attention(self):
		from enk_norge import documents

		invoice = self.posted()
		peppol.send_ehf(invoice.name)
		shown = documents.get_document("Sales Invoice", invoice.name)
		self.assertEqual(shown["ehf"]["status"], "Pending")
		self.assertTrue(shown["sent_at"])
		listed = {row.name: row for row in documents.list_documents(self.company, "sales")}
		self.assertTrue(listed[invoice.name].sent_at)
		self.assertEqual(documents.document_counts(self.company)["sales"]["ehf_problems"], [])
		peppol._set(invoice.name, status="Failed", error="Feilet")
		self.assertEqual(documents.document_counts(self.company)["sales"]["ehf_problems"], [invoice.name])
		self.assertFalse(documents.get_document("Sales Invoice", invoice.name)["sent_at"])

	def test_retry_does_not_adopt_failed_document_from_earlier_attempt(self):
		invoice = self.posted()
		self.fake.next_send = (
			422,
			{
				"success": False,
				"errors": {},
				"outcomeUnknown": False,
				"deliveryFailure": {"category": "transport"},
			},
		)
		self.assertEqual(peppol.send_ehf(invoice.name)["status"], "Failed")
		self.fake.documents["old"] = dict(
			id="old", deliveryStatus="failed", receiverId=ADDRESS, parsed={"invoiceNumber": invoice.name}
		)
		self.fake.next_send = peppol.Unreachable("tidsavbrudd")
		self.assertEqual(peppol.send_ehf(invoice.name)["status"], "Unknown")
		self.assertEqual(peppol.retry_ehf(invoice.name)["status"], "Pending")
		second, third = self.fake.sends()[1:]
		self.assertEqual(second[3]["Idempotency-Key"], third[3]["Idempotency-Key"])

	def test_readiness_reports_playground(self):
		self.fake.playground = True
		self.assertTrue(peppol.ehf_readiness(self.sale(customer_reference="Kari Fiktiv").name)["playground"])

	def test_owner_can_check_send_and_see_status(self):
		from uuid import uuid4

		from enk_norge import documents
		from enk_norge.setup import OWNER_ROLES

		invoice = self.posted()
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
		self.assertEqual(peppol.ehf_readiness(invoice.name)["errors"], [])
		self.assertEqual(peppol.send_ehf(invoice.name)["status"], "Pending")
		self.assertEqual(documents.get_document("Sales Invoice", invoice.name)["ehf"]["status"], "Pending")
		self.assertEqual(documents.document_counts(self.company)["sales"]["ehf_problems"], [])
		self.assertEqual(peppol.refresh_ehf(invoice.name)["status"], "Pending")

	def test_give_up_allows_new_attempt_with_new_key(self):
		invoice = self.posted()
		self.fake.next_send = (409, {"success": False, "errors": {}})
		result = peppol.send_ehf(invoice.name)
		self.assertEqual((result["status"], result["error"]), ("Unknown", "Recommand svarte 409."))
		self.assertEqual(peppol.give_up_ehf(invoice.name)["status"], "Failed")
		self.assertEqual(peppol.send_ehf(invoice.name)["status"], "Pending")
		first, second = self.fake.sends()
		self.assertNotEqual(first[3]["Idempotency-Key"], second[3]["Idempotency-Key"])
