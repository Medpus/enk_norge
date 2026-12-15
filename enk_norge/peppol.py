"""Sending av EHF gjennom Recommand (Peppol-aksesspunkt).

Flyten for én faktura:

1. Bare bokførte fakturaer sendes. XML med PDF bygges og valideres én gang og lagres som privat
   fil. Fakturaen får status «Sending» og en fast idempotensnøkkel, og dette committes før
   HTTP-kallet. Går noe galt etter at Recommand har tatt imot, finnes sporet likevel.
2. Et nytt forsøk på samme sending bruker samme fil og samme nøkkel. Recommand gjentar da svaret
   i stedet for å sende på nytt.
3. Bare en sending som sikkert har feilet («Failed»), kan sendes på nytt med ny nøkkel.
   «Unknown» betyr at fakturaen kan ha kommet fram. Den løses ved å slå opp hos Recommand.

Status hentes av en planlagt jobb, fordi produksjonen står bak en innloggingsproxy og ikke kan
ta imot webhooks. Det sendes aldri e-post som reserve; en feil skal synes.
"""

import hashlib

import frappe
import requests
from frappe.utils import cint, cstr, flt, get_datetime, now_datetime

BASE_URL = "https://app.recommand.eu"
TIMEOUT = 60
DOCTYPE_IDS = {
	"invoice": "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2::Invoice##urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0::2.1",
	"credit_note": "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2::CreditNote##urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0::2.1",
}
PROCESS_ID = "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0"
OPEN = ("Sending", "Unknown")
DONE = ("Pending", "Delivered")
FAILURE_TEXT = {
	"recipient_not_found": "Mottakeren er ikke registrert i Peppol.",
	"document_not_supported": "Mottakeren tar ikke imot denne dokumenttypen.",
	"validation": "Dokumentet ble avvist av en valideringsregel.",
	"transport": "Dokumentet kunne ikke overføres.",
	"recipient_rejected": "Mottakeren avviste dokumentet.",
	"duplicate": "Mottakeren har allerede fått dette dokumentet.",
	"other": "Sendingen feilet.",
}


class Unreachable(Exception):
	"""Ingen svar fra Recommand: tidsavbrudd eller nettverksfeil."""


def _config(company):
	from enk_norge.setup import get_settings

	settings = get_settings(company)
	secret = settings.get_password("ehf_api_secret", raise_exception=False) if settings.ehf_api_key else None
	if not (settings.ehf_api_key and secret):
		return None
	config = frappe._dict(key=settings.ehf_api_key, secret=secret, company_id=settings.ehf_company_id)
	if not config.company_id:
		config.company_id = _find_company_id(config, settings)
	return config if config.company_id else None


def _find_company_id(config, settings):
	"""Finner Recommands selskaps-ID fra organisasjonsnummeret, så brukeren slipper å lete den
	opp. Treffet lagres. Et bom huskes i ti minutter, så sidevisninger ikke venter på Recommand."""
	org = cstr(settings.organization_number).replace(" ", "")
	miss = f"enk_ehf_company_miss:{settings.name}:{config.key}"
	if not org or frappe.cache().get_value(miss):
		return None
	try:
		status, body = _request(config, "GET", "/api/v1/companies")
	except Unreachable:
		status, body = None, {}
	found = [
		row["id"]
		for row in (body.get("companies") or [] if status == 200 else [])
		if cstr(row.get("enterpriseNumber")).replace(" ", "") == org
		and cstr(row.get("enterpriseNumberScheme") or "0192") == "0192"
	]
	if len(found) != 1:
		frappe.cache().set_value(miss, 1, expires_in_sec=600)
		return None
	frappe.db.set_value("ENK Settings", settings.name, "ehf_company_id", found[0])
	return found[0]


def configured(company):
	return bool(_config(company))


def _request(config, method, path, payload=None, headers=None):
	"""Eneste sted det snakkes HTTP med Recommand. Gir (statuskode, json). Testene erstatter denne."""
	try:
		response = requests.request(
			method,
			# Site-innstillingen brukes bare til lokal klikktest mot en falsk Recommand.
			(frappe.conf.get("enk_peppol_base_url") or BASE_URL) + path,
			json=payload,
			headers=headers or {},
			auth=(config.key, config.secret),
			timeout=TIMEOUT,
		)
	except requests.RequestException as error:
		raise Unreachable(str(error)) from error
	try:
		body = response.json()
	except ValueError:
		body = {}
	return response.status_code, body


