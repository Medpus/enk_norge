// Felles for faktura-, kjøps- og timeskjemaene: MVA-valg, valutakontroll, skjemaside og forfallsknapper.
import { page_header } from "../components.js";
import { field, form_footer } from "../forms.js";

// MVA-behandling for salg. Uregistrerte kan ikke velge norsk MVA, og registrerte kan ikke velge «ikke registrert».
export function treatment_options(registered) {
	return [
		{ label: registered ? __("Vanlig, 25 % MVA") : __("Vanlig, uten MVA"), value: "" },
		...(registered ? [
			{ label: __("15 % MVA (næringsmidler)"), value: "Domestic 15" },
			{ label: __("12 % MVA (persontransport, kultur m.m.)"), value: "Domestic 12" },
		] : []),
		{ label: __("Tjeneste til utenlandsk bedrift"), value: "Export services" },
		{ label: __("Unntatt fra MVA"), value: "Exempt" },
	];
}

export const TREATMENT_HELP = () => __("MVA-behandling forteller regnskapet hvordan MVA skal føres. La stå på «Vanlig» med mindre kunden er i utlandet eller leveransen er unntatt MVA.");

// MVA-sats i prosent for en behandling, eller null når den følger MVA-statusen.
export function treatment_rate(value) {
	return { "Domestic 15": 15, "Domestic 12": 12, "Export services": 0, Exempt: 0 }[value] ?? null;
}

// Felt for MVA-behandling og begrunnelse for unntak. Gir { treatment, reason, fields }.
export function tax_fields(registered, start = {}) {
	const treatment = field({ type: "select", name: "tax_treatment", label: __("MVA-behandling"), options: treatment_options(registered), value: start.tax_treatment || "", help: TREATMENT_HELP() });
	const reason = field({ type: "textarea", name: "tax_reason", label: __("Regel og begrunnelse for unntaket"), rows: 2, required: true, value: start.tax_reason || "", help: __("Oppgi regelen og hvorfor leveransen er unntatt, for eksempel «Merverdiavgiftsloven § 3-...».") });
	const sync = () => reason.show(treatment.get() === "Exempt");
	treatment.onchange(sync);
	sync();
	reason.el.addClass("is-wide");
	return { treatment, reason, fields: [treatment, reason] };
}

// Skjemaside: sidehode med tilbakelenke og en kolonne med plass til bunnlinjen.
export function form_page(app, { title, subtitle = "", back, wide = false }) {
	const root = $(`<div class="enk-form-page${wide ? " is-wide" : ""}"></div>`);
	app.body.empty().append(page_header({ title, subtitle, back }), root);
	return root;
}

export function footer(app, { cancel_route, save_label, onsave, note = "" }) {
	const bar = form_footer({
		note,
		actions: [
			{ label: __("Avbryt"), onclick: () => app.go(cancel_route) },
			{ label: save_label, primary: true, onclick: onsave },
		],
	});
	return bar;
}

// Hurtigvalg for forfall. due: datofelt, base: () => åååå-mm-dd eller "". Gir elementet med knappene.
export function due_buttons(due, base, days = [14, 30]) {
	const bar = $(`<div class="enk-due-buttons" role="group" aria-label="${__("Hurtigvalg for forfall")}"></div>`);
	const buttons = days.map((count) => $(`<button type="button" class="btn btn-default btn-xs" data-days="${count}">${__("{0} dager", [count])}</button>`).appendTo(bar));
	const state = { days: 14 };
	const mark = () => buttons.forEach((button) => button.attr("aria-pressed", String(Number(button.attr("data-days")) === state.days)));
	const apply = () => {
		const start = base();
		if (!state.days || !start) return;
		due.set(add_days(start, state.days));
	};
	bar.on("click", "button", (event) => {
		state.days = Number($(event.currentTarget).attr("data-days"));
		mark();
		apply();
	});
	// Skriver brukeren datoen selv, følger den ikke lenger fakturadatoen.
	due.input.on("input", () => {
		state.days = 0;
		mark();
	});
	mark();
	return {
		el: bar,
		apply,
		// Fra en lagret kladd: marker knappen som passer, ellers ingen.
		from_dates(start, end) {
			const diff = start && end ? Math.round((new Date(end) - new Date(start)) / 86400000) : 0;
			state.days = days.includes(diff) ? diff : 0;
			mark();
		},
		clear() {
			state.days = 0;
			mark();
		},
	};
}

