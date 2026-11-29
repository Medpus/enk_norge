"""E-post med PDF: faktura, purring og tilbud.

Mailen sendes med Frappes e-postkø og den utgående e-postkontoen på siten. Sendt-tidspunktet
logges som en Communication på bilaget, og bare når sendingen faktisk gikk gjennom. Uten
utgående konto får brukeren en klar melding og kan i stedet laste ned PDF-en.
"""

from email.utils import formataddr

import frappe
from frappe.utils import escape_html, flt, formatdate, get_datetime, getdate, today, validate_email_address

from enk_norge.printing import (
	ENK_PRINT_FORMAT,
	ENK_QUOTE_FORMAT,
	enk_document_pdf,
	enk_invoice_timesheet,
	timesheet_attachment,
	timesheet_filename,
)
from enk_norge.setup import get_settings

NO_ACCOUNT_MESSAGE = (
	"Det er ikke satt opp noen utgående e-postkonto, så e-post kan ikke sendes herfra. "
	"Legg inn en e-postkonto med «Standard utgående» i ERPNext, eller last ned PDF-en og send den selv."
)
KINDS = {
	"invoice": ("Sales Invoice", ENK_PRINT_FORMAT),
	"reminder": ("Sales Invoice", ENK_PRINT_FORMAT),
	"quote": ("Quotation", ENK_QUOTE_FORMAT),
}
MAX_RECIPIENTS = 5


def _outgoing_account():
	"""E-postadressen til standard utgående konto, eller None."""
	from frappe.email.doctype.email_account.email_account import EmailAccount

	account = EmailAccount.find_default_outgoing()
	return (account.email_id or account.name) if account else None


def _deliver(recipients, subject, message, attachments, doctype, name, sender, reply_to):
	"""Send nå og kast en norsk feil hvis det mislykkes. Kjøres bare etter at kontoen er funnet."""
	if frappe.are_emails_muted():
		frappe.throw("Utgående e-post er slått av på denne siten.")
	queue = frappe.sendmail(
		recipients=recipients,
		sender=sender,
		subject=subject,
		message=message,
		attachments=attachments,
		reference_doctype=doctype,
		reference_name=name,
		reply_to=reply_to,
		add_unsubscribe_link=0,
		delayed=True,
	)
	if not queue:
		frappe.throw("E-posten ble ikke lagt i køen.")
	try:
		queue.send()
		sent = frappe.db.get_value("Email Queue", queue.name, "status") == "Sent"
	except Exception:
		frappe.log_error(title="ENK: e-post feilet")
		sent = False
	if not sent:
		# Ellers sender e-postkøen den på nytt senere, uten at brukeren vet det.
		frappe.db.set_value("Email Queue", queue.name, "status", "Error")
		frappe.db.commit()
		frappe.throw("E-posten kunne ikke sendes. Sjekk e-postkontoen, eller last ned PDF-en og send den selv.")


def _money(amount, currency="NOK"):
	text = f"{flt(amount, 2):,.2f}".replace(",", "\u00a0").replace(".", ",")
	return f"{currency} {text}"


def _recipients(value):
	if isinstance(value, str):
		value = [part for part in value.replace(";", ",").split(",")]
	addresses = [part.strip() for part in (value or []) if part and part.strip()]
	if not addresses:
		frappe.throw("Oppgi mottakerens e-postadresse.")
	if len(addresses) > MAX_RECIPIENTS:
		frappe.throw(f"Send til høyst {MAX_RECIPIENTS} mottakere om gangen.")
	for address in addresses:
		if not validate_email_address(address):
			frappe.throw(f"«{address}» er ikke en gyldig e-postadresse.")
	return addresses


def _as_html(text):
	return "<p>" + escape_html(text.strip()).replace("\n\n", "</p><p>").replace("\n", "<br>") + "</p>"


def _customer_email(customer, address=None):
	email = frappe.db.get_value("Customer", customer, "email_id")
	if not email and address:
		email = frappe.db.get_value("Address", address, "email_id")
	return [email] if email else []


def _load(kind, name):
	if kind not in KINDS:
		frappe.throw("Ukjent type e-post.")
	doctype, print_format = KINDS[kind]
	doc = frappe.get_doc(doctype, name)
	doc.check_permission("read")
	get_settings(doc.company)
	return doc, print_format


