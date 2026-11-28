// Skjemaprimitiver for fulle sider: felt med etikett, hjelpetekst og feil, dato som tekstfelt,
// beløpsfelt, valg, Link-felt, linjeredigerer for fakturaer og klebrig bunnlinje.
import { next_id } from "./components.js";
import { esc, format_nb_date, format_nok, format_plain, parse_nb_date, two_decimals } from "./format.js";

// Godta både 1 200,50 og 1200.50. Gir NaN når teksten ikke er et tall, og null når den er tom.
export function parse_amount(value) {
	const text = String(value ?? "").replace(/\s/g, "");
	if (!text) return null;
	const normalized = text.includes(",") ? text.replace(/\./g, "").replace(",", ".") : text;
	return Number(normalized);
}

// Ett felt. type: text | textarea | select | amount | date | check | link.
// Felles API: el, get(), set(verdi), set_error(tekst), clear_error(), valid(), focus(), onchange(fn).
// - date: get() gir åååå-mm-dd, "" når tomt og null når teksten ikke er en dato.
//   Frappes datovelger brukes ikke, den kan låse siden (se CLAUDE.md).
// - amount: get() gir tall, null når tomt og NaN når teksten ikke er et tall. Verdier fra API-et
//   er tekst med punktum og gjøres om med Number() i set().
// - link: Frappes Link-felt. on_new åpner «+ Ny» i listen; uten den skjules valget om å opprette.
export function field({ type = "text", name, label, help = "", required = false, value = "", placeholder = "", options = [], doctype = "", filters = null, on_new = null, rows = 3, onchange = null }) {
	const id = next_id(`enk-f-${name || type}`);
	const help_id = `${id}-help`;
	const error_id = `${id}-error`;
	const el = $(`<div class="enk-field enk-field-${type}">
		${type === "check" ? "" : `<label for="${id}">${esc(label)}${required ? ` <span class="enk-required" aria-hidden="true">*</span>` : ""}</label>`}
		<div class="enk-field-control"></div>
		${help ? `<p class="enk-help" id="${help_id}">${esc(help)}</p>` : ""}
		<p class="enk-error" id="${error_id}" role="alert" hidden></p>
	</div>`);
	const control = el.find(".enk-field-control");
	const listeners = onchange ? [onchange] : [];
	const notify = () => listeners.forEach((fn) => fn(api.get()));
	let input;
	let link_control = null;
	if (type === "textarea") {
		input = $(`<textarea id="${id}" class="form-control" rows="${rows}"></textarea>`);
	} else if (type === "select") {
		input = $(`<select id="${id}" class="form-control">${options.map((option) => `<option value="${esc(option.value)}">${esc(option.label)}</option>`).join("")}</select>`);
	} else if (type === "check") {
		input = $(`<input id="${id}" type="checkbox">`);
		control.append($(`<label class="enk-check" for="${id}"></label>`).append(input).append(`<span>${esc(label)}</span>`));
	} else if (type === "link") {
		link_control = frappe.ui.form.make_control({
			parent: control,
			df: { fieldtype: "Link", options: doctype, fieldname: name || id, label, only_select: on_new ? 0 : 1, placeholder, get_query: filters ? () => ({ filters }) : undefined },
			render_input: true,
		});
		if (on_new) link_control.new_doc = () => on_new(link_control.get_label_value?.() || "", (created) => link_control.set_value(created));
		link_control.$wrapper.find(".control-label, .help-box, .clearfix").remove();
		input = link_control.$input;
		input.attr("id", id);
	} else {
		input = $(`<input id="${id}" class="form-control" type="text" autocomplete="off">`);
		if (type === "amount") input.attr({ inputmode: "decimal", placeholder: placeholder || "0" }).addClass("is-amount");
		if (type === "date") input.attr({ inputmode: "decimal", placeholder: "dd.mm.åååå" });
	}
	if (type !== "link" && type !== "check") control.append(input);
	if (type !== "link" && placeholder && type !== "amount" && type !== "date") input.attr("placeholder", placeholder);
	if (required) input.attr("aria-required", "true");
	input.attr("aria-describedby", [help ? help_id : "", error_id].filter(Boolean).join(" "));
	if (name) input.attr("name", name);

	const api = {
		el,
		input,
		get() {
			if (type === "check") return input.prop("checked") ? 1 : 0;
			if (type === "link") return link_control.get_value() || "";
			if (type === "amount") return parse_amount(input.val());
			if (type === "date") return parse_nb_date(input.val());
			return String(input.val() ?? "").trim();
		},
		set(next) {
			if (type === "check") input.prop("checked", Boolean(Number(next)));
			else if (type === "link") link_control.set_value(next || "");
			else if (type === "amount") input.val(next === "" || next === null || next === undefined ? "" : format_plain(Number(next)));
			else if (type === "date") input.val(format_nb_date(next));
			else input.val(next ?? "");
			return api;
		},
		set_error(text) {
			el.addClass("has-error");
			input.attr("aria-invalid", "true");
			el.find(".enk-error").text(text).prop("hidden", false);
		},
		clear_error() {
			el.removeClass("has-error");
			input.removeAttr("aria-invalid");
			el.find(".enk-error").text("").prop("hidden", true);
		},
		// Kontrollerer feltet og viser feilen ved det. Gir true når alt er i orden.
		valid() {
			api.clear_error();
			const current = api.get();
			const empty = type === "link" ? !current : String(input.val() ?? "").trim() === "";
			if (required && type !== "check" && empty) {
				api.set_error(__("Fyll ut {0}.", [label.toLowerCase()]));
				return false;
			}
			if (type === "date" && current === null) {
				api.set_error(__("Skriv datoen som dd.mm.åååå, for eksempel 02.10.2026."));
				return false;
			}
			if (type === "amount" && Number.isNaN(current)) {
				api.set_error(__("Skriv beløpet som et tall, for eksempel 1200,50."));
				return false;
			}
			return true;
		},
		focus() {
			input.trigger("focus");
			return api;
		},
		onchange(fn) {
			listeners.push(fn);
			return api;
		},
	};
	if (value !== "" && value !== null && value !== undefined) api.set(value);
	if (type === "date") {
		input.on("blur", () => {
			if (api.get()) input.val(format_nb_date(api.get()));
			if (input.val().trim()) api.valid();
		});
	}
	if (type === "link") link_control.df.change = notify;
	else input.on(type === "select" || type === "check" ? "change" : "input", () => {
		if (el.hasClass("has-error")) api.clear_error();
		notify();
	});
	return api;
}

