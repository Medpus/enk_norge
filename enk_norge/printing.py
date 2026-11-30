import re
from urllib.parse import unquote, urlsplit

import frappe
from bs4 import BeautifulSoup
from frappe.model.document import Document
from frappe.translate import print_language
from frappe.utils import flt, getdate
from frappe.utils.pdf import get_file_data_from_writer, get_pdf
from frappe.www.printview import validate_print_permission
from pypdf import PdfWriter

_CSS_ASSET_URL = re.compile(r"url\(\s*(?P<quote>['\"]?)(?P<url>/assets/[^\s)'\"]+)(?P=quote)\s*\)", re.IGNORECASE)


def _pdf_asset_origin():
	value = str(frappe.conf.get("enk_pdf_asset_origin") or "").strip()
	if not value:
		return None
	parsed = urlsplit(value)
	try:
		port = parsed.port
	except ValueError:
		frappe.throw("enk_pdf_asset_origin har ugyldig port.")
	if (
		parsed.scheme not in ("http", "https")
		or not parsed.hostname
		or parsed.username
		or parsed.password
		or parsed.path not in ("", "/")
		or parsed.query
		or parsed.fragment
	):
		frappe.throw("enk_pdf_asset_origin må være en ren http(s)-origin fra serverkonfigurasjonen.")
	if port is not None and not 1 <= port <= 65535:
		frappe.throw("enk_pdf_asset_origin har ugyldig port.")
	return f"{parsed.scheme}://{parsed.netloc}"


def _trusted_asset_url(value, origin):
	parsed = urlsplit(value)
	if parsed.scheme or parsed.netloc or not parsed.path.startswith("/assets/"):
		return value
	if any(part in (".", "..") for part in unquote(parsed.path).split("/")):
		return value
	return origin + value


def rewrite_pdf_asset_urls(html, origin):
	"""Peker bare statiske ressursreferanser mot den serverkonfigurerte interne origin-en."""
	soup = BeautifulSoup(html, "html.parser")
	for link in soup.find_all("link", href=True):
		if "stylesheet" in {str(value).lower() for value in (link.get("rel") or [])}:
			link["href"] = _trusted_asset_url(link["href"], origin)
	for image in soup.find_all(("img", "source"), src=True):
		image["src"] = _trusted_asset_url(image["src"], origin)
	for tag in soup.find_all(style=True):
		tag["style"] = _CSS_ASSET_URL.sub(
			lambda match: f"url({match.group('quote')}{_trusted_asset_url(match.group('url'), origin)}{match.group('quote')})",
			tag["style"],
		)
	for style in soup.find_all("style"):
		if style.string:
			style.string.replace_with(
				_CSS_ASSET_URL.sub(
					lambda match: f"url({match.group('quote')}{_trusted_asset_url(match.group('url'), origin)}{match.group('quote')})",
					style.string,
				)
			)
	return str(soup)


ENK_PRINT_FORMAT = "ENK Faktura"
ENK_QUOTE_FORMAT = "ENK Tilbud"


def _pdf_network_options(origin):
	# Samme lås som Frappes report_to_pdf: wkhtmltopdf får bare nå den interne originen,
	# så HTML i fakturaen ikke kan få serveren til å hente andre adresser.
	return {
		"proxy": "http://0.0.0.0:0",
		"bypass-proxy-for": [urlsplit(origin).hostname],
		"load-error-handling": "ignore",
	}


def _native_download_pdf(*args, **kwargs):
	from frappe.utils.print_format import download_pdf as native_download_pdf

	return native_download_pdf(*args, **kwargs)


def _render_html(doc, print_format, part, language=None, letterhead=None, no_letterhead=0):
	doc.flags.enk_print_part = part
	try:
		with print_language(language):
			return frappe.get_print(
				doc.doctype,
				doc.name,
				print_format,
				doc=doc,
				as_pdf=False,
				letterhead=letterhead,
				no_letterhead=no_letterhead,
				pdf_generator="wkhtmltopdf",
			)
	finally:
		doc.flags.enk_print_part = None


def _render_pdf(doc, print_format, origin, language=None, letterhead=None, no_letterhead=0):
	"""Fakturaen og timelisten rendres hver for seg og settes sammen til én PDF.

	wkhtmltopdf har samme bunnmarg på alle sider. Timelistesidene trenger ikke plass til
	betalingsinformasjonen, så de får sin egen, smale marg.
	"""
	parts = [None]
	if print_format == ENK_PRINT_FORMAT and enk_invoice_timesheet(doc):
		parts = ["invoice", "timesheet"]
	writer = PdfWriter()
	for part in parts:
		html = _render_html(doc, print_format, part, language, letterhead, no_letterhead)
		options = {}
		if origin:
			html = rewrite_pdf_asset_urls(html, origin)
			options = _pdf_network_options(origin)
		get_pdf(html, options, output=writer)
	return get_file_data_from_writer(writer)


def enk_document_pdf(doc, print_format):
	"""PDF som bytes, med samme ressursoppsett som nedlastingen. Brukes ved e-post av faktura og tilbud."""
	validate_print_permission(doc)
	return _render_pdf(doc, print_format, _pdf_asset_origin())


