// Redigering av en fakturakladd laget fra timer. Kaller hours.update_hours_invoice, og kladden beholder nummeret.
// log_row() er også radredigereren på timesiden.
import { advanced, check_fields, field, form_section, InvoiceLines } from "../forms.js";
import { esc, format_money, num } from "../format.js";
import { due_buttons, footer, form_page, has_projects, tax_fields } from "./common.js";

// En redigerbar timerad: dato, beskrivelse, timer og pris. start: { date, description, hours, rate }.
// on_change kalles når timer eller pris endres. values() gir { date, description, hours, rate } etter check().
// options.company slår på prosjektfeltet (valgfritt) på en egen linje under raden.
export function log_row(start = {}, on_change = null, options = {}) {
	const date = field({ type: "date", name: "date", label: __("Dato"), required: true, value: start.date || frappe.datetime.get_today() });
	const description = field({ type: "text", name: "description", label: __("Beskrivelse"), required: true, value: start.description || "" });
	const hours = field({ type: "amount", name: "hours", label: __("Timer"), required: true, value: start.hours ?? "" });
	const rate = field({ type: "amount", name: "rate", label: __("Timepris"), required: true, value: start.rate !== undefined && start.rate !== "" ? Number(start.rate) : "" });
	const project = options.company
		? field({ type: "link", name: "project", label: __("Prosjekt"), doctype: "Project", filters: () => ({ company: options.company, status: ["!=", "Cancelled"] }), value: start.project || "" })
		: null;
	const sum = $(`<span class="enk-log-sum" aria-label="${esc(__("Beløp"))}"></span>`);
	const el = $(`<div class="enk-log-row"></div>`).append(date.el, description.el, hours.el, rate.el, sum, `<div class="enk-log-actions"></div>`);
	if (project) el.append($(`<div class="enk-log-project"></div>`).append(project.el));
	const fields = [date, description, hours, rate, ...(project ? [project] : [])];
	const amount = () => {
		const total = hours.get() * rate.get();
		return Number.isFinite(total) ? total : 0;
	};
	const redraw = () => {
		sum.text(amount() ? format_money(amount()) : "");
		on_change?.();
	};
	hours.onchange(redraw);
	rate.onchange(redraw);
	redraw();
	return {
		el,
		fields,
		actions: el.find(".enk-log-actions"),
		amount,
		hours: () => num(hours.get()),
		check() {
			if (!check_fields(fields)) return false;
			if (!(hours.get() > 0 && hours.get() <= 24)) {
				hours.set_error(__("Oppgi timer mellom 0 og 24."));
				hours.focus();
				return false;
			}
			if (!(rate.get() > 0)) {
				rate.set_error(__("Oppgi timeprisen uten MVA."));
				rate.focus();
				return false;
			}
			return true;
		},
		values: () => ({ date: date.get(), description: description.get(), hours: hours.get(), rate: rate.get(), ...(project ? { project: project.get() } : {}) }),
	};
}

