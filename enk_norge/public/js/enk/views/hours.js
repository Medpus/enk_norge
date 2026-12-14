// Timer: hurtigføring øverst, faner for ufakturert, på fakturakladd og fakturert, gruppert per kunde.
import { document_href, esc, format_hours, format_money, num, status_label, user_date } from "../format.js";
import { error_state, filter_chip, page_header, skeleton_rows, state_block, tabs } from "../components.js";
import { advanced, check_fields, field, form_section, InvoiceLines } from "../forms.js";
import { due_buttons, has_projects, tax_fields, today } from "../editors/common.js";
import { log_row } from "../editors/hours_invoice.js";
import { open_panel } from "../editors/panel.js";
import { open_customer_panel } from "../editors/party.js";

const TABS = () => [
	{ key: "ufakturert", label: __("Ufakturert"), state: "unbilled" },
	{ key: "pa-fakturakladd", label: __("På fakturakladd"), state: "draft" },
	{ key: "fakturert", label: __("Fakturert"), state: "billed" },
];

const EMPTY = () => ({
	unbilled: { title: __("Ingen ufakturerte timer"), text: __("Før timer i feltene over. Timene samles per kunde til du fakturerer dem.") },
	draft: { title: __("Ingen timer på fakturakladder"), text: __("Når du trykker «Fakturer» på en kunde, havner timene på en fakturakladd og vises her til den er bokført.") },
	billed: { title: __("Ingen fakturerte timer ennå"), text: __("Timer på bokførte fakturaer vises her, med lenke til fakturaen.") },
});

const NOTE = () => ({
	draft: __("Timene ligger på en fakturakladd. Endrer du dem her, oppdateres kladden og beholder nummeret. Bokfør fakturaen fra bilaget."),
	billed: __("Fakturerte timer kan ikke endres her. Rett opp feil med en kreditnota på fakturaen, så blir timene ufakturerte igjen."),
});