// En gruppe felt under en overskrift. Gir { el, body } der body tar imot feltene.
export function form_section({ title = "", text = "" } = {}) {
	const el = $(`<section class="enk-form-section">
		${title ? `<h2>${esc(title)}</h2>` : ""}
		${text ? `<p class="enk-section-text">${esc(text)}</p>` : ""}
		<div class="enk-form-grid"></div>
	</section>`);
	return { el, body: el.find(".enk-form-grid") };
}

// Klebrig bunnlinje i skjema. actions: [{ label, primary, onclick }]. Gir { el, set_busy(bool) }.
export function form_footer({ actions, note = "" }) {
	const el = $(`<footer class="enk-form-footer"><div class="enk-form-footer-note">${note ? esc(note) : ""}</div><div class="enk-form-footer-actions"></div></footer>`);
	for (const action of actions) {
		$(`<button type="button" class="btn ${action.primary ? "btn-primary" : "btn-default"}">${esc(action.label)}</button>`)
			.on("click", action.onclick)
			.appendTo(el.find(".enk-form-footer-actions"));
	}
	return {
		el,
		set_note(text) {
			el.find(".enk-form-footer-note").text(text || "");
		},
		set_busy(busy) {
			el.find("button").prop("disabled", busy);
		},
	};
}

// Fakturalinjer. Frappes tabellfelt blir for trangt på mobil, så vi tegner linjene selv.
// registered: () => boolean, gir om foretaket er MVA-registrert (25 % MVA vises da i summen).
// on_change: kalles med { net, vat, gross } hver gang noe endres.
export class InvoiceLines {
	constructor(wrapper, registered, on_change) {
		this.wrapper = wrapper;
		this.registered = registered;
		this.on_change = on_change;
		this.wrapper.html(`<div class="enk-lines-editor">
			<div class="enk-lines-head" aria-hidden="true"><span>${__("Beskrivelse")}</span><span>${__("Antall")}</span><span>${__("Pris")}</span><span>${__("Beløp")}</span><span></span></div>
			<div class="enk-lines-rows"></div>
			<button type="button" class="btn btn-default btn-sm enk-lines-add">${__("Legg til linje")}</button>
			<div class="enk-lines-total" aria-live="polite"></div>
		</div>`);
		this.rows = this.wrapper.find(".enk-lines-rows");
		this.wrapper.find(".enk-lines-add").on("click", () => this.add(true));
		this.add(false);
	}

