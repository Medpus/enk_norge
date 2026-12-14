"""Validerer EHF mot UBL 2.1-skjemaet, EN 16931 og Peppol BIS Billing 3.0.

Reglene er de offisielle og hentes ved første bruk, med låst versjon og sjekksum. De ligger ikke i
repoet fordi Peppols regelfiler ikke har en lisens som tillater videredistribusjon. Mangler de og kan
ikke hentes, stopper valideringen. En faktura som ikke er validert sendes aldri.

Ren modul uten Frappe; `einvoice.py` gir mappen reglene lagres i.
"""

import hashlib
import io
import os
import threading
import urllib.request
import zipfile

from lxml import etree

PEPPOL_VERSION = "3.1.0"
SCHEMATRON = (
	"https://raw.githubusercontent.com/schematron/schematron/77dcd36c53d12ed786c144ece3b2af7694abdc56"
)
ARTIFACTS = {
	"ubl.zip": (
		"https://docs.oasis-open.org/ubl/os-UBL-2.1/UBL-2.1.zip",
		"60b80d76394a8a2add90723ecb8e0e2e9d826775de9749df37a72d60703f86ed",
	),
	"cen.zip": (
		"https://github.com/ConnectingEurope/eInvoicing-EN16931/releases/download/validation-1.3.17/en16931-ubl-1.3.17.zip",
		"bf02a0e3f6cbe692a4a28e70be7bdcaded5612b4169b543e13d6cb4f33c29e92",
	),
	"peppol.sch": (
		"https://raw.githubusercontent.com/OpenPEPPOL/peppol-bis-invoice-3/35f81dfd97a01043af84e4c546686fd6ff824877/rules/sch/PEPPOL-EN16931-UBL.sch",
		"6436303f7a2c1a4bf5eddd5c89fb0c60e2d563cd725f2ab12b2fd5ad98680ad6",
	),
	"iso_dsdl_include.xsl": (
		f"{SCHEMATRON}/trunk/schematron/code/iso_dsdl_include.xsl",
		"43ff20a1afd89d8a744d1c0b8df94ac5559ffa6a820d1ffbf508d6431ee4fdd9",
	),
	"iso_abstract_expand.xsl": (
		f"{SCHEMATRON}/trunk/schematron/code/iso_abstract_expand.xsl",
		"c5267f124abf23eeb6669884e40a98607c055bfaa1f39e73b7d578feceeb6e46",
	),
	"iso_svrl_for_xslt2.xsl": (
		f"{SCHEMATRON}/trunk/schematron/code/iso_svrl_for_xslt2.xsl",
		"0588d617924a0686255f6d182633d434c7986d561be8fcc3b363907d3f671b26",
	),
	"iso_schematron_skeleton_for_saxon.xsl": (
		f"{SCHEMATRON}/trunk/schematron/code/iso_schematron_skeleton_for_saxon.xsl",
		"95f3195d9f437ea8ff5f75d1a27f4e68ae20b236fe0d4a217bb4209f498a10a3",
	),
}
SVRL = "{http://purl.oclc.org/dsdl/svrl}"
_lock = threading.Lock()
_cache = {}


class RulesUnavailable(RuntimeError):
	pass


def _fetch(name, folder):
	url, digest = ARTIFACTS[name]
	path = os.path.join(folder, name)
	if os.path.exists(path):
		with open(path, "rb") as handle:
			if hashlib.sha256(handle.read()).hexdigest() == digest:
				return path
	try:
		with urllib.request.urlopen(url, timeout=120) as response:
			content = response.read()
	except OSError as error:
		raise RulesUnavailable(f"Fikk ikke hentet EHF-reglene ({name}): {error}") from error
	if hashlib.sha256(content).hexdigest() != digest:
		raise RulesUnavailable(f"EHF-regelfilen {name} har feil sjekksum. Den brukes ikke.")
	with open(path + ".tmp", "wb") as handle:
		handle.write(content)
	os.replace(path + ".tmp", path)
	return path


def _folder(base):
	folder = os.path.join(base, f"peppol-{PEPPOL_VERSION}")
	os.makedirs(folder, exist_ok=True)
	return folder


def prepare(base):
	"""Henter og kompilerer reglene. Trygg å kalle flere ganger; brukes også ved migrate."""
	folder = _folder(base)
	with _lock:
		if folder in _cache:
			return _cache[folder]
		for name in ARTIFACTS:
			_fetch(name, folder)
		xsd_dir = os.path.join(folder, "xsd")
		if not os.path.exists(os.path.join(xsd_dir, "maindoc", "UBL-Invoice-2.1.xsd")):
			with zipfile.ZipFile(os.path.join(folder, "ubl.zip")) as archive:
				for member in archive.namelist():
					if member.startswith("xsd/") and not member.endswith("/"):
						target = os.path.join(folder, member)
						os.makedirs(os.path.dirname(target), exist_ok=True)
						with open(target, "wb") as handle:
							handle.write(archive.read(member))
		cen = os.path.join(folder, "cen.xslt")
		if not os.path.exists(cen):
			with zipfile.ZipFile(os.path.join(folder, "cen.zip")) as archive:
				with open(cen, "wb") as handle:
					handle.write(archive.read("xslt/EN16931-UBL-validation.xslt"))

		from saxonche import PySaxonProcessor

		processor = PySaxonProcessor(license=False)
		xslt = processor.new_xslt30_processor()
		peppol = os.path.join(folder, "peppol.xslt")
		if not os.path.exists(peppol):
			current = os.path.join(folder, "peppol.sch")
			for step in ("iso_dsdl_include.xsl", "iso_abstract_expand.xsl", "iso_svrl_for_xslt2.xsl"):
				target = os.path.join(folder, f"peppol.{step}.out")
				executable = xslt.compile_stylesheet(stylesheet_file=os.path.join(folder, step))
				executable.transform_to_file(source_file=current, output_file=target)
				current = target
			os.replace(current, peppol)
		schemas = {
			kind: etree.XMLSchema(etree.parse(os.path.join(xsd_dir, "maindoc", f"UBL-{kind}-2.1.xsd")))
			for kind in ("Invoice", "CreditNote")
		}
		rules = {
			"CEN": xslt.compile_stylesheet(stylesheet_file=cen),
			"Peppol": xslt.compile_stylesheet(stylesheet_file=peppol),
		}
		_cache[folder] = (processor, schemas, rules)
		return _cache[folder]


def validate(xml, base):
	"""Gir {"errors": [...], "warnings": [...]}. En tom feilliste betyr at EHF-en er gyldig."""
	processor, schemas, rules = prepare(base)
	errors, warnings = [], []
	try:
		document = etree.fromstring(xml)
	except etree.XMLSyntaxError as error:
		return dict(errors=[f"XML: {error}"], warnings=[])
	kind = etree.QName(document).localname
	if kind not in schemas:
		return dict(errors=[f"Ukjent dokumenttype {kind}."], warnings=[])
	schema = schemas[kind]
	if not schema.validate(document):
		errors += [f"UBL: {entry.message}" for entry in schema.error_log]
		return dict(errors=errors, warnings=warnings)
	with _lock:
		source = processor.parse_xml(xml_text=xml.decode("utf-8"))
		reports = {name: rule.transform_to_string(xdm_node=source) for name, rule in rules.items()}
	for name, report in reports.items():
		for failed in etree.fromstring(report.encode("utf-8")).iter(SVRL + "failed-assert"):
			text = " ".join("".join(failed.find(SVRL + "text").itertext()).split())
			(warnings if failed.get("flag") == "warning" else errors).append(f"{name} {text}")
	return dict(errors=errors, warnings=warnings)