export function render_hours(app) {
	const guard = app.guard();
	const company = app.company();
	const query = app.query();
	const state = { projects: false, tab: TABS().some((tab) => tab.key === query.get("fane")) ? query.get("fane") : "ufakturert", rows: [], rates: {}, project: query.get("prosjekt") || "" };

	app.body.append(page_header({ title: __("Timer"), subtitle: __("Før timene dine, og fakturer dem samlet per kunde.") }));
	const entry = quick_entry(app, company, state, async () => {
		if (state.tab !== "ufakturert") switch_tab("ufakturert");
		await load();
	});
	const tab_bar = tabs({
		items: TABS().map(({ key, label }) => ({ key, label })),
		active: state.tab,
		label: __("Timer"),
		onchange: (key) => {
			state.tab = key;
			app.set_query({ fane: key === "ufakturert" ? "" : key });
			draw();
		},
	});
	const chips = $(`<div class="enk-chips"></div>`);
	const draw_chip = () => {
		chips.empty();
		if (!state.project) return;
		chips.append(filter_chip(__("Prosjekt {0}", [state.project]), () => {
			state.project = "";
			app.set_query({ prosjekt: "" });
			draw_chip();
			load();
		}));
	};
	draw_chip();
	const panel = $(`<div class="enk-panel" role="tabpanel" id="${tab_bar.panel_id}"></div>`);
	app.body.append(entry.el, $(`<div class="enk-toolbar"></div>`).append(tab_bar.el), chips, panel);

	function switch_tab(key) {
		state.tab = key;
		tab_bar.set_active(key);
		app.set_query({ fane: key === "ufakturert" ? "" : key });
	}

	async function load() {
		if (!state.loaded) panel.html(skeleton_rows());
		try {
			const response = await frappe.call({ method: "enk_norge.hours.list_hours", args: { company, project: state.project || undefined } });
			if (!guard()) return;
			state.rows = response.message.rows || [];
			state.rates = response.message.rates || {};
			state.loaded = true;
			entry.set_rates(state.rates);
			draw();
		} catch (error) {
			if (guard()) panel.empty().append(error_state(load, __("Kunne ikke hente timene. Sjekk nettforbindelsen og prøv igjen.")));
		}
	}

	function draw() {
		const tab = TABS().find((item) => item.key === state.tab);
		tab_bar.set_counts(Object.fromEntries(TABS().map((item) => [item.key, state.rows.filter((row) => row.state === item.state).length])));
		panel.attr("aria-labelledby", tab_bar.labelled_by()).empty();
		const rows = state.rows.filter((row) => row.state === tab.state);
		if (!rows.length) {
			panel.append(state_block(EMPTY()[tab.state]));
			return;
		}
		if (tab.state !== "unbilled") panel.append(`<p class="enk-muted enk-hours-note">${esc(NOTE()[tab.state])}</p>`);
		const groups = new Map();
		for (const row of rows) {
			const key = `${row.customer}|${tab.state === "draft" ? row.invoice : tab.state === "unbilled" ? row.timesheet : ""}`;
			if (!groups.has(key)) groups.set(key, []);
			groups.get(key).push(row);
		}
		const ordered = [...groups.values()].sort((a, b) => a[0].customer_name.localeCompare(b[0].customer_name, "nb"));
		const repeated = new Set(ordered.map((group) => group[0].customer).filter((customer, index, all) => all.indexOf(customer) !== index));
		for (const group of ordered) panel.append(group_block(group, tab.state, repeated.has(group[0].customer)));
	}

	function group_block(group, row_state, split) {
		const first = group[0];
		const hours = group.reduce((sum, row) => sum + row.hours, 0);
		const amount = group.reduce((sum, row) => sum + num(row.amount), 0);
		const dates = group.map((row) => row.date).sort();
		const el = $(`<section class="enk-surface enk-hours-group" aria-label="${esc(first.customer_name)}">
			<header class="enk-hours-head">
				<div class="enk-hours-title"><h2>${esc(first.customer_name)}</h2>${split ? `<span class="enk-muted">${esc(user_date(dates[0]))} – ${esc(user_date(dates[dates.length - 1]))}</span>` : ""}</div>
				<div class="enk-hours-sum"><span>${esc(format_hours(hours))} ${esc(__("timer"))}</span><strong>${esc(format_money(amount))}</strong></div>
				<div class="enk-hours-go"></div>
			</header>
			<div class="enk-hours-head-row" aria-hidden="true"><span>${__("Dato")}</span><span>${__("Beskrivelse")}</span><span class="is-amount">${__("Timer")}</span><span class="is-amount">${__("Pris")}</span><span class="is-amount">${__("Beløp")}</span><span></span></div>
			<ul class="enk-hours-rows"></ul>
		</section>`);
		const go = el.find(".enk-hours-go");
		if (row_state === "unbilled") {
			$(`<button type="button" class="btn btn-primary btn-sm">${__("Fakturer")}</button>`).on("click", () => invoice_panel(app, company, first, hours, amount, load)).appendTo(go);
		} else if (row_state === "draft") {
			const invoice = first.invoice;
			go.append(`<a class="btn btn-default btn-sm" href="${esc(document_href("Sales Invoice", invoice))}" data-enk-document="${esc(JSON.stringify(["Sales Invoice", invoice]))}">${esc(__("Åpne kladden {0}", [invoice]))}</a>`);
		}
		const list = el.find(".enk-hours-rows");
		for (const row of group) list.append(row_item(row, row_state));
		return el;
	}

	function row_item(row, row_state) {
		const item = $(`<li class="enk-hours-row"></li>`);
		const view = () => {
			const invoice = row.invoice
				? `<a href="${esc(document_href("Sales Invoice", row.invoice))}" data-enk-document="${esc(JSON.stringify(["Sales Invoice", row.invoice]))}">${esc(row.invoice)}</a> ${status_label(row.invoice_status || (row_state === "draft" ? "draft" : "posted"))}`
				: "";
			item.empty().append(`<span class="enk-h-date">${esc(user_date(row.date))}</span>
				<span class="enk-h-desc">${esc(row.description || "")}${row.project ? ` <span class="enk-muted">· ${esc(row.project_name || row.project)}</span>` : ""}</span>
				<span class="enk-h-hours is-amount">${esc(format_hours(row.hours))} <small>${esc(__("t"))}</small></span>
				<span class="enk-h-rate is-amount">${esc(format_money(row.rate))}</span>
				<span class="enk-h-amount is-amount">${esc(format_money(row.amount))}</span>
				<span class="enk-h-actions"></span>`);
			const actions = item.find(".enk-h-actions");
			if (row_state === "billed") {
				actions.addClass("is-invoice").append(invoice);
				return;
			}
			if (row.locked) {
				// Kreditert time: den kan faktureres på nytt fra kundegruppen, men ikke endres.
				actions.append(`<span class="enk-muted small" title="${esc(__("Timen var på en faktura som er kreditert. Fakturer den på nytt, eller før en ny time hvis noe skal endres."))}">${__("Kreditert")}</span>`);
				return;
			}
			$(`<button type="button" class="btn btn-link btn-xs enk-h-edit" aria-label="${esc(__("Rediger timen {0}", [user_date(row.date)]))}">${__("Rediger")}</button>`).on("click", edit).appendTo(actions);
			$(`<button type="button" class="btn btn-link btn-xs enk-h-delete" aria-label="${esc(__("Slett timen {0}", [user_date(row.date)]))}">${__("Slett")}</button>`).on("click", remove).appendTo(actions);
		};
		const edit = () => {
			const editor = log_row({ date: row.date, description: row.description, hours: row.hours, rate: row.rate, project: row.project }, null, { company: state.projects ? company : null });
			const save = $(`<button type="button" class="btn btn-primary btn-xs">${__("Lagre")}</button>`).on("click", async () => {
				if (!editor.check()) return;
				save.prop("disabled", true);
				try {
					await frappe.call({
						method: "enk_norge.hours.update_hours",
						args: { data: { timesheet: row.timesheet, row: row.row, ...editor.values() } },
						freeze: true,
					});
					frappe.show_alert({ message: row_state === "draft" ? __("Timen er endret, og fakturakladden er oppdatert.") : __("Timen er endret."), indicator: "green" });
					await load();
				} catch (error) {
					save.prop("disabled", false);
				}
			});
			const cancel = $(`<button type="button" class="btn btn-default btn-xs">${__("Avbryt")}</button>`).on("click", view);
			editor.actions.append(save, cancel);
			item.empty().addClass("is-editing").append(editor.el);
			editor.fields[1].focus();
		};
		const remove = () => frappe.confirm(
			row_state === "draft"
				? __("Vil du fjerne timen? Den tas også ut av fakturakladden.")
				: __("Vil du slette timen? Dette kan ikke angres."),
			async () => {
				try {
					await frappe.call({ method: "enk_norge.hours.remove_hours", args: { timesheet: row.timesheet, row: row.row }, freeze: true });
					frappe.show_alert({ message: __("Timen er fjernet."), indicator: "green" });
					await load();
				} catch (error) {
					// Serveren har vist feilmeldingen.
				}
			},
		);
		view();
		return item;
	}

	has_projects(company).then((found) => {
		state.projects = found;
		entry.show_projects(found);
		if (state.loaded) draw();
	});
	load();
}

