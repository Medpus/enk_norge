// Formatering og små hjelpefunksjoner som alle visninger deler.
// Beløp fra API-et er tekst med punktum. Bruk num() før de brukes som tall.

export function esc(value) {
	return frappe.utils.escape_html(value === undefined || value === null ? "" : String(value));
}

export function num(value) {
	const number = typeof value === "number" ? value : Number(value);
	return Number.isFinite(number) ? number : 0;
}

// Kroner skrives «36.300,00 kr» og «−85,50 kr», med systemets skilletegn som fakturaene og feltene.
// Andre valutaer får Frappes vanlige skrivemåte.
export function format_money(value, currency = "NOK") {
	const amount = num(value);
	const code = currency || "NOK";
	const text = code === "NOK" ? `${format_number(Math.abs(amount), null, 2)}\u00a0kr` : format_currency(Math.abs(amount), code);
	return amount < 0 ? `−${text}` : text;
}

// Hele kroner for store tall, for eksempel i toppkortet på Hjem.
export function format_whole(value) {
	const amount = Math.round(num(value));
	const text = `${format_number(Math.abs(amount), null, 0)}\u00a0kr`;
	return amount < 0 ? `−${text}` : text;
}

export function format_nok(value) {
	return format_money(value, "NOK");
}

export function format_hours(value) {
	return Number(value || 0).toLocaleString("nb-NO", { maximumFractionDigits: 2 });
}

export function format_plain(value) {
	// Tall fra API-et vises med komma, slik man skriver dem selv.
	return Number(value || 0).toLocaleString("nb-NO", { maximumFractionDigits: 2, useGrouping: false });
}

export function short_nok(value) {
	if (value >= 1000000) return `${(value / 1000000).toLocaleString("nb-NO", { maximumFractionDigits: 1 })} mill`;
	if (value >= 1000) return `${(value / 1000).toLocaleString("nb-NO", { maximumFractionDigits: 1 })} k`;
	return value.toLocaleString("nb-NO");
}

export function two_decimals(value) {
	return Math.abs(Math.round(value * 100) - value * 100) < 1e-6;
}

export function parse_nb_date(value) {
	// Godtar 2.10.2026, 02.10.26, 2-10-2026 og 2026-10-02. Gir null når datoen ikke finnes.
	const text = String(value || "").trim();
	if (!text) return "";
	let day, month, year;
	const iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
	const nb = text.match(/^(\d{1,2})[.\-/ ](\d{1,2})[.\-/ ](\d{2}|\d{4})$/);
	if (iso) [, year, month, day] = iso;
	else if (nb) [, day, month, year] = nb;
	else return null;
	year = year.length === 2 ? `20${year}` : year;
	const date = new Date(Number(year), Number(month) - 1, Number(day));
	if (date.getFullYear() !== Number(year) || date.getMonth() !== Number(month) - 1 || date.getDate() !== Number(day)) return null;
	return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function format_nb_date(value) {
	const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
	return match ? `${match[3]}.${match[2]}.${match[1]}` : (value || "");
}

// Dato i visning, slik systemets datoformat vil ha den.
export function user_date(value) {
	return value ? frappe.datetime.str_to_user(value) : "";
}

export function doctype_label(doctype, doc = {}) {
	if (doc.is_return) return __("Kreditnota");
	return {
		"Sales Invoice": __("Faktura"),
		"Purchase Invoice": __("Kjøp"),
		"Payment Entry": __("Betaling"),
		"Journal Entry": __("Postering"),
	}[doctype] || doctype;
}

const STATUS_LABELS = () => ({
	draft: [__("Kladd"), "gray"],
	unpaid: [__("Ubetalt"), "orange"],
	overdue: [__("Forfalt"), "red"],
	paid: [__("Betalt"), "green"],
	credit_note: [__("Kreditnota"), "gray"],
	posted: [__("Bokført"), "green"],
	cancelled: [__("Kansellert"), "gray"],
});

// Statusetikett med Frappes indikatorfarger, som følger lyst og mørkt tema.
export function status_label(status, payment_method = "") {
	if (status === "paid" && payment_method === "Private") {
		return `<span class="indicator-pill green enk-status">${__("Betalt privat")}</span>`;
	}
	const [label, color] = STATUS_LABELS()[status] || [esc(status), "gray"];
	return `<span class="indicator-pill ${color} enk-status">${label}</span>`;
}

// Nummeret brukeren ser som primær-ID. ERPNexts rå serier (ACC-PINV-2026-00002, SAL-QTN-2026-00001)
// byttes ut: kjøp viser leverandørens bilagsnummer, ellers et kort nummer. Fakturanummeret
// (ENK-...) er det lovpålagte nummeret og vises som det er. Fullt navn hører i tooltip eller meta.
const SHORT_SERIES = [[/^ACC-PINV-/, "K-"], [/^SAL-QTN-/, "T-"]];
export function display_number(name, bill_no = "") {
	if (bill_no) return bill_no;
	for (const [pattern, prefix] of SHORT_SERIES) {
		if (pattern.test(name)) return name.replace(pattern, prefix);
	}
	return name;
}

// Bilagets rute. Alle lenker til et bilag bruker denne.
export function document_href(doctype, name) {
	return `/desk/enk-norge/bilag/${encodeURIComponent(doctype)}/${encodeURIComponent(name)}`;
}

export function last_payment_method() {
	try {
		return localStorage.getItem("enk_payment_method") || "Private";
	} catch (error) {
		return "Private";
	}
}

export function remember_payment_method(value) {
	try {
		localStorage.setItem("enk_payment_method", value);
	} catch (error) {
		// Ikke viktig om nettleseren ikke lar oss lagre valget.
	}
}
