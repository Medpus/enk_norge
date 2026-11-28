// Delt hjelpekode for de administrative sidene: bank, MVA, årsoppgjør og foretak.
import { field } from "../forms.js";
import { next_id, page_header } from "../components.js";
import { esc, format_nok, num } from "../format.js";

// Årsoppgjørsmotoren støtter bare ett inntektsår (SUPPORTED_INCOME_YEAR i year_end.py).
export const INCOME_YEAR = 2026;

// frappe.call som løfte. Serverfeil vises av Frappe selv, og løftet avvises.
export function call(method, args = {}, options = {}) {
	return new Promise((resolve, reject) => {
		frappe.call({
			method,
			args,
			type: options.type || "POST",
			freeze: options.freeze !== false,
			freeze_message: options.message,
			callback: (response) => resolve(response.message),
			error: (error) => reject(error || new Error(method)),
		});
	});
}

// Laster opp en privat fil. extra kan knytte filen til et dokument ({ doctype, docname }).
export async function upload_private(file, extra = {}) {
	const form = new FormData();
	form.append("file", file, file.name);
	form.append("is_private", "1");
	for (const [key, value] of Object.entries(extra)) form.append(key, value);
	const response = await fetch("/api/method/upload_file", {
		method: "POST",
		headers: { "X-Frappe-CSRF-Token": frappe.csrf_token, Accept: "application/json" },
		body: form,
	});
	if (!response.ok) throw new Error(response.statusText);
	return (await response.json()).message;
}

// Opplastingsknapp med filnavn. Filen lastes opp som privat med en gang den er valgt.
// Samme API som field(): el, get() (opplastet fil eller null), valid(), set_error(), clear_error().
export function file_field({ label, help = "", required = false, accept = "", button = __("Velg fil") }) {
	const id = next_id("enk-file");
	const el = $(`<div class="enk-field enk-field-file">
		<label for="${id}">${esc(label)}${required ? ` <span class="enk-required" aria-hidden="true">*</span>` : ""}</label>
		<div class="enk-file-control">
			<label class="btn btn-default btn-sm enk-upload">${esc(button)}<input type="file" id="${id}" ${accept ? `accept="${esc(accept)}"` : ""} ${required ? 'aria-required="true"' : ""}></label>
			<span class="enk-file-name enk-muted" role="status">${esc(__("Ingen fil valgt"))}</span>
		</div>
		${help ? `<p class="enk-help">${esc(help)}</p>` : ""}
		<p class="enk-error" role="alert" hidden></p>
	</div>`);
	const input = el.find("input");
	const name = el.find(".enk-file-name");
	let uploaded = null;
	let busy = false;
	const api = {
		el,
		get: () => uploaded,
		busy: () => busy,
		set_error(text) {
			el.addClass("has-error");
			el.find(".enk-error").text(text).prop("hidden", false);
		},
		clear_error() {
			el.removeClass("has-error");
			el.find(".enk-error").text("").prop("hidden", true);
		},
		valid() {
			api.clear_error();
			if (busy) {
				api.set_error(__("Vent til filen er lastet opp."));
				return false;
			}
			if (required && !uploaded) {
				api.set_error(__("Velg en fil."));
				return false;
			}
			return true;
		},
		focus() {
			input.trigger("focus");
			return api;
		},
	};
	input.on("change", async (event) => {
		const file = event.target.files?.[0];
		uploaded = null;
		api.clear_error();
		if (!file) {
			name.text(__("Ingen fil valgt"));
			return;
		}
		busy = true;
		name.text(__("Laster opp {0}", [file.name]));
		try {
			uploaded = await upload_private(file);
			name.text(file.name);
		} catch (error) {
			name.text(__("Ingen fil valgt"));
			api.set_error(__("Opplastingen feilet. Prøv igjen."));
			input.val("");
		} finally {
			busy = false;
		}
	});
	return api;
}

// Forklaring eller advarsel i en rolig flate. tone: "" | "warn".
export function note({ title = "", text = "", tone = "" }) {
	return $(`<div class="enk-note ${tone ? `is-${tone}` : ""}">
		${title ? `<strong>${esc(title)}</strong>` : ""}
		${text ? `<p>${esc(text)}</p>` : ""}
	</div>`);
}

// Tabell som blir to linjer per rad på mobil. columns: [{ label, align: "end", primary }].
// rows: [[celle]] eller [{ cells, class }], der celle er tekst (escapes) eller { html }.
// pair: tabell med to kolonner (post og beløp), som beholder én linje på mobil.
export function data_table({ columns, rows, caption = "", pair = false }) {
	const cell = (value) => (value && typeof value === "object" && "html" in value ? value.html : esc(value));
	const body = rows.map((row) => {
		const cells = Array.isArray(row) ? row : row.cells;
		return `<tr class="${esc(Array.isArray(row) ? "" : row.class || "")}">${cells.map((value, index) => `<td data-label="${esc(columns[index].label)}" class="${columns[index].align === "end" ? "is-amount" : ""} ${columns[index].primary ? "is-primary" : ""}">${cell(value)}</td>`).join("")}</tr>`;
	}).join("");
	return $(`<div class="enk-surface enk-dt-wrap"><table class="enk-dt ${pair ? "is-pair" : ""}">
		${caption ? `<caption class="enk-sr">${esc(caption)}</caption>` : ""}
		<thead><tr>${columns.map((column) => `<th scope="col" class="${column.align === "end" ? "is-amount" : ""}">${esc(column.label)}</th>`).join("")}</tr></thead>
		<tbody>${body}</tbody>
	</table></div>`);
}