def _defaults(kind, doc):
	company = doc.company
	if kind == "quote":
		return dict(
			recipients=_customer_email(doc.party_name, doc.customer_address),
			subject=f"Tilbud {doc.name} fra {company}",
			message=(
				f"Hei,\n\nVedlagt følger tilbud {doc.name} på {_money(doc.grand_total, doc.currency)}."
				+ (f" Tilbudet er gyldig til {formatdate(doc.valid_till, 'dd.MM.yyyy')}." if doc.valid_till else "")
				+ f"\n\nGi beskjed hvis du har spørsmål eller vil akseptere tilbudet.\n\nMed vennlig hilsen\n{company}"
			),
		)
	recipients = _customer_email(doc.customer, doc.customer_address)
	if kind == "reminder":
		return dict(
			recipients=recipients,
			subject=f"Purring på faktura {doc.name}",
			message=(
				f"Hei,\n\nVi kan ikke se at faktura {doc.name} med forfall {formatdate(doc.due_date, 'dd.MM.yyyy')} er betalt. "
				f"Utestående beløp er {_money(doc.outstanding_amount, doc.currency)}. Fakturaen er vedlagt.\n\n"
				f"Har du allerede betalt, kan du se bort fra denne purringen.\n\nMed vennlig hilsen\n{company}"
			),
		)
	title = "kreditnota" if doc.is_return else "faktura"
	pay = (
		""
		if doc.is_return
		else f" på {_money(doc.grand_total, doc.currency)} med forfall {formatdate(doc.due_date, 'dd.MM.yyyy')}"
	)
	hint = "" if doc.is_return else "Skriv fakturanummeret i meldingsfeltet når du betaler.\n\n"
	return dict(
		recipients=recipients,
		subject=f"{title.capitalize()} {doc.name} fra {company}",
		message=f"Hei,\n\nVedlagt følger {title} {doc.name}{pay}.\n\n{hint}Med vennlig hilsen\n{company}",
	)


def _check_sendable(kind, doc):
	if kind == "quote":
		if doc.quotation_to != "Customer":
			frappe.throw("Tilbudet hører ikke til ENK-regnskapet.")
		return
	if doc.docstatus != 1:
		frappe.throw("Bokfør fakturaen før den sendes.")
	if kind == "reminder":
		if doc.is_return or flt(doc.outstanding_amount) <= 0.005:
			frappe.throw("Purring kan bare sendes på en ubetalt faktura.")
		if not doc.due_date or getdate(doc.due_date) >= getdate(today()):
			frappe.throw("Fakturaen er ikke forfalt ennå.")


@frappe.whitelist()
def mail_ready():
	"""`{can_send, sender, error}`. Brukes til å vise en advarsel før brukeren skriver e-posten."""
	sender = _outgoing_account()
	return dict(can_send=bool(sender), sender=sender, error=None if sender else NO_ACCOUNT_MESSAGE)


@frappe.whitelist()
def mail_defaults(doctype, name, kind=None):
	"""Forhåndsutfylt e-post. `kind`: invoice, reminder (Sales Invoice) eller quote (Quotation).

	Returnerer `{kind, recipients: [str], subject, message, filename, can_send, sender, error}`.
	"""
	kind = kind or ("quote" if doctype == "Quotation" else "invoice")
	if kind not in KINDS or KINDS[kind][0] != doctype:
		frappe.throw("Typen e-post passer ikke til dokumentet.")
	doc, _ = _load(kind, name)
	filename = f"{doc.name}.pdf".replace(" ", "-").replace("/", "-")
	extra = {}
	if kind == "invoice" and enk_invoice_timesheet(doc):
		sheet = timesheet_filename(doc)
		extra["attachments"] = [filename, sheet]
		filename = f"{filename} og {sheet}"
	return dict(_defaults(kind, doc), kind=kind, filename=filename, **extra, **mail_ready())