export async function render_hours_invoice_form(app, doc, back) {
	const data = doc.hours_edit;
	const guard = app.guard();
	const projects = await has_projects(doc.company);
	if (!guard()) return;
	const title = __("Rediger faktura {0}", [doc.name]);
	const registered = Boolean(app.dashboard_data?.vat_registered);
	const root = form_page(app, { title, subtitle: __("Fakturaen er laget fra timer. Endre timene her, så oppdateres fakturaen."), back, wide: true });
	let busy = false;

	const who = form_section({ title: __("Kunde") });
	who.body.append(`<p class="enk-address is-wide"><strong>${esc(doc.party || data.customer)}</strong></p>`);

	const posting = field({ type: "date", name: "posting_date", label: __("Fakturadato"), required: true, value: data.posting_date });
	const due = field({ type: "date", name: "due_date", label: __("Forfallsdato"), required: true, value: data.due_date });
	const buttons = due_buttons(due, () => posting.get());
	due.el.find(".enk-field-control").after(buttons.el);
	buttons.from_dates(data.posting_date, data.due_date);
	posting.onchange(() => buttons.apply());
	const text = field({ type: "textarea", name: "delivery_description", label: __("Tekst på fakturaen"), required: true, rows: 2, value: data.delivery_description || __("Konsulenttimer") });
	text.el.addClass("is-wide");
	const dates = form_section({ title: __("Fakturaen") });
	dates.body.append(posting.el, due.el, text.el);

	const bar = footer(app, { cancel_route: back.route, save_label: __("Lagre endringer"), onsave: () => save() });
	const rows = [];
	let extra_net = 0;
	const list = $(`<div class="enk-log-rows"></div>`);
	const total = $(`<dl class="enk-lines-total" aria-live="polite"></dl>`);
	const retotal = () => {
		const hours = rows.reduce((sum, row) => sum + row.hours(), 0);
		const net = rows.reduce((sum, row) => sum + row.amount(), 0) + extra_net;
		const percent = tax.treatment.get() === "" ? (registered ? 25 : 0) : { "Domestic 15": 15, "Domestic 12": 12 }[tax.treatment.get()] || 0;
		total.html(`<div><dt>${__("Timer")}</dt><dd>${esc(hours.toLocaleString("nb-NO", { maximumFractionDigits: 2 }))}</dd></div>
			<div><dt>${percent ? __("Sum eks. MVA") : __("Å betale")}</dt><dd>${esc(format_money(net))}</dd></div>
			${percent ? `<div class="is-total"><dt>${__("Å betale")}</dt><dd>${esc(format_money(net * (1 + percent / 100)))}</dd></div>` : ""}`);
		bar.set_note(net ? __("Å betale {0}", [format_money(net * (1 + percent / 100))]) : "");
	};
	const add = (log = {}, focus = false) => {
		const row = { ...log_row(log, retotal, { company: projects ? doc.company : null }), row: log.row || null };
		const remove = $(`<button type="button" class="btn btn-default btn-xs" aria-label="${esc(__("Fjern timen"))}">${frappe.utils.icon("close", "xs")}</button>`).on("click", () => {
			if (rows.length === 1) {
				frappe.msgprint(__("Fakturaen må ha minst én time. Slett kladden i stedet."));
				return;
			}
			rows.splice(rows.indexOf(row), 1);
			row.el.remove();
			retotal();
		});
		row.actions.append(remove);
		rows.push(row);
		list.append(row.el);
		retotal();
		if (focus) row.fields[0].focus();
	};
	const logs_section = form_section({ title: __("Timer") });
	logs_section.body.append($(`<div class="is-wide"></div>`).append(
		`<div class="enk-log-head" aria-hidden="true"><span>${__("Dato")}</span><span>${__("Beskrivelse")}</span><span>${__("Timer")}</span><span>${__("Timepris")}</span><span>${__("Beløp")}</span><span></span></div>`,
		list,
		$(`<button type="button" class="btn btn-default btn-sm enk-lines-add">${__("Legg til time")}</button>`).on("click", () => add({}, true)),
	));

	const tax = tax_fields(registered, data);
	tax.treatment.onchange(retotal);
	tax.treatment.el.addClass("is-wide");
	const tax_section = advanced({ title: __("MVA og referanse"), text: __("Bare nødvendig for kunder i utlandet eller leveranser som er unntatt MVA."), open: Boolean(data.tax_treatment || data.customer_reference) });
	const reference = field({ name: "customer_reference", label: __("Kundens referanse"), value: data.customer_reference || "", help: __("Bestillingsnummer eller kontaktperson hos kunden, hvis de har bedt om det.") });
	tax_section.body.append(tax.treatment.el, tax.reason.el, reference.el);

	// Produkter og fritekstlinjer kommer i tillegg til timene og står igjen når timene endres.
	const extra_box = $(`<div class="is-wide"></div>`);
	const extra_section = form_section({ title: __("Produkter og andre linjer") });
	extra_section.body.append(`<p class="enk-section-text is-wide">${esc(__("Valgfritt. Linjene kommer i tillegg til timene, med samme MVA."))}</p>`, extra_box, $(`<div class="is-wide"></div>`).append(total));
	const extras = new InvoiceLines(extra_box, () => registered, ({ net }) => {
		extra_net = Number.isFinite(net) ? net : 0;
		retotal();
	}, {
		optional: true,
		products: () => frappe.call({ method: "enk_norge.products.list_products", args: { company: doc.company } }).then((response) => response.message),
	});
	extras.wrapper.find(".enk-lines-total").remove();
	if (data.extra_lines?.length) extras.fill(data.extra_lines);

	for (const log of data.logs) add(log);
	root.append(who.el, dates.el, logs_section.el, extra_section.el, tax_section.el, bar.el);
	app.add_quick_search();

	async function save() {
		if (busy) return;
		if (!check_fields([posting, due, text, tax.treatment, tax.reason, reference])) return;
		if (due.get() < posting.get()) {
			due.set_error(__("Forfallsdatoen kan ikke være før fakturadatoen."));
			due.focus();
			return;
		}
		if (!rows.length || !rows.every((row) => row.check())) return;
		const extra_lines = extras.values();
		if (!extra_lines) return;
		busy = true;
		bar.set_busy(true);
		try {
			await frappe.call({
				method: "enk_norge.hours.update_hours_invoice",
				args: {
					invoice: doc.name,
					data: {
						posting_date: posting.get(),
						due_date: due.get(),
						delivery_description: text.get(),
						tax_treatment: tax.treatment.get(),
						tax_reason: tax.treatment.get() === "Exempt" ? tax.reason.get() : "",
						customer_reference: reference.get(),
						logs: rows.map((row) => ({ row: row.row, ...row.values() })),
						extra_lines,
					},
				},
				freeze: true,
				freeze_message: __("Lagrer endringene"),
			});
			if (!guard()) return;
			frappe.show_alert({ message: __("Endringene er lagret."), indicator: "green" });
			app.open_document("Sales Invoice", doc.name);
		} catch (error) {
			// Serveren har vist feilmeldingen.
		} finally {
			busy = false;
			bar.set_busy(false);
		}
	}
}