def _error_text(body):
	errors = (body or {}).get("errors") or {}
	parts = [
		f"{key}: {'; '.join(map(str, value))}" if key not in ("", "root") else "; ".join(map(str, value))
		for key, value in errors.items()
	]
	return " ".join(parts) or (body or {}).get("message") or "Ukjent feil fra Recommand."


def _detail(body):
	"""Feilteksten fra Recommand, eller None når svaret ikke har noen."""
	body = body or {}
	return _error_text(body) if body.get("errors") or body.get("message") else None


def _need(company):
	config = _config(company)
	if not config:
		frappe.throw(
			"EHF er ikke satt opp. Legg inn Recommand-nøkkel og -hemmelighet i ENK-innstillingene, og"
			" sjekk at foretaket er registrert hos Recommand med samme organisasjonsnummer."
		)
	return config


def recipient_address(doc):
	org = (doc.get("tax_id") or frappe.db.get_value("Customer", doc.customer, "tax_id") or "").replace(
		" ", ""
	)
	return f"0192:{org}" if org else None


def lookup(config, address, kind):
	"""`{reachable, supported, name}` for en Peppol-adresse."""
	if not address:
		return dict(reachable=False, supported=False, name=None)
	status, body = _request(
		config, "POST", "/api/v1/verify", dict(peppolAddress=address, includeBusinessCard=True)
	)
	if status != 200:
		raise frappe.ValidationError(f"Oppslag i Peppol feilet: {_error_text(body)}")
	if not body.get("isValid"):
		return dict(reachable=False, supported=False, name=None)
	types = {row.get("docTypeId") for row in body.get("supportedDocuments") or []}
	return dict(reachable=True, supported=DOCTYPE_IDS[kind] in types, name=body.get("companyName"))


def _kind(doc):
	return "credit_note" if doc.is_return else "invoice"


def _key(doc, attempt):
	# Fast per faktura og forsøk. Nettstedet er med, så to installasjoner aldri deler nøkkel.
	raw = f"{frappe.local.site}:{doc.name}:{attempt}"
	return "enk-" + hashlib.sha256(raw.encode()).hexdigest()[:40]


def _set(name, **values):
	frappe.db.set_value("Sales Invoice", name, {f"enk_ehf_{key}": value for key, value in values.items()})


def _store_xml(doc, xml, attempt):
	file = frappe.get_doc(
		dict(
			doctype="File",
			file_name=f"{doc.name}-ehf-{attempt}.xml".replace("/", "-"),
			content=xml,
			is_private=1,
			attached_to_doctype="Sales Invoice",
			attached_to_name=doc.name,
		)
	).insert(ignore_permissions=True)
	return file.name


def _check_sendable(doc):
	if doc.docstatus != 1:
		frappe.throw("Bokfør fakturaen før den sendes som EHF.")
	if (doc.currency or "NOK") != "NOK":
		frappe.throw("EHF fra ENK støtter bare faktura i NOK.")


def _apply_result(name, status, body):
	"""Oversetter svaret på en sending til status på fakturaen."""
	if status == 200:
		delivery = body.get("deliveryStatus") or "pending"
		_set(
			name,
			status="Delivered"
			if delivery == "delivered"
			else "Failed"
			if delivery == "failed"
			else "Pending",
			document=body.get("id"),
			error=_delivery_error(body) if delivery == "failed" else None,
		)
		return
	if status == 400:
		_set(name, status="Failed", error=f"Recommand avviste dokumentet: {_error_text(body)}")
		return
	if status == 422 and not body.get("outcomeUnknown") and body.get("code") != "idempotency_conflict":
		category = (body.get("deliveryFailure") or {}).get("category") or "other"
		_set(
			name,
			status="Failed",
			error=" ".join(filter(None, [FAILURE_TEXT.get(category, FAILURE_TEXT["other"]), _detail(body)])),
		)
		return
	if status in (401, 403):
		# Ingenting er sendt. Nøkkelen må rettes før neste forsøk.
		_set(name, status="Failed", error="Recommand godtok ikke nøkkelen. Kontroller EHF-oppsettet.")
		return
	if status == 500:
		_set(
			name,
			status="Unknown",
			error="Feil hos Recommand før sending. Prøv igjen; samme forsendelse brukes.",
		)
		return
	_set(name, status="Unknown", error=" ".join(filter(None, [f"Recommand svarte {status}.", _detail(body)])))