// Hurtigføring: dato, kunde, prosjekt, beskrivelse, timer og pris. Prisen fylles ut fra siste pris hos kunden.
function quick_entry(app, company, state, saved) {
	const date = field({ type: "date", name: "date", label: __("Dato"), required: true, value: today() });
	const customer = field({
		type: "link", name: "customer", label: __("Kunde"), required: true, doctype: "Customer",
		on_new: (text, done) => open_customer_panel((created) => done(created.customer), null, text ? { customer_name: text } : null),
	});
	const description = field({ name: "description", label: __("Hva jobbet du med?"), required: true });
	const hours = field({ type: "amount", name: "hours", label: __("Timer"), required: true });
	const rate = field({ type: "amount", name: "rate", label: __("Timepris"), required: true, placeholder: __("uten MVA") });
	const project = field({ type: "link", name: "project", label: __("Prosjekt"), doctype: "Project", filters: () => ({ company, status: ["!=", "Cancelled"] }) });
	let rates = {};
	let auto_rate = true;
	const fill_rate = () => {
		const known = rates[customer.get()];
		if (known && (auto_rate || !rate.get())) {
			// Samme visning som beløpene ellers på siden (1.300,00), parse_amount tåler den.
			rate.input.val(format_number(Number(known), null, 2));
			auto_rate = true;
		}
	};
	customer.onchange(fill_rate);
	rate.input.on("input", () => {
		auto_rate = false;
	});
	let busy = false;
	const submit = $(`<button type="button" class="btn btn-primary">${__("Før timer")}</button>`);
	const el = $(`<form class="enk-surface enk-quick-entry" aria-label="${esc(__("Før timer"))}" novalidate></form>`);
	// To linjer på PC: hvem og når, så hva og hvor mye. Rekkefølgen er også tab-rekkefølgen.
	date.el.addClass("enk-q-date");
	customer.el.addClass("enk-q-party");
	project.el.addClass("enk-q-party");
	description.el.addClass("enk-q-text");
	hours.el.addClass("enk-q-hours");
	rate.el.addClass("enk-q-rate");
	el.append(date.el, customer.el, project.el, `<span class="enk-quick-break"></span>`, description.el, hours.el, rate.el, $(`<div class="enk-quick-submit"></div>`).append(submit));
	hours.input.attr("placeholder", __("f.eks. 1,5"));
	const save = async () => {
		if (busy) return;
		if (!check_fields([date, customer, description, hours, rate, project])) return;
		if (!(hours.get() > 0 && hours.get() <= 24)) {
			hours.set_error(__("Oppgi timer mellom 0 og 24."));
			hours.focus();
			return;
		}
		if (!(rate.get() > 0)) {
			rate.set_error(__("Oppgi timeprisen uten MVA."));
			rate.focus();
			return;
		}
		busy = true;
		submit.prop("disabled", true);
		const entered = hours.get();
		try {
			const response = await frappe.call({
				method: "enk_norge.hours.log_hours",
				args: { data: { company, customer: customer.get(), date: date.get(), hours: hours.get(), rate: rate.get(), description: description.get(), project: project.get() || undefined } },
			});
			frappe.show_alert({ message: __("{0} t lagret. Totalt {1} t ufakturert for {2}.", [format_hours(entered), format_hours(response.message.hours), frappe.utils.escape_html(response.message.customer_name)]), indicator: "green" });
			hours.set("");
			description.set("");
			await saved();
			description.focus();
		} catch (error) {
			// Serveren har vist feilmeldingen.
		} finally {
			busy = false;
			submit.prop("disabled", false);
		}
	};
	submit.on("click", save);
	el.on("submit", (event) => {
		event.preventDefault();
		save();
	});
	el.on("keydown", "input:not([role=combobox])", (event) => {
		if (event.key === "Enter") {
			event.preventDefault();
			save();
		}
	});
	project.show(false);
	return { el, show_projects: (on) => project.show(on), set_rates: (value) => { rates = value; fill_rate(); } };
}

