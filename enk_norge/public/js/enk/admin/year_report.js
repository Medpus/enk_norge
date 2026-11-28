// Årsrapport: liste, skjema for å lage en ny revisjon og visning av resultatet med levering.
import { call, data_table, get_list, INCOME_YEAR, note, upload_private } from "./common.js";
import { error_state, page_header, route_href, section, skeleton_rows, state_block, stat_row } from "../components.js";
import { field, form_footer, form_section, parse_amount } from "../forms.js";
import { esc, format_nok, num, user_date } from "../format.js";

export const REPORT_STATUS = () => ({
	"Draft": [__("Utkast"), "gray"],
	"Ready for review": [__("Klar til levering"), "blue"],
	"Manually filed": [__("Levert"), "green"],
});

export function report_pill(status) {
	const [label, color] = REPORT_STATUS()[status] || [status, "gray"];
	return `<span class="indicator-pill ${color} enk-status">${esc(label)}</span>`;
}

const route_link = (route, text) => `<a href="${esc(route_href(route))}" data-enk-route="${esc(JSON.stringify(route))}">${esc(text)}</a>`;

// Forklarer hva årsrapporten er og hva den ikke er.
const INTRO = () => note({
	title: __("Hva er årsrapporten?"),
	text: __("Et kontrollgrunnlag som bygges fra hovedboken og opplysningene du oppgir. Du bruker tallene når du fyller ut skattemeldingen hos Skatteetaten. Appen sender ingenting selv."),
});

export function render_report_list(app, header_nav) {
	const guard = app.guard();
	const company = app.company();
	app.body.append(page_header({
		title: __("Årsrapport"),
		actions: [{ label: __("Lag årsrapport"), primary: true, icon: "add", onclick: () => app.go(["arsoppgjor", "rapport", "ny"]) }],
	}), header_nav, $(`<div class="enk-gap"></div>`).append(INTRO()));
	const holder = $(`<div class="enk-panel">${skeleton_rows(3)}</div>`).appendTo(app.body);
	const load = async () => {
		try {
			const rows = await get_list("ENK Year Report", {
				filters: { company },
				fields: ["name", "income_year", "status", "revision", "prepared_at", "accounting_profit", "taxable_business_profit"],
				order_by: "income_year desc",
			});
			if (!guard()) return;
			holder.empty();
			if (!rows.length) {
				holder.append(state_block({
					title: __("Ingen årsrapport ennå"),
					text: __("Lag en årsrapport for {0} når du har bokført året, eller underveis for å se hvordan det ser ut.", [INCOME_YEAR]),
					action_label: __("Lag årsrapport"),
					onaction: () => app.go(["arsoppgjor", "rapport", "ny"]),
				}));
				return;
			}
			holder.append(data_table({
				caption: __("Årsrapporter"),
				columns: [
					{ label: __("Inntektsår"), primary: true },
					{ label: __("Status") },
					{ label: __("Revisjon"), align: "end" },
					{ label: __("Regnskapsresultat"), align: "end" },
					{ label: __("Skattemessig resultat"), align: "end" },
					{ label: __("Laget") },
				],
				rows: rows.map((row) => [
					{ html: route_link(["arsoppgjor", "rapport", String(row.income_year)], String(row.income_year)) },
					{ html: report_pill(row.status) },
					String(row.revision),
					format_nok(row.accounting_profit),
					format_nok(row.taxable_business_profit),
					user_date(String(row.prepared_at).slice(0, 10)),
				]),
			}));
		} catch (error) {
			if (guard()) holder.empty().append(error_state(() => { holder.html(skeleton_rows(3)); load(); }));
		}
	};
	load();
}

// Postene i personinntektsberegningen. Etikett og hjelpetekst står på norsk slik eieren kjenner dem.
const MONEY_FIELDS = () => [
	["capital_return_base", __("Kapitalavkastningsgrunnlag"), __("Oppgi dokumentert grunnlag. Null er tillatt når dokumentasjonen viser null."), "income"],
	["documented_shielding", __("Dokumentert skjermingsbeløp"), __("La stå tomt hvis du i stedet oppgir dokumentert skjermingsrente."), "income"],
	["capital_income", __("Kapitalinntekt"), "", "capital"],
	["financial_gains", __("Finansgevinst"), "", "capital"],
	["capital_costs", __("Kapitalkostnader"), "", "capital"],
	["financial_losses", __("Finanstap"), "", "capital"],
	["private_debt_interest", __("Privat gjeldsrente"), "", "capital"],
	["qualifying_business_debt", __("Kvalifiserende foretaksgjeld"), "", "capital"],
	["qualifying_business_debt_interest", __("Rente på kvalifiserende foretaksgjeld"), "", "capital"],
	["special_deductions", __("Særskilt fradrag"), "", "capital"],
	["carried_forward_negative", __("Fremførbar negativ personinntekt"), "", "capital"],
];