// Side med smal kolonne for skjema. Gir { form, header }, der header er sidehodet.
export function form_page(app, { title, subtitle = "", back }) {
	const header = page_header({ title, subtitle, back });
	const page = $(`<div class="enk-admin-page"></div>`);
	app.body.append(header, page);
	return page;
}

// Liste over referanser til bokførte bilag, for eksempel fakturaene i et Stripe-oppgjør.
// kinds: [{ key: doctype, label, filters }]. Gir { el, rows(), total(), names() }.
// rows(): [{ doctype?, name, amount }] med beløp som tekst med to desimaler.
export function reference_list({ kinds, amount_label, empty, add_label = __("Legg til"), with_doctype = false, prefill = false, is_taken = () => false, onchange = null }) {
	const items = [];
	const el = $(`<div class="enk-refs">
		<div class="enk-refs-add">
			<div class="enk-refs-kind"></div>
			<div class="enk-refs-link"></div>
			<div class="enk-refs-amount"></div>
			<button type="button" class="btn btn-default btn-sm enk-refs-button">${esc(add_label)}</button>
		</div>
		<ul class="enk-refs-list" aria-live="polite"></ul>
		<p class="enk-help enk-refs-empty"></p>
	</div>`);
	let kind = kinds[0];
	let link = null;
	const kind_select = kinds.length > 1
		? field({ type: "select", name: "kind", label: __("Dokumenttype"), options: kinds.map((item) => ({ value: item.key, label: item.label })) })
		: null;
	if (kind_select) el.find(".enk-refs-kind").append(kind_select.el);
	else el.find(".enk-refs-kind").remove();
	const amount = field({ type: "amount", name: "ref_amount", label: amount_label });
	el.find(".enk-refs-amount").append(amount.el);

	const make_link = () => {
		link = field({ type: "link", name: "ref_name", label: kind.label, doctype: kind.key, filters: kind.filters });
		el.find(".enk-refs-link").empty().append(link.el);
		if (prefill) {
			link.onchange(async (value) => {
				if (!value || amount.get()) return;
				const total_field = kind.key === "Journal Entry" ? "total_debit" : "grand_total";
				const total = await frappe.db.get_value(kind.key, value, total_field);
				const grand = Number(total.message?.[total_field]);
				if (Number.isFinite(grand) && !amount.get()) amount.set(Math.abs(grand));
			});
		}
	};
	make_link();
	kind_select?.onchange((value) => {
		kind = kinds.find((item) => item.key === value);
		make_link();
	});

	const draw = (notify = true) => {
		const list = el.find(".enk-refs-list").empty();
		for (const [index, item] of items.entries()) {
			const label = with_doctype ? `${kinds.find((entry) => entry.key === item.doctype)?.label || item.doctype} ${item.name}` : item.name;
			$(`<li><span>${esc(label)}</span><strong class="is-amount">${esc(format_nok(item.amount))}</strong>
				<button type="button" class="btn btn-xs btn-default" aria-label="${esc(__("Fjern {0}", [item.name]))}">${frappe.utils.icon("close", "xs")}</button></li>`)
				.appendTo(list).find("button").on("click", () => {
					items.splice(index, 1);
					draw();
				});
		}
		el.find(".enk-refs-empty").text(items.length ? "" : empty).prop("hidden", Boolean(items.length));
		if (notify) onchange?.();
	};
	el.find(".enk-refs-button").on("click", () => {
		link.clear_error();
		amount.clear_error();
		const name = link.get();
		const value = amount.get();
		if (!name) return link.set_error(__("Velg bilaget."));
		if (!(value > 0)) return amount.set_error(__("Skriv et beløp større enn null."));
		if (items.some((item) => item.name === name && (item.doctype || kind.key) === kind.key) || is_taken(name)) {
			return link.set_error(__("Bilaget er allerede lagt til."));
		}
		items.push({ ...(with_doctype ? { doctype: kind.key } : {}), name, amount: value.toFixed(2) });
		link.set("");
		amount.set("");
		draw();
	});
	draw(false);
	return {
		el,
		rows: () => items.map((item) => ({ ...item })),
		names: () => items.map((item) => item.name),
		total: () => items.reduce((sum, item) => sum + num(item.amount), 0),
	};
}

// Henter alle rader fra en Frappe-liste. Vanlige brukere kan lese disse doctypene direkte.
export async function get_list(doctype, { filters = {}, fields = ["name"], order_by = "modified desc", limit = 200 } = {}) {
	const response = await frappe.call({
		method: "frappe.client.get_list",
		args: { doctype, filters, fields, order_by, limit_page_length: limit },
	});
	return response.message || [];
}

// Henter en fil fra serveren og lar nettleseren lagre den. Feil vises ved siden av knappen.
export async function download_file(url, filename) {
	const response = await fetch(url, { credentials: "same-origin", headers: { Accept: "*/*" } });
	if (!response.ok) {
		let message = __("Kunne ikke lage filen.");
		try {
			const body = await response.json();
			const raw = body._server_messages ? JSON.parse(JSON.parse(body._server_messages)[0]).message : body.exception || "";
			message = String(raw).replace(/<[^>]*>/g, "").replace(/^[\w.]+Error: /, "") || message;
		} catch (error) {
			// Svaret var ikke JSON. Den generelle meldingen holder.
		}
		throw new Error(message);
	}
	const blob = await response.blob();
	const disposition = response.headers.get("content-disposition") || "";
	const match = disposition.match(/filename="?([^";]+)"?/);
	const link = document.createElement("a");
	link.href = URL.createObjectURL(blob);
	link.download = match ? match[1] : filename;
	document.body.appendChild(link);
	link.click();
	link.remove();
	setTimeout(() => URL.revokeObjectURL(link.href), 1000);
	return link.download;
}