// Panel for «Fakturer»: lager en fakturakladd av kundens ufakturerte timer.
async function invoice_panel(app, company, first, hours, amount, done) {
	const dash = await app.load_dashboard();
	const registered = Boolean(dash.vat_registered);
	open_panel({
		title: __("Fakturer timer for {0}", [first.customer_name]),
		submit_label: __("Lag fakturakladd"),
		size: "large",
		build(body) {
			const text = field({ type: "textarea", name: "delivery_description", label: __("Tekst på fakturaen"), required: true, rows: 2, value: __("Konsulenttimer") });
			const posting = field({ type: "date", name: "posting_date", label: __("Fakturadato"), required: true, value: today() });
			const reference = field({ name: "customer_reference", label: __("Kundens referanse"), help: __("«Deres ref.» Påkrevd når fakturaen sendes som EHF. Forslaget er referansen fra forrige faktura.") });
			frappe.call({ method: "enk_norge.parties.last_reference", args: { customer: first.customer } }).then((response) => {
				if (response.message && !reference.get()) reference.set(response.message);
			});
			const due = field({ type: "date", name: "due_date", label: __("Forfallsdato"), required: true });
			const buttons = due_buttons(due, () => posting.get());
			due.el.find(".enk-field-control").after(buttons.el);
			buttons.apply();
			posting.onchange(() => buttons.apply());
			const tax = tax_fields(registered);
			tax.treatment.el.addClass("is-wide");
			const more = advanced({ title: __("Utenlandsk kunde eller unntak") });
			more.body.append(tax.treatment.el, tax.reason.el);
			const top = form_section();
			text.el.addClass("is-wide");
			top.body.append(`<p class="enk-section-text is-wide">${esc(__("{0} timer, {1} uten MVA. Du kontrollerer og bokfører fakturaen etterpå.", [format_hours(hours), format_money(amount)]))}</p>`, text.el, posting.el, due.el, reference.el);
			// Valgfrie produkter og fritekstlinjer i tillegg til timene.
			const extra_box = $(`<div class="is-wide"></div>`);
			const extra = form_section({ title: __("Produkter og andre linjer") });
			extra.body.append(`<p class="enk-section-text is-wide">${esc(__("Valgfritt. Kommer i tillegg til timene, med samme MVA."))}</p>`, extra_box);
			const extra_lines = new InvoiceLines(extra_box, () => registered, null, {
				optional: true,
				products: () => frappe.call({ method: "enk_norge.products.list_products", args: { company } }).then((response) => response.message),
			});
			extra_lines.wrapper.find(".enk-lines-total").remove();
			body.append(top.el, extra.el, more.el);
			let extras = [];
			return {
				check() {
					if (!check_fields([text, posting, due, tax.treatment, tax.reason])) return false;
					extras = extra_lines.values();
					if (!extras) return false;
					if (due.get() < posting.get()) {
						due.set_error(__("Forfallsdatoen kan ikke være før fakturadatoen."));
						return false;
					}
					return true;
				},
				async submit(ctx) {
					const response = await frappe.call({
						method: "enk_norge.hours.invoice_hours",
						args: {
							data: {
								company,
								timesheet: first.timesheet,
								delivery_description: text.get(),
								posting_date: posting.get(),
								due_date: due.get(),
								tax_treatment: tax.treatment.get(),
								tax_reason: tax.treatment.get() === "Exempt" ? tax.reason.get() : "",
								customer_reference: reference.get(),
								extra_lines: extras,
							},
						},
						freeze: true,
						freeze_message: __("Lager fakturakladd"),
					});
					ctx.close();
					const created = response.message;
					if (created?.doctype === "Sales Invoice" && created.name) {
						frappe.show_alert({ message: __("Kladden er laget. Kontroller og bokfør den."), indicator: "blue" });
						app.open_document(created.doctype, created.name);
					} else {
						done();
					}
				},
			};
		},
	});
}