async function saved_inputs(company) {
	const rows = await get_list("ENK Year Report", { filters: { company, income_year: INCOME_YEAR }, fields: ["name", "status", "personal_income_inputs_json"], limit: 1 });
	const report = rows[0];
	if (!report) return { report: null, values: {} };
	let values = {};
	try {
		values = JSON.parse(report.personal_income_inputs_json || "{}") || {};
	} catch (error) {
		values = {};
	}
	return { report, values };
}

export function render_report_form(app) {
	const guard = app.guard();
	const company = app.company();
	app.body.append(page_header({
		title: __("Lag årsrapport {0}", [INCOME_YEAR]),
		subtitle: __("Svar på kontrollspørsmålene, så bygges grunnlaget fra regnskapet."),
		back: { label: __("Årsrapport"), route: ["arsoppgjor", "rapport"] },
	}));
	const page = $(`<div class="enk-admin-page">${skeleton_rows(4)}</div>`).appendTo(app.body);
	saved_inputs(company).then(({ report, values }) => {
		if (guard()) draw_form(app, page, company, report, values);
	}).catch(() => {
		if (guard()) page.empty().append(error_state(() => app.route()));
	});
}

function draw_form(app, page, company, report, saved) {
	page.empty();
	if (report?.status === "Manually filed") {
		page.append(state_block({
			title: __("Årsrapporten for {0} er levert", [INCOME_YEAR]),
			text: __("En levert årsrapport kan ikke bygges på nytt."),
			action_label: __("Se rapporten"),
			onaction: () => app.go(["arsoppgjor", "rapport", String(INCOME_YEAR)]),
		}));
		return;
	}
	page.append(note({
		title: __("Bare dokumenterte tall"),
		text: __("Skriv bare inn tall du kan dokumentere. Appen antar aldri en skjermingsrente eller et grunnlag. Det er ikke en innsending til Skatteetaten."),
	}));
	if (report) page.append(note({ text: __("Du har laget en rapport før. Svarene dine er fylt inn, og lagres som en ny revisjon.") }));

	const year = field({ type: "text", name: "income_year", label: __("Inntektsår"), value: String(INCOME_YEAR) });
	year.input.prop("disabled", true);
	const person = form_section({ title: __("Personinntekt og skjerming"), text: __("Skjerming trekkes fra før personinntekten regnes ut. Oppgi enten et beløp eller en rente, ikke begge.") });
	const capital = form_section({ title: __("Kapitalposter og korreksjoner"), text: __("La feltene stå på null hvis du ikke har slike poster.") });
	const fields = {};
	for (const [name, label, help, group] of MONEY_FIELDS()) {
		const start = saved[name] !== undefined && saved[name] !== null && saved[name] !== "" ? Number(saved[name]) : name === "capital_return_base" || group === "capital" ? 0 : "";
		fields[name] = field({ type: "amount", name, label, help, value: start, required: name === "capital_return_base" });
		(group === "income" ? person : capital).body.append(fields[name].el);
	}
	const rate = field({
		type: "text",
		name: "shielding_rate",
		label: __("Dokumentert skjermingsrente"),
		help: __("Skriv som desimaltall, for eksempel 0,015. Appen antar aldri en rente."),
		value: saved.shielding_rate ? String(Number(saved.shielding_rate)).replace(".", ",") : "",
	});
	rate.input.attr("inputmode", "decimal");
	person.body.append(rate.el);
	person.body.prepend(year.el);

	const controls = form_section({ title: __("Kontroller"), text: __("Kryss av først når du faktisk har gjort vurderingen.") });
	const checks = [
		field({ type: "check", name: "person_income_reviewed", label: __("Jeg har vurdert personinntekt på grunnlag av dokumenterte opplysninger") }),
		field({ type: "check", name: "shielding_reviewed", label: __("Jeg har vurdert skjerming og eventuelt dokumentert beløp eller rente") }),
		field({ type: "check", name: "private_corrections_reviewed", label: __("Jeg har kontrollert private uttak og skattemessige korreksjoner") }),
	];
	for (const check of checks) {
		check.el.addClass("is-wide");
		controls.body.append(check.el);
	}
	page.append(person.el, capital.el, controls.el);

	const footer = form_footer({
		actions: [
			{ label: __("Avbryt"), onclick: () => app.go(["arsoppgjor", "rapport"]) },
			{ label: __("Bygg kontrollgrunnlag"), primary: true, onclick: () => submit() },
		],
	});
	app.body.append(footer.el);

	const submit = async () => {
		const invalid = Object.values(fields).filter((item) => !item.valid());
		const inputs = {};
		for (const [name, label] of MONEY_FIELDS().map(([key, text]) => [key, text])) {
			const value = fields[name].get();
			const amount = value === null ? 0 : value;
			if (Number.isFinite(amount) && amount < 0) {
				fields[name].set_error(__("{0} må være null eller et positivt beløp.", [label]));
				invalid.push(fields[name]);
			}
			inputs[name] = Number.isFinite(amount) ? amount.toFixed(2) : "0.00";
		}
		const rate_value = rate.get() === "" ? null : parse_amount(rate.get());
		rate.clear_error();
		if (rate_value !== null) {
			if (!Number.isFinite(rate_value) || rate_value < 0 || rate_value > 1) {
				rate.set_error(__("Skjermingsrente må være mellom 0 og 1."));
				invalid.push(rate);
			} else if (num(inputs.documented_shielding) > 0) {
				rate.set_error(__("Oppgi enten dokumentert skjermingsbeløp eller skjermingsrente, ikke begge."));
				invalid.push(rate);
			} else {
				inputs.shielding_rate = rate_value.toFixed(6);
			}
		}
		const unchecked = checks.filter((check) => !check.get());
		if (!invalid.length && unchecked.length) {
			unchecked[0].set_error(__("Bekreft kontrollpunktene etter at du har gjort de faktiske vurderingene."));
			invalid.push(unchecked[0]);
		}
		if (invalid.length) return invalid[0].focus();
		footer.set_busy(true);
		try {
			await call("enk_norge.year_end.build_year_report", {
				company,
				income_year: INCOME_YEAR,
				personal_income_inputs: inputs,
				controls: { person_income_reviewed: true, shielding_reviewed: true, private_corrections_reviewed: true },
			}, { message: __("Bygger årsrapport") });
			frappe.show_alert({ message: __("Årsrapporten er bygget."), indicator: "green" });
			app.go(["arsoppgjor", "rapport", String(INCOME_YEAR)]);
		} catch (error) {
			footer.set_busy(false);
		}
	};
}