def _log(doc, kind, recipients, subject, message, sender):
	comm = frappe.get_doc(
		dict(
			doctype="Communication",
			communication_type="Communication",
			communication_medium="Email",
			sent_or_received="Sent",
			subject=subject,
			content=_as_html(message),
			sender=sender,
			recipients=", ".join(recipients),
			reference_doctype=doc.doctype,
			reference_name=doc.name,
			has_attachment=1,
			delivery_status="Sent",
			enk_mail_kind=kind,
		)
	)
	comm.insert(ignore_permissions=True)
	return get_datetime(comm.creation).isoformat(timespec="seconds")


def _send(kind, name, recipients, subject, message):
	doc, print_format = _load(kind, name)
	# Lesetilgang holder for forhåndsvisning. Sending krever e-postrett på dokumentet.
	doc.check_permission("email")
	_check_sendable(kind, doc)
	recipients = _recipients(recipients)
	defaults = _defaults(kind, doc)
	subject = (subject or "").strip() or defaults["subject"]
	message = (message or "").strip() or defaults["message"]
	sender = _outgoing_account()
	if not sender:
		frappe.throw(NO_ACCOUNT_MESSAGE)
	company_email = frappe.db.get_value("Company", doc.company, "email")
	attachments = [
		dict(fname=f"{doc.name}.pdf".replace(" ", "-").replace("/", "-"), fcontent=enk_document_pdf(doc, print_format))
	]
	if kind == "invoice" and (sheet := timesheet_attachment(doc)):
		attachments.append(dict(fname=sheet[0], fcontent=sheet[1]))
	_deliver(
		recipients,
		subject,
		_as_html(message),
		attachments,
		doc.doctype,
		doc.name,
		formataddr((doc.company, sender)),
		company_email or None,
	)
	sent_at = _log(doc, kind, recipients, subject, message, sender)
	return doc, dict(kind=kind, sent_at=sent_at, recipients=recipients, subject=subject)


@frappe.whitelist(methods=["POST"])
def send_invoice(name, recipients, subject=None, message=None):
	"""Send faktura (eller kreditnota) med PDF. Returnerer `{kind, sent_at, recipients, subject}`."""
	return _send("invoice", name, recipients, subject, message)[1]


@frappe.whitelist(methods=["POST"])
def send_reminder(name, recipients, subject=None, message=None):
	"""Send purring på forfalt, ubetalt faktura. Ingen purregebyr. Returnerer som `send_invoice`."""
	return _send("reminder", name, recipients, subject, message)[1]


@frappe.whitelist(methods=["POST"])
def send_quote(name, recipients, subject=None, message=None):
	"""Send tilbud med PDF og sett det til «sendt» hvis det var kladd. Returnerer som `send_invoice`."""
	doc, result = _send("quote", name, recipients, subject, message)
	if (doc.get("enk_quote_status") or "Draft") == "Draft":
		doc.check_permission("write")
		doc.db_set("enk_quote_status", "Sent", update_modified=False)
	return result


def _entries(doctype, names):
	if not names:
		return []
	return frappe.get_all(
		"Communication",
		filters={
			"reference_doctype": doctype,
			"reference_name": ["in", list(names)],
			"communication_medium": "Email",
			"sent_or_received": "Sent",
			"enk_mail_kind": ["is", "set"],
		},
		fields=["reference_name", "creation", "enk_mail_kind", "recipients", "subject"],
		order_by="creation desc",
		limit_page_length=0,
	)


def _stamp(value):
	return get_datetime(value).isoformat(timespec="seconds")


def sent_info(doctype, names):
	"""`{navn: {sent_at, reminded_at, reminders}}` for bilag som har sendt e-post. `sent_at` er siste faktura- eller tilbudsmail."""
	result = {}
	for row in _entries(doctype, names):
		info = result.setdefault(row.reference_name, dict(sent_at=None, reminded_at=None, reminders=0))
		if row.enk_mail_kind == "reminder":
			info["reminders"] += 1
			info["reminded_at"] = info["reminded_at"] or _stamp(row.creation)
		else:
			info["sent_at"] = info["sent_at"] or _stamp(row.creation)
	return result


def mail_log(doctype, name):
	"""Sendt e-post på bilaget, nyeste først: `[{kind, sent_at, recipients, subject}]`."""
	return [
		dict(kind=row.enk_mail_kind, sent_at=_stamp(row.creation), recipients=row.recipients, subject=row.subject)
		for row in _entries(doctype, [name])
	]