@frappe.whitelist(allow_guest=True)
@frappe.concurrent_limit()
def download_pdf(
	doctype: str,
	name: str,
	format: str | None = None,
	doc: Document | None = None,
	no_letterhead: bool | int = 0,
	language: str | None = None,
	letterhead: str | None = None,
	pdf_generator: str | None = None,
):
	"""ENK-fakturaer og -tilbud rendres av appen. Statiske ressurser kan hentes fra en intern, serverkonfigurert origin."""
	if (
		(doctype, format) not in (("Sales Invoice", ENK_PRINT_FORMAT), ("Quotation", ENK_QUOTE_FORMAT))
		or pdf_generator == "chrome"
	):
		return _native_download_pdf(
			doctype, name, format, doc, no_letterhead, language, letterhead, pdf_generator
		)
	doc = doc or frappe.get_doc(doctype, name)
	validate_print_permission(doc)
	if not doc.company or not frappe.db.exists("ENK Settings", doc.company):
		return _native_download_pdf(
			doctype, name, format, doc, no_letterhead, language, letterhead, pdf_generator
		)
	pdf_file = _render_pdf(doc, format, _pdf_asset_origin(), language, letterhead, no_letterhead)
	frappe.local.response.filename = "{name}.pdf".format(name=name.replace(" ", "-").replace("/", "-"))
	frappe.local.response.filecontent = pdf_file
	frappe.local.response.type = "pdf"


def enk_invoice_issuer(doc):
	doc.check_permission("read")
	if doc.get("enk_invoice_snapshot"):
		return frappe._dict(frappe.parse_json(doc.enk_invoice_snapshot))
	from enk_norge.setup import get_settings

	return get_settings(doc.company).as_dict() | {"company_name": doc.company}


def enk_invoice_buyer(doc):
	"""Kjøperens navn og adresse som linjer. Norge skrives ikke ut for norske kunder."""
	doc.check_permission("read")
	address = frappe.db.get_value(
		"Address",
		doc.customer_address,
		["address_line1", "address_line2", "pincode", "city", "country"],
		as_dict=True,
	) or frappe._dict()
	lines = [address.address_line1, address.address_line2, " ".join(filter(None, [address.pincode, address.city]))]
	if address.country and address.country != "Norway":
		lines.append(address.country)
	return frappe._dict(name=doc.customer_name, lines=[line for line in lines if line], tax_id=doc.get("tax_id"))


def enk_invoice_timesheet(doc):
	"""Timeliste til fakturavedlegget, eller None når fakturaen ikke er laget fra timer.

	Radene leses fra timesheet-dokumentene som fakturaen peker på (Sales Invoice Timesheet.timesheet_detail).
	Kreditnotaer får ingen timeliste: de krediterer fakturaen og har ikke egne timer.
	"""
	doc.check_permission("read")
	if doc.get("is_return") or not doc.get("timesheets"):
		return None
	details = {}
	for link in doc.timesheets:
		details.setdefault(link.time_sheet, []).append(link.get("timesheet_detail"))
	rows = []
	for name, wanted in details.items():
		sheet = frappe.get_doc("Timesheet", name)
		for log in sheet.time_logs:
			unlinked = not any(wanted) and log.is_billable and log.sales_invoice in (None, "", doc.name)
			if log.name in wanted or unlinked:
				rows.append(log)
	rows.sort(key=lambda log: log.from_time)
	if not rows:
		return None
	# Kunden kjenner prosjektet på navnet, ikke på ERPNext-ID-en.
	projects = {
		name: frappe.db.get_value("Project", name, "project_name") or name
		for name in {log.project for log in rows if log.project}
	}
	by_rate = {}
	for log in rows:
		by_rate[flt(log.billing_rate)] = by_rate.get(flt(log.billing_rate), 0) + flt(log.billing_hours)
	return frappe._dict(
		rows=[
			frappe._dict(
				date=getdate(log.from_time),
				description=log.description or "",
				project=projects.get(log.project, ""),
				hours=flt(log.billing_hours),
				rate=flt(log.billing_rate),
				amount=flt(log.billing_amount),
			)
			for log in rows
		],
		show_project=any(log.project for log in rows),
		hours=sum(by_rate.values()),
		# Samme antall desimaler i hele timekolonnen.
		hours_precision=2 if any(flt(log.billing_hours) % 1 for log in rows) else 0,
		# Samme utregning som fakturalinjene: summerte timer per pris ganger prisen.
		rates=[frappe._dict(rate=rate, hours=hours, amount=flt(rate * hours, 2)) for rate, hours in sorted(by_rate.items())],
		amount=sum(flt(rate * hours, 2) for rate, hours in by_rate.items()),
	)


def enk_format_number(value, kind):
	"""Norsk visning av kontonummer (1234.56.78901), organisasjonsnummer (123 456 789) og telefon (400 00 000)."""
	digits = "".join(ch for ch in str(value or "") if ch.isdigit())
	if kind == "account" and len(digits) == 11:
		return f"{digits[:4]}.{digits[4:6]}.{digits[6:]}"
	if kind == "org" and len(digits) == 9:
		return f"{digits[:3]} {digits[3:6]} {digits[6:]}"
	if kind == "phone":
		local = digits[2:] if len(digits) == 10 and digits.startswith("47") else digits
		if len(local) == 8:
			prefix = "+47 " if len(digits) == 10 else ""
			return f"{prefix}{local[:3]} {local[3:5]} {local[5:]}"
	return value or ""