def _delivery_error(body):
	for row in body.get("deliveries") or []:
		if row.get("status") == "failed":
			failure = row.get("failure") or {}
			text = FAILURE_TEXT.get(failure.get("category"), FAILURE_TEXT["other"])
			return " ".join(filter(None, [text, failure.get("message")]))
	return FAILURE_TEXT["other"]


def _transmit(doc, config):
	"""Sender den lagrede filen med fakturaens nåværende nøkkel. Fakturaen er allerede committet som «Sending»."""
	content = frappe.get_doc("File", doc.enk_ehf_file).get_content()
	payload = dict(
		recipient=doc.enk_ehf_recipient,
		documentType="xml",
		document=content.decode("utf-8") if isinstance(content, bytes) else content,
		doctypeId=DOCTYPE_IDS[_kind(doc)],
		processId=PROCESS_ID,
	)
	try:
		status, body = _request(
			config,
			"POST",
			f"/api/v1/{config.company_id}/send",
			payload,
			{"Idempotency-Key": _key(doc, cint(doc.enk_ehf_attempt))},
		)
	except Unreachable as error:
		_set(doc.name, status="Unknown", error=f"Fikk ikke svar fra Recommand: {error}")
	else:
		_apply_result(doc.name, status, body)
	frappe.db.commit()
	return frappe.db.get_value("Sales Invoice", doc.name, "enk_ehf_status")


def sent_info(names):
	"""`{navn: sendt}` for fakturaer som er sendt som EHF og ikke har feilet."""
	if not names:
		return {}
	rows = frappe.get_all(
		"Sales Invoice",
		filters={"name": ["in", names], "enk_ehf_status": ["in", DONE]},
		fields=["name", "enk_ehf_sent_at"],
	)
	return {row.name: get_datetime(row.enk_ehf_sent_at).isoformat(timespec="seconds") for row in rows}


def problems(company):
	"""Fakturaer der EHF-sendingen har feilet eller er uavklart."""
	return frappe.get_list(
		"Sales Invoice",
		filters={"company": company, "docstatus": 1, "enk_ehf_status": ["in", ("Failed", *OPEN)]},
		pluck="name",
	)


def status_info(doc):
	return dict(
		status=doc.get("enk_ehf_status") or None,
		recipient=doc.get("enk_ehf_recipient"),
		sent_at=get_datetime(doc.enk_ehf_sent_at).isoformat(timespec="seconds")
		if doc.get("enk_ehf_sent_at")
		else None,
		error=doc.get("enk_ehf_error"),
		file=frappe.db.get_value("File", doc.enk_ehf_file, "file_url") if doc.get("enk_ehf_file") else None,
	)


def _playground(config):
	"""True når nøkkelen hører til et testteam hos Recommand, der ingenting når Peppol."""
	try:
		status, body = _request(config, "GET", "/api/v1/playgrounds/current")
	except Unreachable:
		return None
	return status == 200 and bool((body.get("playground") or {}).get("isPlayground"))


@frappe.whitelist()
def ehf_readiness(name):
	"""Om fakturaen skal og kan sendes som EHF. Brukes før bokføring og før sending."""
	from enk_norge.einvoice import build_and_validate

	doc = frappe.get_doc("Sales Invoice", name)
	doc.check_permission("read")
	result = dict(configured=configured(doc.company), address=recipient_address(doc), **status_info(doc))
	if not result["configured"]:
		return result
	result["playground"] = _playground(_config(doc.company))
	try:
		result.update(lookup(_config(doc.company), result["address"], _kind(doc)))
	except (Unreachable, frappe.ValidationError) as error:
		result.update(reachable=None, lookup_error=str(error))
	if result.get("reachable") is False:
		return result
	_xml, check = build_and_validate(doc, with_pdf=False)
	result.update(errors=check["errors"], warnings=check["warnings"])
	from enk_norge.einvoice import _buyer_reference

	result["missing_reference"] = not _buyer_reference(doc)
	return result


