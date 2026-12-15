// Skjemaprimitiver for fulle sider: felt med etikett, hjelpetekst og feil, dato som tekstfelt,
// beløpsfelt, valg, Link-felt, linjeredigerer for fakturaer og klebrig bunnlinje.
import { next_id } from "./components.js";
import { esc, format_money, format_nb_date, format_plain, num, parse_nb_date, two_decimals } from "./format.js";

// Godta både 1 200,50 og 1200.50. Gir NaN når teksten ikke er et tall, og null når den er tom.
export function parse_amount(value) {
	const text = String(value ?? "").replace(/\s/g, "");
	if (!text) return null;
	const normalized = text.includes(",") ? text.replace(/\./g, "").replace(",", ".") : text;
	return Number(normalized);
}

const LINK_NOUNS = () => ({ Customer: __("kunde"), Supplier: __("leverandør"), Project: __("prosjekt"), Item: __("produkt") });

// Ett felt. type: text | textarea | select | amount | date | check | link.
// Felles API: el, get(), set(verdi), set_error(tekst), clear_error(), valid(), focus(), onchange(fn).
// - date: get() gir åååå-mm-dd, "" når tomt og null når teksten ikke er en dato.
//   Frappes datovelger brukes ikke, den kan låse siden (se CLAUDE.md).
// - amount: get() gir tall, null når tomt og NaN når teksten ikke er et tall. Verdier fra API-et
//   er tekst med punktum og gjøres om med Number() i set().
// - link: Frappes Link-felt. on_new(tekst, ferdig) åpner «+ Ny» i listen; uten den skjules valget om å opprette.
//   filters kan være et objekt eller en funksjon som gir filtre. Linkkontrollen ligger på api.link_control.
// - show(true/false) skjuler eller viser hele feltet. check_fields() hopper over skjulte felt.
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
		// Link-felt uten plassholder ser ut som et tomt grått felt, så de får alltid en.
		placeholder = placeholder || `${on_new ? __("Velg eller opprett") : __("Velg")} ${LINK_NOUNS()[doctype] || __("verdi")}`;
		link_control = frappe.ui.form.make_control({
			parent: control,
			df: { fieldtype: "Link", options: doctype, fieldname: name || id, label, only_select: on_new ? 0 : 1, placeholder, get_query: filters ? () => ({ filters: typeof filters === "function" ? filters() : filters }) : undefined },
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
		link_control,
		show(on) {
			el.prop("hidden", !on);
			return api;
		},
		visible() {
			return !el.closest("[hidden]").length;
		},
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
				api.set_error(__("Dette feltet må fylles ut."));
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
			// Fokus fra koden skal ikke åpne forslagslisten, den dekker feilmeldingene.
			// Frappe åpner den først når søket er ferdig, så vi lukker den første gang den åpnes.
			if (link_control?.awesomplete) {
				const close = () => link_control.awesomplete.close();
				input.one("awesomplete-open", close);
				setTimeout(() => input.off("awesomplete-open", close), 2000);
			}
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

// Sammenleggbar seksjon for det som sjelden trengs. Gir { el, body, open() }.
// Felt i en lukket seksjon valideres likevel (check_fields åpner seksjonen ved feil).
export function advanced({ title, text = "", open = false }) {
	const el = $(`<details class="enk-advanced">
		<summary>${esc(title)}</summary>
		${text ? `<p class="enk-section-text">${esc(text)}</p>` : ""}
		<div class="enk-form-grid"></div>
	</details>`);
	el.prop("open", open);
	return { el, body: el.find(".enk-form-grid"), open: () => el.prop("open", true) };
}

// Kontrollerer alle synlige felt, viser feilene ved feltene og flytter fokus til det første.
export function check_fields(fields) {
	let first = null;
	for (const item of fields) {
		if (!item.visible() || item.valid()) continue;
		first = first || item;
	}
	if (!first) return true;
	first.el.closest("details").prop("open", true);
	first.focus();
	first.el[0].scrollIntoView({ block: "center", behavior: "smooth" });
	return false;
}

// Fil som lastes opp privat med en gang den velges. get() gir { name, file_url, file_name } eller null.
// Bruk set_existing({ file_url, file_name }) for en fil som alt ligger på kladden.
export function file_picker({ label, help = "", accept = "image/*,application/pdf", required = false }) {
	const id = next_id("enk-file");
	const el = $(`<div class="enk-field enk-field-file">
		<label for="${id}">${esc(label)}${required ? ` <span class="enk-required" aria-hidden="true">*</span>` : ""}</label>
		<div class="enk-file">
			<span class="enk-file-name enk-muted">${esc(__("Ingen fil valgt"))}</span>
			<label class="btn btn-default btn-sm enk-file-pick">${esc(__("Velg fil"))}<input type="file" id="${id}" accept="${esc(accept)}"></label>
		</div>
		${help ? `<p class="enk-help">${esc(help)}</p>` : ""}
		<p class="enk-error" role="alert" hidden></p>
	</div>`);
	let file = null;
	let existing = null;
	const name = el.find(".enk-file-name");
	const draw = (text) => name.text(text || __("Ingen fil valgt")).toggleClass("enk-muted", !text);
	const api = {
		el,
		visible: () => !el.closest("[hidden]").length,
		show(on) {
			el.prop("hidden", !on);
			return api;
		},
		set_error(text) {
			el.addClass("has-error");
			el.find(".enk-error").text(text).prop("hidden", false);
		},
		clear_error() {
			el.removeClass("has-error");
			el.find(".enk-error").text("").prop("hidden", true);
		},
		focus() {
			el.find("input").trigger("focus");
		},
		set_existing(value) {
			existing = value;
			file = null;
			draw(value?.file_name || value?.file_url?.split("/").pop());
		},
		valid() {
			api.clear_error();
			if (required && !file && !existing) {
				api.set_error(__("Velg {0}.", [label.toLowerCase()]));
				return false;
			}
			return true;
		},
		// Navnet på den private File-posten, også for en fil som alt lå på kladden.
		async get() {
			if (file) return file;
			if (!existing) return null;
			if (existing.name) return existing;
			const found = await frappe.db.get_value("File", { file_url: existing.file_url }, ["name", "is_private", "file_name"]);
			if (!found.message?.name || !found.message.is_private) {
				api.set_error(__("Last opp filen på nytt som privat fil."));
				return null;
			}
			existing = { name: found.message.name, file_url: existing.file_url, file_name: found.message.file_name };
			return existing;
		},
	};
	el.find("input").on("change", async (event) => {
		const picked = event.target.files?.[0];
		if (!picked) return;
		api.clear_error();
		if (picked.size > 10 * 1024 * 1024) {
			api.set_error(__("Filen er større enn 10 MB. Velg en mindre fil."));
			return;
		}
		draw(__("Laster opp {0}", [picked.name]));
		try {
			file = await upload_private(picked);
			existing = null;
			draw(file.file_name);
		} catch (error) {
			file = null;
			draw(existing?.file_name);
			api.set_error(__("Opplastingen feilet. Prøv igjen, eller velg en annen fil."));
		}
	});
	return api;
}

// Laster en fil opp som privat. Med doctype og docname knyttes den til bilaget.
export async function upload_private(picked, doctype = "", docname = "") {
	const form = new FormData();
	form.append("file", picked, picked.name);
	form.append("is_private", "1");
	form.append("folder", "Home/Attachments");
	if (doctype && docname) {
		form.append("doctype", doctype);
		form.append("docname", docname);
	}
	const response = await fetch("/api/method/upload_file", {
		method: "POST",
		headers: { "X-Frappe-CSRF-Token": frappe.csrf_token, Accept: "application/json" },
		body: form,
	});
	if (!response.ok) throw new Error(response.statusText);
	return (await response.json()).message;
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
// options.products: () => Promise<[{ item_code, name, description, price, interval }]> gir produktlisten til «Legg til fra produkter».
// options.on_product(product) kalles når en linje fylles fra et produkt. Linjen husker produktet i values().
// options.save_product({ description, unit_price }, ferdig(produkt)) lar brukeren lagre en linje som produkt.
// options.optional: tomme linjer er lov, og values() gir da en tom liste.
// set_context({ rate, currency }) bytter MVA-sats (prosent) og valuta i summen.
export class InvoiceLines {
	constructor(wrapper, registered, on_change, options = {}) {
		this.wrapper = wrapper;
		this.registered = registered;
		this.on_change = on_change;
		this.options = options;
		this.rate = null;
		this.currency = "NOK";
		this.products = [];
		this.wrapper.html(`<div class="enk-lines-editor">
			<div class="enk-lines-head" aria-hidden="true"><span>${__("Beskrivelse")}</span><span>${__("Antall")}</span><span>${__("Pris")}</span><span>${__("Beløp")}</span><span></span></div>
			<div class="enk-lines-rows"></div>
			<div class="enk-lines-actions">
				<button type="button" class="btn btn-default btn-sm enk-lines-add">${__("Legg til linje")}</button>
				<div class="dropdown enk-products" hidden>
					<button type="button" class="btn btn-default btn-sm" data-toggle="dropdown" aria-haspopup="true" aria-expanded="false">${__("Legg til fra produkter")} ${frappe.utils.icon("chevron-down", "xs")}</button>
					<div class="dropdown-menu enk-products-menu" role="menu"></div>
				</div>
			</div>
			<dl class="enk-lines-total" aria-live="polite"></dl>
		</div>`);
		this.rows = this.wrapper.find(".enk-lines-rows");
		this.wrapper.find(".enk-lines-add").on("click", () => this.add(true));
		this.add(false);
		if (options.products) this.load_products();
	}

	async load_products() {
		try {
			this.products = (await this.options.products()) || [];
		} catch (error) {
			this.products = [];
		}
		this.draw_products();
	}

	draw_products() {
		const holder = this.wrapper.find(".enk-products");
		holder.prop("hidden", !this.products.length);
		const menu = holder.find(".enk-products-menu").empty();
		this.products.forEach((product, index) => {
			$(`<button type="button" class="dropdown-item enk-product-item" role="menuitem" data-index="${index}">
				<span>${esc(product.name)}</span><span class="enk-muted">${esc(product.interval === "Month" ? __("{0} per måned", [format_money(product.price)]) : format_money(product.price))}</span></button>`).appendTo(menu);
		});
		menu.off("click").on("click", ".enk-product-item", (event) => this.use_product(this.products[Number($(event.currentTarget).attr("data-index"))]));
		this.rows.children().each((_, el) => this.refresh_row($(el)));
	}

	use_product(product) {
		let row = this.rows.children().last();
		if (row.find(".enk-line-desc").val().trim() || row.find(".enk-line-rate").val().trim()) {
			this.add(false);
			row = this.rows.children().last();
		}
		row.find(".enk-line-desc").val(product.description || product.name).trigger("input");
		row.find(".enk-line-rate").val(format_plain(num(product.price)));
		row.attr("data-product", product.item_code || "");
		this.update();
		row.find(".enk-line-qty").trigger("focus").trigger("select");
		this.options.on_product?.(product);
	}

	add(focus) {
		const row = $(`<div class="enk-line">
			<textarea class="form-control enk-line-desc" rows="1" placeholder="${__("Hva er levert?")}" aria-label="${__("Beskrivelse")}"></textarea>
			<div class="enk-line-cell"><span class="enk-line-label" aria-hidden="true">${__("Antall")}</span><input class="form-control enk-line-qty" inputmode="decimal" value="1" aria-label="${__("Antall")}"></div>
			<div class="enk-line-cell"><span class="enk-line-label" aria-hidden="true">${__("Pris")}</span><input class="form-control enk-line-rate" inputmode="decimal" placeholder="0" aria-label="${__("Pris per enhet")}"></div>
			<div class="enk-line-cell"><span class="enk-line-label" aria-hidden="true">${__("Beløp")}</span><span class="enk-line-sum" aria-label="${__("Beløp")}"></span></div>
			<button type="button" class="btn btn-xs btn-default enk-line-remove" aria-label="${__("Fjern linjen")}">${frappe.utils.icon("close", "sm")}</button>
			<div class="enk-line-extra" hidden><button type="button" class="btn btn-link btn-xs enk-line-save-product">${__("Lagre som produkt")}</button></div>
		</div>`);
		row.find("input, textarea").on("input", () => this.update());
		row.find(".enk-line-desc").on("input", (event) => {
			event.target.style.height = "auto";
			event.target.style.height = `${event.target.scrollHeight}px`;
		});
		row.find(".enk-line-remove").on("click", () => {
			if (this.rows.children().length > 1) row.remove();
			else row.removeAttr("data-product").find("textarea, .enk-line-rate").val("");
			this.update();
		});
		row.find(".enk-line-save-product").on("click", () => {
			const description = row.find(".enk-line-desc").val().trim();
			const price = this.parse(row.find(".enk-line-rate").val());
			this.options.save_product?.({ description, unit_price: price }, (product) => {
				row.attr("data-product", product.item_code || "");
				this.products.push(product);
				this.draw_products();
			});
		});
		this.rows.append(row);
		this.update();
		if (focus) row.find(".enk-line-desc").trigger("focus");
	}

	// Tilbyr «Lagre som produkt» når linjen har tekst og pris og ikke alt er et produkt.
	refresh_row(row) {
		const description = row.find(".enk-line-desc").val().trim();
		const price = this.parse(row.find(".enk-line-rate").val());
		const known = this.products.some((product) => (product.description || product.name) === description || product.name === description);
		row.find(".enk-line-extra").prop("hidden", !(this.options.save_product && description && price > 0 && !known));
	}

	set_context({ rate = null, currency = "NOK" } = {}) {
		this.rate = rate;
		this.currency = currency || "NOK";
		this.update();
	}

	vat_percent() {
		return this.rate !== null ? this.rate : this.registered() ? 25 : 0;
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
		const vat = net * this.vat_percent() / 100;
		return { net, vat, gross: net + vat };
	}

	update() {
		this.rows.children().each((_, el) => {
			const row = $(el);
			const amount = this.parse(row.find(".enk-line-qty").val()) * this.parse(row.find(".enk-line-rate").val());
			row.find(".enk-line-sum").text(Number.isFinite(amount) ? format_money(amount, this.currency) : "");
			this.refresh_row(row);
		});
		const { net, vat, gross } = this.totals();
		const percent = this.vat_percent();
		const money = (value) => esc(format_money(value, this.currency));
		this.wrapper.find(".enk-lines-total").html(percent
			? `<div><dt>${__("Sum eks. MVA")}</dt><dd>${money(net)}</dd></div><div><dt>${__("MVA {0} %", [percent])}</dt><dd>${money(vat)}</dd></div><div class="is-total"><dt>${__("Å betale")}</dt><dd>${money(gross)}</dd></div>`
			: `<div class="is-total"><dt>${__("Å betale")}</dt><dd>${money(net)}</dd></div>`);
		this.on_change?.({ net, vat, gross });
	}

	fill(items = []) {
		this.rows.empty();
		for (const item of items) {
			this.add(false);
			const row = this.rows.children().last();
			row.find(".enk-line-desc").val(item.description || "").trigger("input");
			row.find(".enk-line-qty").val(format_plain(item.quantity));
			row.find(".enk-line-rate").val(format_plain(item.unit_price));
			if (item.product) row.attr("data-product", item.product);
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
			items.push({ description, quantity: quantity.toFixed(2), unit_price: rate.toFixed(2), product: row.attr("data-product") || undefined });
		});
		if (!error && !items.length && !this.options.optional) error = __("Legg inn minst én linje.");
		if (error) {
			frappe.msgprint(error);
			return null;
		}
		return items;
	}
}
