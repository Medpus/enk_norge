"""Timeliste, redigering av timer og timebaserte fakturakladder."""

import unittest

import frappe

from enk_norge import documents, hours
from enk_norge.api import create_credit_note
from enk_norge.printing import ENK_PRINT_FORMAT
from enk_norge.tests.test_simple_flows import SimpleFlowsTest


class HoursTest(unittest.TestCase):
	setUp = SimpleFlowsTest.setUp
	customer = SimpleFlowsTest.customer

	def log(self, customer, day, count, rate="1000", description="Analyse"):
		return hours.log_hours(
			dict(
				company=self.company,
				customer=customer["customer"],
				rate=rate,
				date=day,
				hours=count,
				description=description,
			)
		)

	def invoice(self, timesheet, **overrides):
		return hours.invoice_hours(
			dict(
				company=self.company,
				timesheet=timesheet,
				posting_date="2026-09-30",
				due_date="2099-10-14",
				delivery_description="Konsulenttimer",
			)
			| overrides
		)

	def states(self, **kwargs):
		return [(row["description"], row["state"], row["invoice"]) for row in self.listed(**kwargs)]

	def listed(self, **kwargs):
		return hours.list_hours(self.company, **kwargs)["rows"]

	def test_credit_note_makes_hours_unbilled_again(self):
		customer = self.customer()
		summary = self.log(customer, "2026-09-01", "2")
		self.assertEqual(self.listed()[0]["state"], "unbilled")
		draft = self.invoice(summary["timesheet"])
		self.assertEqual(self.states(), [("Analyse", "draft", draft["name"])])
		documents.submit_document("Sales Invoice", draft["name"])
		row = self.listed()[0]
		self.assertEqual((row["state"], row["invoice"], row["invoice_status"]), ("billed", draft["name"], "unpaid"))
		credit = create_credit_note("Sales Invoice", draft["name"], "2026-10-01")
		documents.submit_document("Sales Invoice", credit["name"])
		row = self.listed()[0]
		self.assertEqual((row["state"], row["invoice"]), ("unbilled", None))

	def test_credited_hours_can_be_invoiced_again(self):
		customer = self.customer()
		summary = self.log(customer, "2026-09-01", "2")
		first = self.invoice(summary["timesheet"])
		documents.submit_document("Sales Invoice", first["name"])
		credit = create_credit_note("Sales Invoice", first["name"], "2026-10-01")
		documents.submit_document("Sales Invoice", credit["name"])
		self.assertEqual([row["locked"] for row in self.listed()], [True])
		second = self.invoice(summary["timesheet"])
		self.assertNotEqual(second["name"], first["name"])
		self.assertFalse(second["reused"])
		self.assertEqual(self.states(), [("Analyse", "draft", second["name"])])
		# Samme kall en gang til gjenbruker kladden i stedet for å lage en tredje.
		self.assertEqual(self.invoice(summary["timesheet"])["name"], second["name"])
		documents.submit_document("Sales Invoice", second["name"])
		self.assertEqual(self.states(), [("Analyse", "billed", second["name"])])

	def test_unbilled_hours_can_be_edited_before_and_after_the_draft_is_deleted(self):
		customer = self.customer()
		first = self.log(customer, "2026-09-01", "2", description="Første")
		self.log(customer, "2026-09-01", "1", description="Andre")
		rows = {row["description"]: row for row in self.listed()}
		self.assertEqual(rows["Andre"]["state"], "unbilled")
		# Flytt «Første» til en annen dag og endre pris og timer.
		result = hours.update_hours(
			dict(timesheet=first["timesheet"], row=rows["Første"]["row"], date="2026-09-03", hours="4", rate="1100", description="Første, rettet")
		)
		self.assertEqual(result["state"], "unbilled")
		edited = {row["description"]: row for row in self.listed()}
		self.assertEqual((edited["Første, rettet"]["date"], edited["Første, rettet"]["hours"], edited["Første, rettet"]["amount"]), ("2026-09-03", 4, "4400.0"))
		self.assertEqual(edited["Andre"]["date"], "2026-09-01")
		with self.assertRaises(frappe.ValidationError):
			hours.update_hours(dict(timesheet=first["timesheet"], row=result["row"], date="2026-09-03", hours="0", rate="1100", description="x"))
		# Fakturer, slett kladden: timene ligger i en innsendt timesheet, men kan fortsatt endres.
		draft = self.invoice(first["timesheet"])
		documents.delete_draft("Sales Invoice", draft["name"])
		rows = {row["description"]: row for row in self.listed()}
		self.assertEqual({row["state"] for row in rows.values()}, {"unbilled"})
		self.assertEqual(frappe.db.get_value("Timesheet", first["timesheet"], "docstatus"), 1)
		result = hours.update_hours(
			dict(timesheet=first["timesheet"], row=rows["Andre"]["row"], date="2026-09-01", hours="1.5", rate="900", description="Andre, rettet")
		)
		self.assertEqual(frappe.db.get_value("Timesheet", first["timesheet"], "docstatus"), 2)
		self.assertEqual(frappe.db.get_value("Timesheet", result["timesheet"], "docstatus"), 0)
		final = {row["description"]: row for row in self.listed()}
		self.assertEqual(set(final), {"Første, rettet", "Andre, rettet"})
		self.assertEqual({row["state"] for row in final.values()}, {"unbilled"})
		self.assertEqual(final["Andre, rettet"]["amount"], "1350.0")
		self.assertEqual({row["timesheet"] for row in final.values()}, {result["timesheet"]})
		# Fjerning fra en innsendt timesheet virker likt.
		draft = self.invoice(result["timesheet"])
		documents.delete_draft("Sales Invoice", draft["name"])
		rows = {row["description"]: row for row in self.listed()}
		self.assertIsNotNone(hours.remove_hours(rows["Andre, rettet"]["timesheet"], rows["Andre, rettet"]["row"]))
		self.assertEqual([row["description"] for row in self.listed()], ["Første, rettet"])

	def hours_draft(self, customer):
		self.log(customer, "2026-09-01", "2", rate="1000", description="Analyse")
		self.log(customer, "2026-09-01", "3", rate="1000", description="Utvikling")
		self.log(customer, "2026-09-02", "1", rate="1000", description="Møte")
		timesheet = self.listed()[0]["timesheet"]
		return self.invoice(timesheet)

	def test_hours_draft_keeps_its_number_and_posts_correctly(self):
		customer = self.customer()
		draft = self.hours_draft(customer)
		rows = {row["description"]: row for row in self.listed()}
		self.assertEqual({row["state"] for row in rows.values()}, {"draft"})
		before = documents.get_document("Sales Invoice", draft["name"])
		self.assertEqual(before["grand_total"], "6000.0")
		self.assertEqual(len(before["hours_edit"]["logs"]), 3)
		self.assertNotIn("edit", before)
		old_timesheet = before["hours_edit"]["timesheet"]
		# Endre prisen på én time på kladden.
		result = hours.update_hours(
			dict(timesheet=old_timesheet, row=rows["Utvikling"]["row"], date="2026-09-01", hours="3", rate="1200", description="Utvikling")
		)
		self.assertEqual((result["state"], result["invoice"]), ("draft", draft["name"]))
		self.assertNotEqual(result["timesheet"], old_timesheet)
		self.assertEqual(frappe.db.get_value("Timesheet", old_timesheet, "docstatus"), 2)
		after = documents.get_document("Sales Invoice", draft["name"])
		self.assertEqual(after["name"], draft["name"])
		self.assertEqual(after["grand_total"], "6600.0")
		self.assertEqual(sorted(row["description"] for row in after["hours_edit"]["logs"]), ["Analyse", "Møte", "Utvikling"])
		self.assertIn(result["row"], [row["row"] for row in after["hours_edit"]["logs"]])
		self.assertEqual(frappe.db.count("Sales Invoice", {"company": self.company}), 1)
		# Bokfør: hovedboken stemmer og timene er fakturert mot samme faktura.
		documents.submit_document("Sales Invoice", draft["name"])
		invoice = frappe.get_doc("Sales Invoice", draft["name"])
		gl = frappe.get_all("GL Entry", filters={"voucher_no": draft["name"], "is_cancelled": 0}, fields=["account", "debit", "credit"])
		self.assertEqual(sum(row.debit for row in gl), sum(row.credit for row in gl))
		self.assertEqual(sum(row.debit for row in gl if row.account == invoice.debit_to), 6600)
		self.assertEqual({(row["state"], row["invoice"]) for row in self.listed()}, {("billed", draft["name"])})
		with self.assertRaises(frappe.ValidationError):
			hours.update_hours(dict(timesheet=result["timesheet"], row=result["row"], date="2026-09-01", hours="3", rate="1", description="x"))
		with self.assertRaises(frappe.ValidationError):
			hours.remove_hours(result["timesheet"], result["row"])
		self.assertNotIn("hours_edit", documents.get_document("Sales Invoice", draft["name"]))

	def test_update_hours_invoice_changes_header_and_lines(self):
		customer = self.customer()
		draft = self.hours_draft(customer)
		edit = documents.get_document("Sales Invoice", draft["name"])["hours_edit"]
		logs = [
			dict(log, rate="1500") if log["description"] == "Analyse" else log
			for log in edit["logs"]
			if log["description"] != "Møte"
		] + [dict(date="2026-09-05", hours="2", rate="800", description="Ny time")]
		result = hours.update_hours_invoice(
			draft["name"],
			dict(
				posting_date="2026-10-02",
				due_date="2099-11-01",
				delivery_description="Rettet levering",
				customer_reference="REF-1",
				logs=logs,
			),
		)
		self.assertEqual(result["name"], draft["name"])
		invoice = frappe.get_doc("Sales Invoice", draft["name"])
		self.assertEqual(str(invoice.posting_date), "2026-10-02")
		self.assertEqual(str(invoice.due_date), "2099-11-01")
		self.assertEqual(str(invoice.enk_delivery_date), "2026-09-05")
		self.assertEqual((invoice.enk_delivery_description, invoice.po_no), ("Rettet levering", "REF-1"))
		self.assertEqual(invoice.enk_external_id, f"timesheet:{result['timesheet']}")
		self.assertEqual(invoice.grand_total, 2 * 1500 + 3 * 1000 + 2 * 800)
		self.assertEqual({row.time_sheet for row in invoice.timesheets}, {result["timesheet"]})
		self.assertEqual(invoice.payment_schedule[0].due_date.isoformat(), "2099-11-01")
		after = documents.get_document("Sales Invoice", draft["name"])["hours_edit"]
		self.assertEqual((after["customer_reference"], after["delivery_description"]), ("REF-1", "Rettet levering"))
		self.assertEqual(self.states().count(("Ny time", "draft", draft["name"])), 1)
		self.assertNotIn("Møte", [row["description"] for row in self.listed()])
		# Flere priser gir fritekstlinjer uten vare. Kladden må likevel kunne endres igjen.
		again = [dict(log, rate="900") for log in after["logs"]]
		hours.update_hours_invoice(draft["name"], dict(logs=again))
		self.assertEqual(frappe.get_doc("Sales Invoice", draft["name"]).grand_total, 7 * 900)
		with self.assertRaises(frappe.ValidationError):
			hours.update_hours_invoice(draft["name"], dict(logs=[]))
		with self.assertRaises(frappe.ValidationError):
			hours.update_hours_invoice(draft["name"], dict(logs=[dict(date="2026-09-01", hours="1", rate="1", description="")]))
		with self.assertRaises(frappe.ValidationError):
			hours.update_hours_invoice(draft["name"], dict(logs=[dict(row="finnes-ikke", date="2026-09-01", hours="1", rate="1", description="x")]))
		documents.submit_document("Sales Invoice", draft["name"])
		self.assertEqual({row["state"] for row in self.listed()}, {"billed"})
		with self.assertRaises(frappe.ValidationError):
			hours.update_hours_invoice(draft["name"], dict(logs=logs))

	def test_remove_hours_from_draft_and_last_hour_is_rejected(self):
		customer = self.customer()
		draft = self.hours_draft(customer)
		rows = {row["description"]: row for row in self.listed()}
		result = hours.remove_hours(rows["Møte"]["timesheet"], rows["Møte"]["row"])
		self.assertEqual(result["invoice"], draft["name"])
		self.assertEqual(documents.get_document("Sales Invoice", draft["name"])["grand_total"], "5000.0")
		rows = {row["description"]: row for row in self.listed()}
		hours.remove_hours(rows["Analyse"]["timesheet"], rows["Analyse"]["row"])
		last = {row["description"]: row for row in self.listed()}["Utvikling"]
		with self.assertRaises(frappe.ValidationError):
			hours.remove_hours(last["timesheet"], last["row"])
		self.assertTrue(frappe.db.exists("Sales Invoice", draft["name"]))
		self.assertEqual(documents.get_document("Sales Invoice", draft["name"])["grand_total"], "3000.0")

	def test_billed_hours_are_rejected_and_filters_work(self):
		customer, other = self.customer(), self.customer()
		draft = self.hours_draft(customer)
		self.log(other, "2026-08-01", "1", rate="700", description="Annen kunde")
		documents.submit_document("Sales Invoice", draft["name"])
		billed = [row for row in self.listed(state="billed")]
		self.assertEqual(len(billed), 3)
		with self.assertRaises(frappe.ValidationError):
			hours.update_hours(dict(timesheet=billed[0]["timesheet"], row=billed[0]["row"], date="2026-09-01", hours="1", rate="1", description="x"))
		with self.assertRaises(frappe.ValidationError):
			hours.remove_hours(billed[0]["timesheet"], billed[0]["row"])
		self.assertEqual([row["description"] for row in self.listed(state="unbilled")], ["Annen kunde"])
		self.assertEqual(len(self.listed(customer=customer["customer"])), 3)
		self.assertEqual([row["date"] for row in self.listed(customer=customer["customer"], from_date="2026-09-02")], ["2026-09-02"])
		self.assertEqual(len(self.listed(to_date="2026-08-31")), 1)
		rates = hours.list_hours(self.company)["rates"]
		self.assertEqual(rates, {customer["customer"]: "1000.0", other["customer"]: "700.0"})
		with self.assertRaises(frappe.ValidationError):
			hours.list_hours(self.company, state="ukjent")

	def extras(self):
		return [
			dict(description="Reise til kunde", quantity="1", unit_price="450.00"),
			dict(description="Lisens\nårlig", quantity="2", unit_price="300.00"),
		]

	def html(self, name):
		return frappe.get_print("Sales Invoice", name, ENK_PRINT_FORMAT, as_pdf=False)

	def test_hours_invoice_with_extra_lines_survives_edits_and_posts(self):
		customer = self.customer()
		self.log(customer, "2026-09-01", "2", description="Analyse")
		self.log(customer, "2026-09-02", "3", description="Utvikling")
		timesheet = self.listed()[0]["timesheet"]
		draft = self.invoice(timesheet, extra_lines=self.extras())
		invoice = frappe.get_doc("Sales Invoice", draft["name"])
		self.assertEqual(invoice.grand_total, 5 * 1000 + 450 + 600)
		self.assertEqual([bool(row.enk_extra_line) for row in invoice.items], [False, True, True])
		self.assertEqual({row.income_account for row in invoice.items}, {invoice.items[0].income_account})
		edit = documents.get_document("Sales Invoice", draft["name"])["hours_edit"]
		self.assertEqual([row["description"] for row in edit["extra_lines"]], ["Reise til kunde", "Lisens\nårlig"])
		self.assertEqual(edit["extra_lines"][1]["quantity"], "2.0")
		# Timene endres uten extra_lines: ekstralinjene beholdes og nummeret er det samme.
		result = hours.update_hours_invoice(
			draft["name"], dict(logs=[dict(log, rate="1200") for log in edit["logs"]])
		)
		invoice = frappe.get_doc("Sales Invoice", draft["name"])
		self.assertEqual(result["name"], draft["name"])
		self.assertEqual(invoice.grand_total, 5 * 1200 + 450 + 600)
		self.assertEqual([bool(row.enk_extra_line) for row in invoice.items], [False, True, True])
		# Én enkelttime endres via timesiden: også da beholdes ekstralinjene.
		rows = {row["description"]: row for row in self.listed()}
		hours.update_hours(
			dict(timesheet=rows["Analyse"]["timesheet"], row=rows["Analyse"]["row"], date="2026-09-01", hours="2", rate="1000", description="Analyse")
		)
		self.assertEqual(frappe.get_doc("Sales Invoice", draft["name"]).grand_total, 2 * 1000 + 3 * 1200 + 1050)
		# Eksplisitt ny liste erstatter ekstralinjene, og en tom liste fjerner dem.
		edit = documents.get_document("Sales Invoice", draft["name"])["hours_edit"]
		hours.update_hours_invoice(
			draft["name"], dict(logs=edit["logs"], extra_lines=[dict(description="Kurs", quantity="1", unit_price="999")])
		)
		invoice = frappe.get_doc("Sales Invoice", draft["name"])
		self.assertEqual([row.description for row in invoice.items if row.enk_extra_line], ["Kurs"])
		edit = documents.get_document("Sales Invoice", draft["name"])["hours_edit"]
		hours.update_hours_invoice(draft["name"], dict(logs=edit["logs"], extra_lines=[dict(description="Kurs", quantity="1", unit_price="999"), *self.extras()]))
		edit = documents.get_document("Sales Invoice", draft["name"])["hours_edit"]
		with self.assertRaises(frappe.ValidationError):
			hours.update_hours_invoice(draft["name"], dict(logs=edit["logs"], extra_lines=[dict(description="", quantity="1", unit_price="5")]))
		invoice = frappe.get_doc("Sales Invoice", draft["name"])
		self.assertEqual(sum(1 for row in invoice.items if row.enk_extra_line), 3)
		# Bokfør: hovedboken stemmer, og MVA-/inntektsbehandlingen er lik for alle linjer.
		documents.submit_document("Sales Invoice", draft["name"])
		invoice = frappe.get_doc("Sales Invoice", draft["name"])
		gl = frappe.get_all("GL Entry", filters={"voucher_no": draft["name"], "is_cancelled": 0}, fields=["account", "debit", "credit"])
		self.assertEqual(sum(row.debit for row in gl), sum(row.credit for row in gl))
		self.assertEqual(sum(row.debit for row in gl if row.account == invoice.debit_to), invoice.grand_total)
		self.assertEqual(sum(row.credit for row in gl if row.account == invoice.items[0].income_account), invoice.net_total)
		self.assertEqual({row["state"] for row in self.listed()}, {"billed"})
		self.assertNotIn("hours_edit", documents.get_document("Sales Invoice", draft["name"]))

	def timesheet_invoice(self):
		customer = self.customer()
		self.log(customer, "2026-09-01", "2", rate="1000", description="Analyse")
		self.log(customer, "2026-09-02", "1.5", rate="1000", description="Utvikling")
		self.log(customer, "2026-09-03", "4", rate="800", description="Rådgivning")
		timesheet = self.listed()[0]["timesheet"]
		return self.invoice(timesheet, extra_lines=self.extras())

	def timelist_page(self, html):
		self.assertIn('<div class="enk-invoice tl-page">', html)
		return html.split('<div class="enk-invoice tl-page">')[1].split('id="footer-html"')[0]

	def test_invoice_html_has_timelist_page_that_matches_hour_lines(self):
		from enk_norge.printing import enk_invoice_timesheet

		draft = self.timesheet_invoice()
		for stage in ("draft", "posted"):
			if stage == "posted":
				documents.submit_document("Sales Invoice", draft["name"])
			html = self.html(draft["name"])
			self.assertIn("Reise til kunde", html.split('<div class="enk-invoice tl-page">')[0], stage)
			sheet = self.timelist_page(html)
			for text in (
				"Timeliste", f"Gjelder faktura {draft['name']}, 01.09.2026\u201303.09.2026", "Analyse", "Utvikling", "Rådgivning",
				"Dato", "Beskrivelse", "Timer", "Timepris", "Sum timer",
			):
				self.assertIn(text, sheet, stage)
			self.assertNotIn("Reise til kunde", sheet, stage)
			self.assertRegex(sheet, r"Sum timer</td>\s*<td class=\"num\">7[.,]5", stage)
			# Ingen beløp på timelistesiden.
			for text in ("Beløp", "MVA", "NOK", "kr ", "Betaling", "Kontonummer"):
				self.assertNotIn(text, sheet, stage)
			self.assertIn("Betalingsinformasjon", html, stage)
		invoice = frappe.get_doc("Sales Invoice", draft["name"])
		data = enk_invoice_timesheet(invoice)
		hour_lines = [row for row in invoice.items if not row.enk_extra_line]
		self.assertEqual(data.hours, sum(row.qty for row in hour_lines))
		self.assertEqual(data.amount, sum(row.amount for row in hour_lines))
		self.assertEqual([(row.rate, row.hours, row.amount) for row in data.rates], [(800, 4, 3200), (1000, 3.5, 3500)])
		self.assertEqual(len(data.rows), 3)
		self.assertEqual(data.rows[0].date.isoformat(), "2026-09-01")
		self.assertTrue(frappe.get_print("Sales Invoice", draft["name"], ENK_PRINT_FORMAT, as_pdf=True).startswith(b"%PDF"))

	def pdf_pages(self, invoice):
		from io import BytesIO

		from pypdf import PdfReader

		from enk_norge.printing import enk_document_pdf

		pdf = enk_document_pdf(invoice, ENK_PRINT_FORMAT)
		return [page.extract_text() for page in PdfReader(BytesIO(pdf)).pages]

	def test_invoice_pdf_has_timelist_pages_without_payment_footer(self):
		draft = self.timesheet_invoice()
		documents.submit_document("Sales Invoice", draft["name"])
		pages = self.pdf_pages(frappe.get_doc("Sales Invoice", draft["name"]))
		self.assertEqual(len(pages), 2)
		self.assertIn("Kontonummer", pages[0])
		self.assertNotIn("Timeliste", pages[0])
		self.assertIn("Timeliste", pages[1])
		self.assertNotIn("Kontonummer", pages[1])

	def test_long_invoice_pdf_has_no_blank_trailing_page(self):
		# Margen til bunnteksten traff også selve innholdet og ga en tom side når siste side var nesten full.
		# Flere lengder prøves, så minst én treffer det vinduet. En side er rundt 24 linjer.
		draft = self.timesheet_invoice()
		for extra in range(20, 45, 5):
			invoice = frappe.get_doc("Sales Invoice", draft["name"])
			line = invoice.items[0]
			for index in range(extra):
				invoice.append("items", line.as_dict() | dict(name=None, idx=None, description=f"Ekstra linje {index}"))
			for number, text in enumerate(self.pdf_pages(invoice), 1):
				text = text.lower()
				self.assertTrue(
					"beskrivelse" in text or "å betale" in text, f"{extra} ekstra linjer: side {number} har bare bunntekst"
				)

	def test_timelist_page_hides_rate_and_project_columns_with_single_rate(self):
		customer = self.customer()
		self.log(customer, "2026-09-01", "2")
		draft = self.invoice(self.listed()[0]["timesheet"])
		sheet = self.timelist_page(self.html(draft["name"]))
		self.assertNotIn("Timepris", sheet)
		self.assertNotIn("Prosjekt", sheet)

	def test_timelist_page_shows_project_name_not_id(self):
		from enk_norge.projects import create_project

		customer = self.customer()
		project = create_project(dict(company=self.company, project_name="Fiktiv portal", customer=customer["customer"]))
		project = project.get("name") if isinstance(project, dict) else project
		hours.log_hours(
			dict(
				company=self.company,
				customer=customer["customer"],
				rate="1000",
				date="2026-09-01",
				hours="2",
				description="Analyse",
				project=project,
			)
		)
		draft = self.invoice(self.listed()[0]["timesheet"])
		sheet = self.timelist_page(self.html(draft["name"]))
		self.assertIn("Fiktiv portal", sheet)
		self.assertNotIn(project, sheet)

	def test_posting_and_mail_have_no_separate_timesheet_file(self):
		from enk_norge import mailing

		draft = self.timesheet_invoice()
		documents.submit_document("Sales Invoice", draft["name"])
		self.assertFalse(frappe.db.exists("File", {"attached_to_name": draft["name"], "file_name": ["like", "Timeliste-%"]}))
		result = mailing.mail_defaults("Sales Invoice", draft["name"])
		self.assertEqual(result["filename"], f"{draft['name']}.pdf")
		self.assertNotIn("attachments", result)
		self.assertNotIn("timesheet_preview", documents.get_document("Sales Invoice", draft["name"]))

	def test_credit_note_and_invoice_without_hours_have_no_timelist_page(self):
		from enk_norge.api import create_sale
		from enk_norge.printing import enk_invoice_timesheet

		draft = self.timesheet_invoice()
		documents.submit_document("Sales Invoice", draft["name"])
		credit = create_credit_note("Sales Invoice", draft["name"], "2026-10-01")
		self.assertIsNone(enk_invoice_timesheet(frappe.get_doc("Sales Invoice", credit["name"])))
		html = self.html(credit["name"])
		self.assertNotIn('class="enk-invoice tl-page"', html)
		self.assertNotIn("tl-page\">", html)
		customer = self.customer()
		sale = create_sale(
			dict(
				company=self.company,
				customer=customer["customer"],
				customer_address=customer["customer_address"],
				description="Fast tjeneste",
				quantity="1",
				unit_price="1000",
				posting_date="2026-09-30",
				delivery_date="2026-09-30",
				due_date="2099-10-14",
			)
		)
		invoice = frappe.get_doc(sale["doctype"], sale["name"])
		self.assertIsNone(enk_invoice_timesheet(invoice))
		html = self.html(invoice.name)
		self.assertNotIn('class="enk-invoice tl-page"', html)
		self.assertNotIn("tl-page\">", html)

	def test_hours_invoice_with_two_rates_and_extra_lines_passes_ehf_rules(self):
		from enk_norge.einvoice import build_and_validate

		customer = self.customer(organization_number="123456785")
		self.log(customer, "2026-09-01", "2", description="Analyse")
		self.log(customer, "2026-09-02", "1.5", rate="1200", description="Utvikling")
		timesheet = self.listed()[0]["timesheet"]
		draft = self.invoice(timesheet, extra_lines=self.extras(), customer_reference="Kari Fiktiv")
		documents.submit_document("Sales Invoice", draft["name"])
		invoice = frappe.get_doc("Sales Invoice", draft["name"])
		self.assertEqual(len({row.rate for row in invoice.items if not row.enk_extra_line}), 2)
		_xml, result = build_and_validate(invoice)
		self.assertEqual(result["errors"], [], result)