@frappe.whitelist(methods=["POST"])
def set_customer_reference(name, reference):
	"""Setter «Deres ref.» på en bokført faktura. Feltet kan endres etter bokføring i ERPNext,
	men ikke etter at fakturaen er sendt som EHF: da har kunden allerede en annen versjon."""
	reference = cstr(reference).strip()[:140]
	if not reference:
		frappe.throw("Skriv inn kundens referanse.")
	doc = frappe.get_doc("Sales Invoice", name)
	doc.check_permission("write")
	if doc.enk_ehf_status in DONE or doc.enk_ehf_status in OPEN:
		frappe.throw("Fakturaen er sendt som EHF, så referansen kan ikke endres.")
	doc.po_no = reference
	doc.save()
	from enk_norge.recurring import remember_reference

	remember_reference(doc)
	return dict(reference=reference)


@frappe.whitelist(methods=["POST"])
def send_ehf(name):
	"""Sender en bokført faktura eller kreditnota som EHF. Krever e-postrett på fakturaen."""
	from enk_norge.einvoice import build_and_validate

	doc = frappe.get_doc("Sales Invoice", name)
	doc.check_permission("email")
	_check_sendable(doc)
	config = _need(doc.company)
	# Lås raden, så to klikk ikke kan sende samme faktura to ganger.
	frappe.db.get_value("Sales Invoice", name, "name", for_update=True)
	doc.reload()
	if doc.enk_ehf_status in DONE:
		frappe.throw("Fakturaen er allerede sendt som EHF.")
	if doc.enk_ehf_status in OPEN:
		frappe.throw(
			"En tidligere sending er uavklart. Bruk «Prøv igjen», som ikke kan sende fakturaen to ganger."
		)
	if not doc.is_return and flt(doc.outstanding_amount) <= 0.005:
		frappe.throw(
			"Fakturaen er betalt, så kunden har den allerede. En EHF ville blitt en ny faktura hos dem."
		)
	address = recipient_address(doc)
	found = lookup(config, address, _kind(doc))
	if not found["reachable"]:
		frappe.throw("Kunden kan ikke motta EHF. Send fakturaen på e-post.")
	if not found["supported"]:
		frappe.throw("Kunden tar ikke imot denne dokumenttypen som EHF. Send den på e-post.")
	xml, check = build_and_validate(doc)
	if check["errors"]:
		frappe.throw(
			"EHF-en har feil og sendes ikke:<br>"
			+ "<br>".join(frappe.utils.escape_html(e) for e in check["errors"])
		)
	attempt = cint(doc.enk_ehf_attempt) + 1
	_set(
		name,
		status="Sending",
		recipient=address,
		attempt=attempt,
		file=_store_xml(doc, xml, attempt),
		sent_at=now_datetime(),
		document=None,
		error=None,
	)
	frappe.db.commit()
	doc.reload()
	_transmit(doc, config)
	doc.reload()
	return status_info(doc)


def _number(document):
	parsed = document.get("parsed") or {}
	return parsed.get("invoiceNumber") or parsed.get("creditNoteNumber")


def _find_sent(doc, config):
	"""Leter etter fakturaen blant sendte dokumenter hos Recommand som ikke har feilet. Gir dokumentet eller None."""
	status, body = _request(
		config,
		"GET",
		f"/api/v1/documents?companyId={config.company_id}&direction=outgoing&search={requests.utils.quote(doc.name)}&limit=50",
	)
	if status != 200:
		raise Unreachable(_error_text(body))
	# Et feilet dokument kan være fra et tidligere forsøk. Det sier ingenting om dette forsøket,
	# så da sendes samme fil med samme nøkkel i stedet.
	matches = [
		row
		for row in body.get("documents") or []
		if _number(row) == doc.name
		and row.get("receiverId") == doc.enk_ehf_recipient
		and row.get("deliveryStatus") != "failed"
	]
	return matches[0] if matches else None