export function add_days(iso, count) {
	const [year, month, day] = iso.split("-").map(Number);
	const date = new Date(year, month - 1, day + count);
	return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function today() {
	return frappe.datetime.get_today();
}

// Kontrollerer valuta og kurs. Feil settes ved feltene. Gir true når alt er i orden.
// f: { currency, rate, source, rate_date } er feltene. Valutakoden settes til store bokstaver.
export function check_currency(f, document_date, foreign_allowed, label) {
	const currency = (f.currency.get() || "NOK").trim().toUpperCase();
	let ok = true;
	const fail = (target, text) => {
		target.set_error(text);
		ok = false;
	};
	for (const item of [f.currency, f.rate, f.source, f.rate_date]) item.clear_error();
	if (!/^[A-Z]{3}$/.test(currency)) {
		fail(f.currency, __("Velg en valutakode med tre bokstaver, for eksempel EUR."));
		return false;
	}
	const rate = parse_rate(f.rate.get());
	if (currency === "NOK") {
		if (rate !== null && rate !== 1) fail(f.rate, __("NOK har kurs 1."));
		if (f.source.get() || f.rate_date.get()) fail(f.source, __("Fjern kurskilde og kursdato når beløpet er i NOK."));
		return ok;
	}
	if (!foreign_allowed) {
		fail(f.currency, __("{0} er bare mulig for den utenlandske flyten. Velg riktig MVA-behandling.", [label]));
		return false;
	}
	if (!(rate > 0)) fail(f.rate, __("Oppgi kursen, for eksempel 11,45."));
	if (!f.source.get().trim()) fail(f.source, __("Oppgi hvor kursen er hentet fra."));
	if (!f.rate_date.get()) fail(f.rate_date, __("Oppgi kursdato som dd.mm.åååå."));
	else if (document_date && f.rate_date.get() > document_date) fail(f.rate_date, __("Kursdatoen kan ikke være etter bilagsdatoen."));
	return ok;
}

export function parse_rate(value) {
	const text = String(value ?? "").replace(/\s/g, "");
	if (!text) return null;
	const number = Number(text.replace(",", "."));
	return Number.isFinite(number) ? number : NaN;
}

export function format_rate(value) {
	return value === null || value === undefined || value === "" ? "" : String(Number(value)).replace(".", ",");
}

// Valutafelt som følger MVA-behandlingen. Gir { currency, rate, source, rate_date, group, fields }.
export function currency_fields(start = {}) {
	const currency = field({ type: "link", name: "currency", label: __("Valuta"), doctype: "Currency", value: start.currency || "NOK", help: __("For eksempel EUR eller USD. NOK når beløpet er i kroner.") });
	const rate = field({ name: "conversion_rate", label: __("Kurs til NOK"), value: format_rate(start.conversion_rate), help: __("NOK per enhet i valutaen.") });
	rate.input.attr("inputmode", "decimal").addClass("is-amount");
	const source = field({ name: "exchange_rate_source", label: __("Kurskilde"), value: start.exchange_rate_source || "", help: __("For eksempel Norges Bank eller bankens kurs.") });
	const rate_date = field({ type: "date", name: "exchange_rate_date", label: __("Kursdato"), value: start.exchange_rate_date || "" });
	const sync = () => {
		const foreign = (currency.get() || "NOK").trim().toUpperCase() !== "NOK";
		for (const item of [rate, source, rate_date]) item.show(foreign);
	};
	currency.onchange(sync);
	sync();
	return { currency, rate, source, rate_date, fields: [currency, rate, source, rate_date], sync, values: () => ({ currency: (currency.get() || "NOK").trim().toUpperCase(), conversion_rate: parse_rate(rate.get()), exchange_rate_source: source.get().trim(), exchange_rate_date: rate_date.get() }) };
}

// Laster ned bilagets PDF i ENK-fakturamalen.
export function download_invoice_pdf(doc) {
	const params = new URLSearchParams({ doctype: doc.doctype, name: doc.name, format: "ENK Faktura", no_letterhead: "1" });
	window.open(`/api/method/frappe.utils.print_format.download_pdf?${params}`, "_blank", "noopener");
}

// Finnes det prosjekter i foretaket? Prosjektfeltet vises bare da. Svaret huskes per foretak.
const project_cache = {};
export function has_projects(company) {
	project_cache[company] ??= frappe.call({ method: "frappe.client.get_count", args: { doctype: "Project", filters: { company } } })
		.then((response) => Number(response.message) > 0, () => false);
	return project_cache[company];
}