	add(focus) {
		const row = $(`<div class="enk-line">
			<textarea class="form-control enk-line-desc" rows="1" placeholder="${__("Hva er levert?")}" aria-label="${__("Beskrivelse")}"></textarea>
			<input class="form-control enk-line-qty" inputmode="decimal" value="1" aria-label="${__("Antall")}">
			<input class="form-control enk-line-rate" inputmode="decimal" placeholder="0" aria-label="${__("Pris per enhet")}">
			<span class="enk-line-sum" aria-label="${__("Beløp")}"></span>
			<button type="button" class="btn btn-xs btn-default enk-line-remove" aria-label="${__("Fjern linjen")}">${frappe.utils.icon("close", "xs")}</button>
		</div>`);
		row.find("input, textarea").on("input", () => this.update());
		row.find(".enk-line-desc").on("input", (event) => {
			event.target.style.height = "auto";
			event.target.style.height = `${event.target.scrollHeight}px`;
		});
		row.find(".enk-line-remove").on("click", () => {
			if (this.rows.children().length > 1) row.remove();
			else row.find("textarea, .enk-line-rate").val("");
			this.update();
		});
		this.rows.append(row);
		this.update();
		if (focus) row.find(".enk-line-desc").trigger("focus");
	}

	parse(value) {
		const parsed = parse_amount(value);
		return parsed === null ? NaN : parsed;
	}

	totals() {
		let net = 0;
		this.rows.children().each((_, el) => {
			const row = $(el);
			const amount = this.parse(row.find(".enk-line-qty").val()) * this.parse(row.find(".enk-line-rate").val());
			if (Number.isFinite(amount)) net += amount;
		});
		const vat = this.registered() ? net * 0.25 : 0;
		return { net, vat, gross: net + vat };
	}

	update() {
		this.rows.children().each((_, el) => {
			const row = $(el);
			const amount = this.parse(row.find(".enk-line-qty").val()) * this.parse(row.find(".enk-line-rate").val());
			row.find(".enk-line-sum").text(Number.isFinite(amount) ? format_nok(amount) : "");
		});
		const { net, gross } = this.totals();
		this.wrapper.find(".enk-lines-total").html(this.registered()
			? `<span>${__("Sum eks. MVA")}</span><strong>${format_nok(net)}</strong><span>${__("Med 25 % MVA")}</span><strong>${format_nok(gross)}</strong>`
			: `<span>${__("Å betale")}</span><strong>${format_nok(net)}</strong>`);
		this.on_change?.({ net, vat: gross - net, gross });
	}

	fill(items = []) {
		this.rows.empty();
		for (const item of items) {
			this.add(false);
			const row = this.rows.children().last();
			row.find(".enk-line-desc").val(item.description || "");
			row.find(".enk-line-qty").val(format_plain(item.quantity));
			row.find(".enk-line-rate").val(format_plain(item.unit_price));
		}
		if (!items.length) this.add(false);
		this.update();
	}

	values() {
		const items = [];
		let error = "";
		this.rows.children().each((_, el) => {
			const row = $(el);
			const description = row.find(".enk-line-desc").val().trim();
			const quantity = this.parse(row.find(".enk-line-qty").val());
			const rate = this.parse(row.find(".enk-line-rate").val());
			if (!description && !row.find(".enk-line-rate").val()) return;
			if (!description) error = __("Hver linje må ha en beskrivelse.");
			else if (!(quantity > 0) || !(rate > 0)) error = __("Oppgi antall og pris større enn null på linjen «{0}».", [frappe.utils.escape_html(description)]);
			else if (!two_decimals(quantity) || !two_decimals(rate)) error = __("Antall og pris kan ha høyst to desimaler.");
			items.push({ description, quantity: quantity.toFixed(2), unit_price: rate.toFixed(2) });
		});
		if (!error && !items.length) error = __("Legg inn minst én linje.");
		if (error) {
			frappe.msgprint(error);
			return null;
		}
		return items;
	}
}