@frappe.whitelist(methods=["POST"])
def retry_ehf(name):
	"""Avklarer en uavklart sending. Finnes fakturaen hos Recommand, brukes den. Ellers sendes samme fil
	med samme nøkkel, så Recommand gjentar et eventuelt tidligere svar i stedet for å sende to ganger."""
	doc = frappe.get_doc("Sales Invoice", name)
	doc.check_permission("email")
	config = _need(doc.company)
	frappe.db.get_value("Sales Invoice", name, "name", for_update=True)
	doc.reload()
	if doc.enk_ehf_status not in OPEN or not doc.enk_ehf_file:
		frappe.throw("Det finnes ingen uavklart sending å prøve igjen.")
	try:
		found = _find_sent(doc, config)
	except Unreachable:
		frappe.throw("Fikk ikke kontakt med Recommand. Prøv igjen senere.")
	if found:
		delivery = found.get("deliveryStatus")
		_set(
			name,
			status="Delivered"
			if delivery == "delivered"
			else "Failed"
			if delivery == "failed"
			else "Pending",
			document=found.get("id"),
			error=_delivery_error(found) if delivery == "failed" else None,
		)
		frappe.db.commit()
	else:
		_transmit(doc, config)
	doc.reload()
	return status_info(doc)


@frappe.whitelist(methods=["POST"])
def give_up_ehf(name):
	"""Brukeren har sjekket hos Recommand og mottakeren at en uavklart sending ikke kom fram.
	Merker den som feilet, så den kan sendes på nytt med ny nøkkel."""
	doc = frappe.get_doc("Sales Invoice", name)
	doc.check_permission("email")
	frappe.db.get_value("Sales Invoice", name, "name", for_update=True)
	doc.reload()
	if doc.enk_ehf_status not in OPEN:
		frappe.throw("Det finnes ingen uavklart sending.")
	_set(name, status="Failed", error="Merket som ikke levert etter kontroll. Kan sendes på nytt.")
	return status_info(frappe.get_doc("Sales Invoice", name))


def _refresh(doc, config):
	status, body = _request(config, "GET", f"/api/v1/documents/{doc.enk_ehf_document}")
	if status != 200:
		return
	document = body.get("document") or {}
	delivery = document.get("deliveryStatus")
	if delivery == "delivered":
		_set(doc.name, status="Delivered", error=None)
	elif delivery == "failed":
		_set(doc.name, status="Failed", error=_delivery_error(document))


@frappe.whitelist(methods=["POST"])
def refresh_ehf(name):
	doc = frappe.get_doc("Sales Invoice", name)
	doc.check_permission("read")
	if doc.enk_ehf_status == "Pending" and doc.enk_ehf_document:
		try:
			_refresh(doc, _need(doc.company))
		except Unreachable:
			frappe.throw("Fikk ikke kontakt med Recommand. Prøv igjen senere.")
		doc.reload()
	return status_info(doc)


def poll_pending():
	"""Planlagt jobb: henter leveringsstatus for sendte fakturaer som venter på kvittering."""
	rows = frappe.get_all(
		"Sales Invoice",
		filters={"enk_ehf_status": "Pending", "docstatus": 1},
		fields=["name", "company"],
	)
	for row in rows:
		try:
			config = _config(row.company)
			if config:
				_refresh(frappe.get_doc("Sales Invoice", row.name), config)
				frappe.db.commit()
		except Exception:
			frappe.db.rollback()
			frappe.log_error(title=f"EHF-status for {row.name} kunne ikke hentes")


@frappe.whitelist()
def connection_status(company):
	"""Viser om nøkkelen virker, om den hører til et testteam, og om selskapet er verifisert."""
	frappe.get_doc("Company", company).check_permission("read")
	config = _config(company)
	if not config:
		return dict(configured=False)
	try:
		status, body = _request(config, "GET", f"/api/v1/companies/{config.company_id}")
		if status != 200:
			return dict(configured=True, ok=False, error=_error_text(body))
	except Unreachable as error:
		return dict(configured=True, ok=False, error=f"Fikk ikke kontakt med Recommand: {error}")
	company_info = body.get("company") or {}
	return dict(
		configured=True,
		ok=True,
		name=company_info.get("name"),
		verified=bool(company_info.get("isVerified")),
		playground=_playground(config),
	)