export function render_report_detail(app, year) {
	const guard = app.guard();
	const company = app.company();
	app.body.append(page_header({
		title: __("Årsrapport {0}", [year]),
		back: { label: __("Årsrapport"), route: ["arsoppgjor", "rapport"] },
	}));
	const holder = $(`<div>${skeleton_rows(5)}</div>`).appendTo(app.body);
	call("enk_norge.year_end.get_year_report", { company, income_year: year }, { type: "GET", freeze: false }).then((report) => {
		if (guard()) draw_detail(app, holder, company, report);
	}).catch(() => {
		if (!guard()) return;
		holder.empty().append(state_block({
			title: __("Fant ikke årsrapporten"),
			text: __("Den er ikke laget ennå."),
			action_label: __("Lag årsrapport"),
			onaction: () => app.go(["arsoppgjor", "rapport", "ny"]),
		}));
	});
}

const BRIDGE = () => [
	["accounting_profit", __("Regnskapsmessig resultat")],
	["book_depreciation", __("Bokført avskrivning")],
	["tax_depreciation", __("Skattemessig avskrivning")],
	["book_disposal_result", __("Bokført gevinst eller tap ved avgang")],
	["direct_disposal_income", __("Direkte skattemessig inntekt ved avgang")],
	["negative_balance_income", __("Inntektsføring av negativ saldo")],
	["manual_tax_adjustments", __("Manuelle skattekorrigeringer")],
	["taxable_business_profit", __("Skattemessig næringsresultat")],
];

// Kategorinavnene kommer som kodenavn i camelCase. Gjør dem om til ord.
const category_label = (category) => {
	const text = String(category || "").replace(/([a-zæøå0-9])([A-ZÆØÅ])/g, "$1 $2").toLowerCase();
	return text.charAt(0).toUpperCase() + text.slice(1);
};

