// Felles tabell for Tilbud, Produkter og Prosjekter: kolonner på skjerm, to linjer per rad på mobil.
// Hele raden er en lenke når raden har en rute eller et bilag. Egen fil, så den ikke krasjer med components.js.
import { document_href, esc } from "./format.js";
import { route_href } from "./components.js";

// columns: [{ label, width (CSS-bredde), role: "title" | "amount" | "status" | "", align: "right", render(row) -> HTML }]
// meta(row): tekst som vises under tittelen på mobil. link(row): { route } eller { document: [doctype, name] }.
export function data_table({ columns, rows, meta = null, link = null, label = "" }) {
	const template = columns.map((column) => column.width || "minmax(0, 1fr)").join(" ");
	const head = columns.map((column) => `<span class="${column.role ? `is-role-${column.role}` : ""} ${column.align === "right" ? "is-amount" : ""}">${esc(column.label)}</span>`).join("");
	const body = rows.map((row) => {
		const cells = columns.map((column, index) => `<span class="enk-dt-cell ${column.role ? `is-role-${column.role}` : ""} ${column.align === "right" ? "is-amount" : ""}" data-col="${index}">${column.render(row)}</span>`).join("");
		const meta_html = meta ? `<span class="enk-dt-meta">${esc(meta(row))}</span>` : "";
		const target = link?.(row);
		if (target?.route) return `<li><a class="enk-dt-row" href="${esc(route_href(target.route))}" data-enk-route="${esc(JSON.stringify(target.route))}">${cells}${meta_html}</a></li>`;
		if (target?.document) return `<li><a class="enk-dt-row" href="${esc(document_href(...target.document))}" data-enk-document="${esc(JSON.stringify(target.document))}">${cells}${meta_html}</a></li>`;
		return `<li><div class="enk-dt-row">${cells}${meta_html}</div></li>`;
	}).join("");
	return $(`<div class="enk-dt" style="--enk-dt-cols: ${template}" role="group" aria-label="${esc(label)}">
		<div class="enk-dt-head" aria-hidden="true">${head}</div>
		<ul class="enk-dt-rows">${body}</ul>
	</div>`);
}

// Statusetikett med Frappes indikatorfarger.
export function pill(label, color = "gray") {
	return `<span class="indicator-pill ${color} enk-status">${esc(label)}</span>`;
}

// frappe.call som løfte. Feil vises av Frappe selv (msgprint), så avvisningen trenger ikke melding.
export function call(method, args = {}, options = {}) {
	return new Promise((resolve, reject) => frappe.call({
		method,
		args,
		type: options.post ? "POST" : "GET",
		freeze: options.freeze || false,
		freeze_message: options.freeze_message,
		callback: (response) => resolve(response.message),
		error: reject,
	}));
}

// Dato åååå-mm-dd for en Date, i lokal tid.
export function iso_date(date) {
	return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
