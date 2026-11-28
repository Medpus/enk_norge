"""Produkter og tjenester som kan velges i fakturalinjer og tilbud.

Et produkt er en ERPNext-vare uten lager (`is_stock_item=0`). Prisen ligger i `standard_rate`.
Fakturalinjene får bare beskrivelse og pris fra produktet; de peker ikke på varen, så ERPNext
henter ikke varestandarder som kan endre beløpet. Varer er globale i ERPNext, så hvert produkt
merkes med foretaket i `enk_company`.
"""

import frappe
from frappe.model.naming import make_autoname

from enk_norge.api import _amount, _data
from enk_norge.setup import get_settings

# ERPNext-enhet og visningsnavn. Bare enheter som finnes på siten tilbys.
UNITS = (
	("Nos", "stk"),
	("Hour", "time"),
	("Day", "dag"),
	("Week", "uke"),
	("Kg", "kg"),
	("Meter", "m"),
	("Litre", "liter"),
	("Box", "eske"),
)
UNIT_LABELS = dict(UNITS)


def _clean(value, label, limit=140):
	value = (value or "").strip()
	if not value:
		frappe.throw(f"Oppgi {label}.")
	return value[:limit]


def _unit(value):
	value = value or "Nos"
	if value not in UNIT_LABELS or not frappe.db.exists("UOM", value):
		frappe.throw("Velg en enhet fra listen.")
	return value


def _price(value):
	if value in (None, ""):
		return 0.0
	amount = _amount(value, "Pris", positive=False)
	if amount < 0:
		frappe.throw("Prisen kan ikke være negativ.")
	return float(amount)


def _item_group():
	from enk_norge.parties import _root

	if not frappe.db.count("Item Group"):
		# ENK-veiviseren kjører ikke ERPNexts eksempeloppsett, så varetreet kan være tomt.
		frappe.get_doc(dict(doctype="Item Group", item_group_name="All Item Groups", is_group=1)).insert(
			ignore_permissions=True
		)
	return _root("Item Group", "Services")


def _row(item):
	return dict(
		item_code=item.item_code,
		name=item.item_name,
		description=item.description or item.item_name,
		price=str(frappe.utils.flt(item.standard_rate, 2)),
		unit=item.stock_uom,
		unit_label=UNIT_LABELS.get(item.stock_uom, item.stock_uom),
		disabled=bool(item.disabled),
	)


def _load(item_code, company=None, ptype="read"):
	item = frappe.get_doc("Item", item_code)
	if not item.get("enk_company"):
		frappe.throw("Varen er ikke et ENK-produkt.")
	item.check_permission(ptype)
	get_settings(item.enk_company)
	if company and company != item.enk_company:
		frappe.throw("Produktet tilhører et annet foretak.")
	return item


def _check_unique(company, name, ignore=None):
	existing = frappe.get_all(
		"Item",
		filters={"enk_company": company, "disabled": 0, "item_name": name, "name": ["!=", ignore or ""]},
		limit=1,
	)
	if existing:
		frappe.throw("Du har allerede et aktivt produkt med dette navnet.")


@frappe.whitelist()
def list_units():
	"""Enheter å velge mellom: `[{unit, label}]`."""
	return [dict(unit=unit, label=label) for unit, label in UNITS if frappe.db.exists("UOM", unit)]


@frappe.whitelist()
def list_products(company, search="", include_disabled=0):
	"""Foretakets produkter etter navn. Hver rad: item_code, name, description, price (tekst), unit, unit_label, disabled."""
	get_settings(company)
	filters = {"enk_company": company}
	if not int(include_disabled or 0):
		filters["disabled"] = 0
	search = (search or "").strip()
	rows = frappe.get_list(
		"Item",
		filters=filters,
		or_filters={"item_name": ["like", f"%{search}%"], "description": ["like", f"%{search}%"]} if search else None,
		fields=["item_code", "item_name", "description", "standard_rate", "stock_uom", "disabled"],
		order_by="item_name asc",
		limit_page_length=500,
	)
	return [_row(row) for row in rows]


@frappe.whitelist(methods=["POST"])
def create_product(data):
	"""Lag produkt. `data`: company, name, price, unit (standard Nos), description (valgfri)."""
	data = _data(data)
	get_settings(data.company)
	frappe.has_permission("Item", "create", throw=True)
	name = _clean(data.name, "navn på produktet")
	_check_unique(data.company, name)
	item = frappe.get_doc(
		dict(
			doctype="Item",
			item_code=make_autoname("ENKP-.#####"),
			item_name=name,
			description=(data.get("description") or "").strip() or name,
			item_group=_item_group(),
			stock_uom=_unit(data.get("unit")),
			is_stock_item=0,
			is_sales_item=1,
			is_purchase_item=0,
			standard_rate=_price(data.get("price")),
			enk_company=data.company,
		)
	).insert()
	return _row(item)


@frappe.whitelist(methods=["POST"])
def update_product(item_code, data):
	"""Endre navn, beskrivelse, pris og enhet. Bokførte fakturaer påvirkes ikke."""
	data = _data(data)
	item = _load(item_code, ptype="write")
	name = _clean(data.get("name", item.item_name), "navn på produktet")
	if not item.disabled:
		_check_unique(item.enk_company, name, ignore=item.name)
	item.item_name = name
	item.description = (data.get("description") or "").strip() or name
	if "price" in data:
		item.standard_rate = _price(data.price)
	if "unit" in data:
		item.stock_uom = _unit(data.unit)
	item.save()
	return _row(item)


@frappe.whitelist(methods=["POST"])
def set_product_active(item_code, active):
	"""Skjul eller vis produktet i listen. Produkter slettes ikke."""
	item = _load(item_code, ptype="write")
	item.disabled = 0 if int(active) else 1
	if not item.disabled:
		_check_unique(item.enk_company, item.item_name, ignore=item.name)
	item.save()
	return _row(item)