function draw_detail(app, holder, company, report) {
	holder.empty();
	const ready = report.status === "Ready for review";
	const filed = report.status === "Manually filed";
	holder.append($(`<div class="enk-vat-status">${report_pill(report.status)}<span class="enk-muted">${esc(__("Revisjon {0}", [report.revision]))}</span></div>`));
	if (!filed) {
		holder.find(".enk-vat-status").append($(`<a class="btn btn-default btn-sm" href="${esc(route_href(["arsoppgjor", "rapport", "ny"]))}" data-enk-route='${esc(JSON.stringify(["arsoppgjor", "rapport", "ny"]))}'>${esc(__("Bygg på nytt"))}</a>`));
	}
	holder.append(stat_row([
		{ label: __("Regnskapsresultat"), value: format_nok(report.accounting_profit) },
		{ label: __("Skattemessig næringsresultat"), value: format_nok(report.taxable_business_profit) },
		...(report.personal_income ? [{ label: __("Beregnet personinntekt"), value: format_nok(report.personal_income.person_income) }] : []),
	]));
	if (num(report.equity_reconciliation_difference) !== 0) {
		holder.append(note({ tone: "warn", title: __("Egenkapitalen stemmer ikke"), text: __("Differansen mellom regnskapet og egenkapitalen er {0}. Finn årsaken før du leverer.", [format_nok(report.equity_reconciliation_difference)]) }));
	}

	const clarifications = report.open_clarifications || [];
	holder.append(section(__("Åpne avklaringer"), clarifications.length
		? note({ tone: "warn", title: __("Dette må avklares før levering") }).append($(`<ul>${clarifications.map((item) => `<li>${esc(item)}</li>`).join("")}</ul>`))
		: note({ text: __("Ingen åpne avklaringer i dette kontrollgrunnlaget.") })));

	holder.append(section(__("Hovedbok fordelt på rapportkoder"), (report.return_basis || []).length
		? data_table({
			caption: __("Hovedbok fordelt på rapportkoder"),
			columns: [{ label: __("Kategori"), primary: true }, { label: __("Rapportkode") }, { label: __("Beløp"), align: "end" }, { label: __("Kontoer") }],
			rows: report.return_basis.map((row) => [category_label(row.category), row.code, format_nok(row.amount), (row.accounts || []).join(", ")]),
		})
		: note({ text: __("Ingen hovedboksummer er tilgjengelige ennå.") })));

	holder.append(section(__("Skatteavstemming"), data_table({
		caption: __("Skatteavstemming"),
		pair: true,
		columns: [{ label: __("Opplysning"), primary: true }, { label: __("Beløp"), align: "end" }],
		rows: BRIDGE().map(([key, label]) => (key === "taxable_business_profit"
			? { cells: [label, format_nok(report.tax_bridge?.[key])], class: "is-total" }
			: [label, format_nok(report.tax_bridge?.[key])])),
	})));

	if ((report.tax_pools || []).length) {
		holder.append(section(__("Saldogrupper"), data_table({
			caption: __("Saldogrupper"),
			columns: [{ label: __("Saldogruppe"), primary: true }, { label: __("Skattemessig avskrivning"), align: "end" }, { label: __("Negativ saldo"), align: "end" }, { label: __("Vederlag ved avgang"), align: "end" }],
			rows: report.tax_pools.map((pool) => [pool.name, format_nok(pool.depreciation_deduction), format_nok(pool.negative_balance_income), format_nok(pool.disposal_proceeds)]),
		})));
	}

	if (ready) holder.append(delivery(app, company, report));
	if (filed) holder.append($(`<p class="enk-guidance">${esc(__("Årsoppgjøret er markert som levert."))}</p>`));
}

function delivery(app, company, report) {
	const block = section(__("Lever skattemeldingen"));
	block.append($(`<p class="enk-guidance">${esc(__("Før tallene inn i skattemeldingen og næringsspesifikasjonen hos Skatteetaten. Appen sender ingenting selv. Last deretter opp kvitteringen, så markeres årsoppgjøret som levert."))}</p>`));
	const status = $(`<p class="enk-upload-status enk-muted" role="status"></p>`);
	const upload = $(`<div class="enk-inline-actions"><label class="btn btn-primary btn-sm enk-upload">${esc(__("Last opp kvittering og merk levert"))}<input type="file" accept="image/*,application/pdf"></label></div>`);
	upload.find("input").on("change", async (event) => {
		const file = event.target.files?.[0];
		if (!file) return;
		status.text(__("Laster opp {0}", [file.name]));
		try {
			const uploaded = await upload_private(file, { doctype: "ENK Year Report", docname: report.name });
			await call("enk_norge.year_end.mark_year_report_manually_filed", { company, income_year: report.income_year, private_receipt_file: uploaded.name });
			frappe.show_alert({ message: __("Årsoppgjøret er markert som levert."), indicator: "green" });
			app.route();
		} catch (error) {
			status.text(__("Opplastingen feilet. Prøv igjen."));
			$(event.target).val("");
		}
	});
	return block.append(upload, status);
}
