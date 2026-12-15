// Rapporter: resultat, salg, balanse, saldobalanse, hovedbok, bilagsjournal og reskontro.
// Alle tabellene leses fra hovedboken via enk_norge.reports. Valgt fane og periode ligger i URL-en.
import { error_state, page_header, route_href, skeleton_rows, state_block, stat_row, tabs } from "../components.js";
import { journal_route } from "../editors/journal.js";
import { field } from "../forms.js";
import { document_href, esc, format_nok, num, user_date } from "../format.js";
import { call, iso_date } from "../lists.js";

const TABS = () => [
	{ key: "resultat", label: __("Resultat") },
	{ key: "salg", label: __("Salg") },
	{ key: "balanse", label: __("Balanse") },
	{ key: "saldobalanse", label: __("Saldobalanse") },
	{ key: "hovedbok", label: __("Hovedbok") },
	{ key: "journal", label: __("Bilagsjournal") },
	{ key: "kunder", label: __("Kundereskontro") },
	{ key: "leverandorer", label: __("Leverandørreskontro") },
];

const PRESETS = () => [
	{ key: "maned", label: __("Denne måneden") },
	{ key: "forrige", label: __("Forrige måned") },
	{ key: "kvartal", label: __("Kvartal") },
	{ key: "ar", label: __("I år") },
	{ key: "egen", label: __("Egendefinert") },
];

const OPEN_DOCTYPES = ["Sales Invoice", "Purchase Invoice", "Payment Entry", "Journal Entry"];
const JOURNAL_PAGE = 100;

// Periodens første og siste dag. Egendefinert bruker datoene som er skrevet inn.
function period_range(key, from, to) {
	const now = new Date();
	const year = now.getFullYear();
	const month = now.getMonth();
	const span = (first_month, last_month) => [iso_date(new Date(year, first_month, 1)), iso_date(new Date(year, last_month + 1, 0))];
	if (key === "maned") return span(month, month);
	if (key === "forrige") return [iso_date(new Date(year, month - 1, 1)), iso_date(new Date(year, month, 0))];
	if (key === "kvartal") return span(Math.floor(month / 3) * 3, Math.floor(month / 3) * 3 + 2);
	if (key === "egen" && from && to) return [from, to];
	return span(0, 11);
}

// Tabelltall: to desimaler og tusenskille slik systemets tallformat vil ha det.
function fmt(value) {
	return format_number(num(value), null, 2);
}

function csv_number(value) {
	return num(value).toFixed(2).replace(".", ",");
}

// Cellehjelpere. Hver celle har html (til skjermen) og text (til CSV).
const text_cell = (text) => ({ html: esc(text ?? ""), text: String(text ?? "") });
const amount_cell = (value, { blank_zero = false } = {}) => ({
	html: blank_zero && !num(value) ? "" : esc(fmt(value)),
	text: blank_zero && !num(value) ? "" : csv_number(value),
});
const link_cell = (label, route) => ({
	html: `<a href="${esc(route_href(route))}" data-enk-route="${esc(JSON.stringify(route))}">${esc(label)}</a>`,
	text: label,
});
const document_cell = (doctype, name, label = name) => (OPEN_DOCTYPES.includes(doctype)
	? { html: `<a href="${esc(document_href(doctype, name))}" data-enk-document="${esc(JSON.stringify([doctype, name]))}">${esc(label)}</a>`, text: label }
	: text_cell(label));

function account_label(row) {
	return [row.number, row.name].filter(Boolean).join(" ");
}

// Tabell med tittel og «Last ned CSV». columns: [{ label, align, hide }].
// rows: [{ kind: "heading" | "sub" | "total" | "", label?, cells: [celle] }].
// csv: filnavn uten endelse. extra_csv: funksjon som gir flere rader (for sidedelte lister).
function report_block({ title, columns, rows, filename, rows_for_csv = null, note = "" }) {
	const head = columns.map((column) => `<th scope="col" class="${column.align === "right" ? "is-amount" : ""} ${column.hide ? "hide-sm" : ""}">${esc(column.label)}</th>`).join("");
	const body = rows.map((row) => row_html(row, columns)).join("");
	const el = $(`<section class="enk-report-block" aria-label="${esc(title)}">
		<div class="enk-report-block-head"><h2>${esc(title)}</h2><button type="button" class="btn btn-default btn-xs enk-csv">${__("Last ned CSV")}</button></div>
		${note ? `<p class="enk-report-note">${esc(note)}</p>` : ""}
		<div class="enk-rt-wrap"><table class="enk-rt"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>
	</section>`);
	el.find(".enk-csv").on("click", async () => {
		const source = rows_for_csv ? await rows_for_csv() : rows;
		download_csv(filename, [columns.map((column) => column.label), ...source.map((row) => (row.kind === "heading" ? [row.label, ...columns.slice(1).map(() => "")] : row.cells.map((cell) => cell.text)))]);
	});
	return el;
}

function row_html(row, columns) {
	if (row.kind === "heading") return `<tr class="is-heading"><th scope="colgroup" colspan="${columns.length}">${esc(row.label)}</th></tr>`;
	return `<tr class="${row.kind ? `is-${row.kind}` : ""}">${row.cells.map((cell, index) => {
		const column = columns[index];
		return `<td class="${column.align === "right" ? "is-amount" : ""} ${column.hide ? "hide-sm" : ""}">${cell.html}</td>`;
	}).join("")}</tr>`;
}

// Semikolon som skilletegn og komma som desimaltegn, slik norsk Excel leser filen.
function download_csv(filename, rows) {
	const text = rows.map((row) => row.map((cell) => {
		let value = String(cell ?? "");
		// Tekst som starter med = + - @ kan bli tolket som formel i regneark. Beløp er unntatt.
		if (/^[=+\-@\t\r]/.test(value) && !/^-?\d+(,\d+)?$/.test(value)) value = `'${value}`;
		return /[;"\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
	}).join(";")).join("\r\n");
	const url = URL.createObjectURL(new Blob([`﻿${text}`], { type: "text/csv;charset=utf-8" }));
	const link = document.createElement("a");
	link.href = url;
	link.download = `${filename}.csv`;
	document.body.appendChild(link);
	link.click();
	link.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function render_reports(app) {
	const guard = app.guard();
	const company = app.company();
	const query = app.query();
	const tab_keys = TABS().map((tab) => tab.key);
	const state = {
		tab: tab_keys.includes(query.get("fane")) ? query.get("fane") : "resultat",
		period: PRESETS().some((preset) => preset.key === query.get("periode")) ? query.get("periode") : "ar",
		from: query.get("fra") || "",
		to: query.get("til") || "",
		compare: query.get("sammenlign") === "1",
		account: query.get("konto") || "",
		as_of: query.get("per") || iso_date(new Date()),
	};
	if (state.period === "egen" && !(state.from && state.to)) state.period = "ar";
	const range = () => period_range(state.period, state.from, state.to);
	const period_text = () => {
		const [from, to] = range();
		return `${user_date(from)} – ${user_date(to)}`;
	};
	const remember = () => app.set_query({
		fane: state.tab === "resultat" ? "" : state.tab,
		periode: state.period === "ar" ? "" : state.period,
		fra: state.period === "egen" ? state.from : "",
		til: state.period === "egen" ? state.to : "",
		sammenlign: state.compare ? "1" : "",
		konto: state.tab === "hovedbok" ? state.account : "",
		per: ["kunder", "leverandorer"].includes(state.tab) && state.as_of !== iso_date(new Date()) ? state.as_of : "",
	});
	// Rute med gjeldende periode, til lenker som går videre til en annen rapport.
	const route_to = (tab, extra = {}) => {
		const params = { fane: tab, ...extra };
		if (state.period !== "ar") params.periode = state.period;
		if (state.period === "egen") Object.assign(params, { fra: state.from, til: state.to });
		return ["rapporter", params];
	};

	app.body.append(page_header({
		title: __("Rapporter"),
		subtitle: __("Resultat, balanse og oversikt over hva kundene skylder deg."),
		actions: [
			{ label: __("Skriv ut"), icon: "printer", onclick: () => window.print() },
		],
	}));
	const tab_bar = tabs({
		items: TABS().map(({ key, label }) => ({ key, label })),
		active: state.tab,
		label: __("Rapporter"),
		onchange: (key) => {
			state.tab = key;
			if (key !== "hovedbok") state.account = "";
			remember();
			draw_controls();
			load();
		},
	});
	const controls = $(`<div class="enk-report-controls"></div>`);
	const print_head = $(`<div class="enk-print-head"></div>`);
	const panel = $(`<div class="enk-panel enk-report-panel" role="tabpanel" id="${tab_bar.panel_id}"></div>`);
	app.body.append($(`<div class="enk-toolbar"></div>`).append(tab_bar.el), controls, print_head, panel);

	// Periodevelger, eller «per dato» for reskontro.
	const draw_controls = () => {
		controls.empty();
		panel.attr("aria-labelledby", tab_bar.labelled_by());
		if (["kunder", "leverandorer"].includes(state.tab)) {
			const as_of = field({ type: "date", name: "per", label: __("Per dato"), value: state.as_of });
			const apply = () => {
				if (!as_of.valid() || !as_of.get()) return;
				state.as_of = as_of.get();
				remember();
				load();
			};
			as_of.input.on("keydown", (event) => event.key === "Enter" && apply());
			controls.append($(`<div class="enk-controls-row"></div>`).append(as_of.el, `<button type="button" class="btn btn-default btn-sm enk-controls-apply">${__("Vis")}</button>`));
			controls.find(".enk-controls-apply").on("click", apply);
			return;
		}
		if (["journal", "hovedbok", "saldobalanse", "resultat", "salg", "balanse"].includes(state.tab)) {
			const group = $(`<div class="enk-segments" role="group" aria-label="${esc(__("Periode"))}"></div>`);
			for (const preset of PRESETS()) {
				$(`<button type="button" class="enk-segment" aria-pressed="${preset.key === state.period}">${esc(preset.label)}</button>`)
					.on("click", () => {
						state.period = preset.key;
						if (preset.key === "egen" && !(state.from && state.to)) [state.from, state.to] = period_range("ar");
						remember();
						draw_controls();
						if (preset.key !== "egen") load();
						else controls.find("input").first().trigger("focus");
					})
					.appendTo(group);
			}
			const row = $(`<div class="enk-controls-row"></div>`).append(group);
			if (["resultat", "balanse"].includes(state.tab)) {
				const compare = field({ type: "check", name: "sammenlign", label: __("Sammenlign med i fjor"), value: state.compare ? 1 : 0, onchange: (value) => { state.compare = Boolean(value); remember(); load(); } });
				row.append(compare.el);
			}
			controls.append(row);
			// På mobil ruller periodene vannrett. Den valgte skal synes uten at man må lete.
			requestAnimationFrame(() => {
				const track = group[0];
				const pressed = group.find('[aria-pressed="true"]')[0];
				if (!pressed || track.scrollWidth <= track.clientWidth) return;
				const left = pressed.getBoundingClientRect().left - track.getBoundingClientRect().left + track.scrollLeft;
				track.scrollLeft = left - (track.clientWidth - pressed.offsetWidth) / 2;
			});
			if (state.period === "egen") {
				const from = field({ type: "date", name: "fra", label: __("Fra"), required: true, value: state.from });
				const to = field({ type: "date", name: "til", label: __("Til"), required: true, value: state.to });
				const apply = () => {
					if (![from.valid(), to.valid()].every(Boolean)) return;
					if (to.get() < from.get()) {
						to.set_error(__("Sluttdatoen kan ikke være før startdatoen."));
						return;
					}
					[state.from, state.to] = [from.get(), to.get()];
					remember();
					load();
				};
				[from, to].forEach((item) => item.input.on("keydown", (event) => event.key === "Enter" && apply()));
				controls.append($(`<div class="enk-controls-row enk-custom-period"></div>`).append(from.el, to.el, `<button type="button" class="btn btn-default btn-sm enk-controls-apply">${__("Vis")}</button>`));
				controls.find(".enk-controls-apply").on("click", apply);
			}
		}
	};

	const headline = (title, sub) => {
		print_head.html(`<h2>${esc(selected_name())}</h2><p>${esc(title)} · ${esc(sub)}</p>`);
	};
	const selected_name = () => app.selected_company().company;

	let token = 0;
	const load = () => {
		const mine = ++token;
		panel.html(skeleton_rows(8));
		const key = state.tab;
		const loaders = { resultat, salg, balanse, saldobalanse, hovedbok, journal, kunder: () => reskontro("receivables"), leverandorer: () => reskontro("payables") };
		loaders[key]().then((content) => {
			if (mine !== token || !guard()) return;
			panel.empty().append(content);
		}).catch(() => {
			if (mine === token && guard()) panel.empty().append(error_state(load, __("Rapporten kunne ikke hentes. Sjekk perioden og prøv igjen.")));
		});
	};

	const ledger_route = (account) => route_to("hovedbok", { konto: account });

	async function resultat() {
		const [from, to] = range();
		const data = await call("enk_norge.reports.income_statement", { company, from_date: from, to_date: to, compare_previous_year: state.compare ? 1 : 0 });
		headline(__("Resultatregnskap"), period_text());
		const compare = Boolean(data.compare);
		const columns = [
			{ label: __("Konto") },
			{ label: compare ? __("Perioden") : __("Beløp"), align: "right" },
			...(compare ? [{ label: __("I fjor"), align: "right" }, { label: __("Endring"), align: "right", hide: true }] : []),
		];
		const rows = [];
		const extra = (current, previous) => (compare ? [amount_cell(previous), amount_cell(num(current) - num(previous))] : []);
		const section = (title, block, total_label) => {
			rows.push({ kind: "heading", label: title });
			if (!block.rows.length) rows.push({ cells: [text_cell(__("Ingen føringer i perioden")), amount_cell(0), ...extra(0, 0)] });
			for (const row of block.rows) rows.push({ cells: [link_cell(account_label(row), ledger_route(row.account)), amount_cell(row.amount), ...extra(row.amount, row.previous)] });
			rows.push({ kind: "sub", cells: [text_cell(total_label), amount_cell(block.total), ...extra(block.total, block.previous_total)] });
		};
		section(__("Inntekter"), data.income, __("Sum inntekter"));
		section(__("Kostnader"), data.expenses, __("Sum kostnader"));
		rows.push({ kind: "total", cells: [text_cell(num(data.result) >= 0 ? __("Overskudd") : __("Underskudd")), amount_cell(data.result), ...extra(data.result, data.previous_result)] });
		return report_block({
			title: __("Resultatregnskap"),
			note: compare ? __("Perioden {0}, mot {1}.", [period_text(), `${user_date(data.compare.from_date)} – ${user_date(data.compare.to_date)}`]) : period_text(),
			columns,
			rows,
			filename: `resultat-${from}_${to}`,
		});
	}

	async function balanse() {
		const [, to] = range();
		const data = await call("enk_norge.reports.balance_sheet", { company, as_of: to, compare_previous_year: state.compare ? 1 : 0 });
		headline(__("Balanse"), `${__("per")} ${user_date(to)}`);
		const compare = Boolean(data.compare_as_of);
		const columns = [
			{ label: __("Konto") },
			{ label: user_date(data.as_of), align: "right" },
			...(compare ? [{ label: user_date(data.compare_as_of), align: "right" }] : []),
		];
		const rows = [];
		const extra = (previous) => (compare ? [amount_cell(previous)] : []);
		const block = (title, source, total_label, add = null) => {
			rows.push({ kind: "heading", label: title });
			for (const row of source.rows) rows.push({ cells: [link_cell(account_label(row), ledger_route(row.account)), amount_cell(row.amount), ...extra(row.previous)] });
			if (add) rows.push({ cells: [text_cell(add.label), amount_cell(add.amount), ...extra(add.previous)] });
			rows.push({ kind: "sub", cells: [text_cell(total_label), amount_cell(num(source.total) + (add ? num(add.amount) : 0)), ...extra(num(source.previous_total) + (add ? num(add.previous) : 0))] });
			return [num(source.total) + (add ? num(add.amount) : 0), num(source.previous_total) + (add ? num(add.previous) : 0)];
		};
		const [assets] = block(__("Eiendeler"), data.assets, __("Sum eiendeler"));
		const [equity, equity_previous] = block(__("Egenkapital"), data.equity, __("Sum egenkapital"), { label: __("Resultat hittil"), amount: data.result_to_date, previous: data.previous_result_to_date });
		const [liabilities, liabilities_previous] = block(__("Gjeld"), data.liabilities, __("Sum gjeld"));
		rows.push({ kind: "total", cells: [text_cell(__("Sum gjeld og egenkapital")), amount_cell(equity + liabilities), ...extra(equity_previous + liabilities_previous)] });
		const holder = $(`<div></div>`);
		if (!data.balanced) holder.append(`<p class="enk-report-warning" role="alert">${esc(__("Balansen går ikke opp: eiendeler {0}, gjeld og egenkapital {1}. Si fra, så må regnskapet sjekkes.", [fmt(assets), fmt(equity + liabilities)]))}</p>`);
		holder.append(report_block({ title: __("Balanse"), columns, rows, filename: `balanse-${to}` }));
		return holder;
	}

	function trial_table(data, title, filename) {
		const rows = data.rows.map((row) => ({
			cells: [link_cell(row.number || "", ledger_route(row.account)), link_cell(row.name, ledger_route(row.account)), amount_cell(row.opening, { blank_zero: true }), amount_cell(row.debit, { blank_zero: true }), amount_cell(row.credit, { blank_zero: true }), amount_cell(row.closing)],
		}));
		rows.push({ kind: "total", cells: [text_cell(""), text_cell(__("Sum")), amount_cell(data.totals.opening), amount_cell(data.totals.debit), amount_cell(data.totals.credit), amount_cell(data.totals.closing)] });
		return report_block({
			title,
			columns: [{ label: __("Konto") }, { label: __("Navn") }, { label: __("Inngående"), align: "right", hide: true }, { label: __("Debet"), align: "right", hide: true }, { label: __("Kredit"), align: "right", hide: true }, { label: __("Utgående"), align: "right" }],
			rows,
			filename,
		});
	}

	async function saldobalanse() {
		const [from, to] = range();
		const data = await call("enk_norge.reports.trial_balance", { company, from_date: from, to_date: to });
		headline(__("Saldobalanse"), period_text());
		const holder = $(`<div></div>`);
		if (!data.rows.length) return holder.append(state_block({ title: __("Ingen føringer i perioden"), text: __("Velg en annen periode, eller før noen bilag.") }));
		holder.append(`<p class="${data.balanced ? "enk-report-ok" : "enk-report-warning"}" role="${data.balanced ? "status" : "alert"}">${esc(data.balanced ? __("Saldobalansen går opp: debet og kredit er like store.") : __("Saldobalansen går ikke opp. Si fra, så må regnskapet sjekkes."))}</p>`);
		holder.append(trial_table(data, __("Saldobalanse"), `saldobalanse-${from}_${to}`));
		return holder;
	}

	async function hovedbok() {
		const [from, to] = range();
		const trial = await call("enk_norge.reports.trial_balance", { company, from_date: from, to_date: to });
		headline(__("Hovedbok"), period_text());
		const holder = $(`<div></div>`);
		const accounts = trial.rows.map((row) => ({ account: row.account, label: account_label(row) }));
		if (state.account && !accounts.some((item) => item.account === state.account)) {
			const extra_data = await call("enk_norge.reports.general_ledger", { company, account: state.account, from_date: from, to_date: to });
			accounts.push({ account: state.account, label: account_label(extra_data) });
		}
		const select = $(`<div class="enk-field enk-ledger-pick"><label for="enk-ledger-account">${__("Konto")}</label>
			<select id="enk-ledger-account" class="form-control"><option value="">${esc(__("Velg konto"))}</option>${accounts.map((item) => `<option value="${esc(item.account)}">${esc(item.label)}</option>`).join("")}</select></div>`);
		select.find("select").val(state.account).on("change", (event) => {
			state.account = event.target.value;
			remember();
			load();
		});
		holder.append(select);
		if (!state.account) {
			holder.append(accounts.length
				? `<p class="enk-report-note">${esc(__("Velg en konto, eller trykk på en konto under, for å se føringene."))}</p>`
				: "");
			holder.append(accounts.length ? trial_table(trial, __("Kontoer med saldo eller bevegelse"), `kontoer-${from}_${to}`) : state_block({ title: __("Ingen føringer i perioden"), text: __("Velg en annen periode, eller før noen bilag.") }));
			return holder;
		}
		const data = await call("enk_norge.reports.general_ledger", { company, account: state.account, from_date: from, to_date: to });
		const rows = [{ kind: "sub", cells: [text_cell(user_date(from)), text_cell(__("Inngående saldo")), text_cell(""), amount_cell(0, { blank_zero: true }), amount_cell(0, { blank_zero: true }), amount_cell(data.opening)] }];
		for (const row of data.rows) {
			rows.push({
				cells: [text_cell(user_date(row.posting_date)), document_cell(row.doctype, row.name), text_cell([row.party, row.remarks].filter(Boolean).join(" · ")), amount_cell(row.debit, { blank_zero: true }), amount_cell(row.credit, { blank_zero: true }), amount_cell(row.balance)],
			});
		}
		rows.push({ kind: "total", cells: [text_cell(""), text_cell(__("Sum og utgående saldo")), text_cell(""), amount_cell(data.total_debit), amount_cell(data.total_credit), amount_cell(data.closing)] });
		holder.append(report_block({
			title: `${account_label(data)} · ${period_text()}`,
			columns: [{ label: __("Dato") }, { label: __("Bilag") }, { label: __("Tekst"), hide: true }, { label: __("Debet"), align: "right" }, { label: __("Kredit"), align: "right" }, { label: __("Saldo"), align: "right" }],
			rows,
			filename: `hovedbok-${data.number || "konto"}-${from}_${to}`,
			note: data.truncated ? __("Kontoen har flere føringer enn det som vises her. Velg en kortere periode.") : "",
		}));
		headline(`${__("Hovedbok")} ${account_label(data)}`, period_text());
		return holder;
	}

	async function journal() {
		const [from, to] = range();
		const first = await call("enk_norge.reports.journal", { company, from_date: from, to_date: to, start: 0, limit: JOURNAL_PAGE });
		headline(__("Bilagsjournal"), period_text());
		const holder = $(`<div></div>`);
		if (!first.rows.length) return holder.append(state_block({ title: __("Ingen bilag i perioden"), text: __("Velg en annen periode, eller før noen bilag."), action_label: __("Lag annet bilag"), onaction: () => app.go(journal_route()) }));
		const columns = [{ label: __("Dato") }, { label: __("Bilag og konto") }, { label: __("Motpart og tekst"), hide: true }, { label: __("Debet"), align: "right" }, { label: __("Kredit"), align: "right" }];
		const voucher_rows = (rows) => rows.flatMap((row) => [
			{ kind: "voucher", cells: [text_cell(user_date(row.posting_date)), document_cell(row.doctype, row.name, `${row.name}`), text_cell(row.remarks || ""), amount_cell(row.debit), amount_cell(row.credit)] },
			...row.lines.map((line) => ({ kind: "line", cells: [text_cell(""), text_cell(account_label(line)), text_cell(line.party || ""), amount_cell(line.debit, { blank_zero: true }), amount_cell(line.credit, { blank_zero: true })] })),
		]);
		let loaded = first.rows.length;
		const block = report_block({
			title: `${__("Bilagsjournal")} · ${period_text()}`,
			columns,
			rows: voucher_rows(first.rows),
			filename: `bilagsjournal-${from}_${to}`,
			rows_for_csv: async () => {
				const all = [];
				for (let start = 0; start < first.total; start += 200) {
					all.push(...(await call("enk_norge.reports.journal", { company, from_date: from, to_date: to, start, limit: 200 })).rows);
				}
				return voucher_rows(all);
			},
		});
		const more = $(`<div class="enk-report-more"><span class="enk-muted"></span><button type="button" class="btn btn-default btn-sm">${__("Vis flere")}</button></div>`);
		const update_more = () => {
			more.find("span").text(__("Viser {0} av {1} bilag", [loaded, first.total]));
			more.find("button").prop("hidden", loaded >= first.total);
		};
		more.find("button").on("click", async () => {
			const next = await call("enk_norge.reports.journal", { company, from_date: from, to_date: to, start: loaded, limit: JOURNAL_PAGE });
			loaded += next.rows.length;
			block.find("tbody").append(voucher_rows(next.rows).map((row) => row_html(row, columns)).join(""));
			update_more();
		});
		update_more();
		holder.append(block, more);
		return holder;
	}

	// Bokført salg uten MVA per kunde, produkt og fast faktura. Kreditnotaer er trukket fra.
	async function salg() {
		const [from, to] = range();
		const data = await call("enk_norge.reports.sales", { company, from_date: from, to_date: to });
		headline(__("Salg"), period_text());
		const holder = $(`<div></div>`);
		if (!data.invoices) {
			return holder.append(state_block({ title: __("Ingen bokført salg i perioden"), text: __("Velg en annen periode. Kladder telles ikke med før de er bokført.") }));
		}
		const recurring_total = data.recurring.filter((row) => row.key).reduce((sum, row) => sum + num(row.amount), 0);
		holder.append($(`<div class="enk-summary"></div>`).append(stat_row([
			{ label: __("Salg uten MVA"), value: format_nok(data.total) },
			{ label: __("Fra faste fakturaer"), value: format_nok(recurring_total) },
			{ label: __("Fakturaer"), value: String(data.invoices) },
		])));
		const block = (title, rows, label, empty_label, filename, route) => report_block({
			title,
			columns: [{ label }, { label: __("Beløp"), align: "right" }],
			rows: [
				...rows.map((row) => ({ cells: [row.key && route ? link_cell(row.label || row.key, route(row.key)) : text_cell(row.key ? row.label || row.key : empty_label), amount_cell(row.amount)] })),
				{ kind: "total", cells: [text_cell(__("Sum")), amount_cell(data.total)] },
			],
			filename: `${filename}-${data.from_date}-${data.to_date}`,
		});
		holder.append(
			block(__("Per kunde"), data.customers, __("Kunde"), "", "salg-per-kunde", (key) => ["kontakter", "Customer", key]),
			block(__("Per produkt"), data.products, __("Produkt"), __("Uten produkt"), "salg-per-produkt", (key) => ["produkter", key, "rediger"]),
			block(__("Per fast faktura"), data.recurring, __("Fast faktura"), __("Andre fakturaer"), "salg-per-fast-faktura", (key) => ["salg", "faste", key]),
		);
		return holder;
	}

	async function reskontro(method) {
		const customers = method === "receivables";
		const data = await call(`enk_norge.reports.${method}`, { company, as_of: state.as_of });
		headline(customers ? __("Kundereskontro") : __("Leverandørreskontro"), `${__("per")} ${user_date(data.as_of)}`);
		const holder = $(`<div></div>`);
		const buckets = [
			{ key: "not_due", label: __("Ikke forfalt"), tone: "ok" },
			{ key: "days_1_30", label: __("1–30 dager"), tone: "1" },
			{ key: "days_31_60", label: __("31–60 dager"), tone: "2" },
			{ key: "days_61_90", label: __("61–90 dager"), tone: "3" },
			{ key: "days_over_90", label: __("Over 90 dager"), tone: "4" },
		];
		if (!data.parties.length) {
			return holder.append(state_block({
				title: customers ? __("Ingen åpne kundefakturaer") : __("Ingen åpne leverandørfakturaer"),
				text: customers ? __("Ingen kunder skylder deg penger per denne datoen.") : __("Du skylder ingen leverandører penger per denne datoen."),
			}));
		}
		const overdue = buckets.slice(1).reduce((sum, bucket) => sum + num(data.buckets[bucket.key]), 0);
		holder.append($(`<div class="enk-summary"></div>`).append(stat_row([
			{ label: customers ? __("Kundene skylder deg") : __("Du skylder leverandørene"), value: format_nok(data.total) },
			{ label: __("Ikke forfalt"), value: format_nok(data.buckets.not_due) },
			{ label: __("Forfalt"), value: format_nok(overdue), tone: overdue > 0 && customers ? "danger" : "" },
		])));
		const total = buckets.reduce((sum, bucket) => sum + Math.max(num(data.buckets[bucket.key]), 0), 0);
		if (total > 0) {
			holder.append(`<div class="enk-aging" role="img" aria-label="${esc(__("Aldersfordeling: {0}", [buckets.map((bucket) => `${bucket.label} ${fmt(data.buckets[bucket.key])}`).join(", ")]))}">${buckets.map((bucket) => `<span class="is-${bucket.tone}" style="flex-grow:${Math.max(num(data.buckets[bucket.key]), 0)}"></span>`).join("")}</div>`);
		}
		const party_label = customers ? __("Kunde") : __("Leverandør");
		const matrix = data.parties.map((party) => {
			const by = Object.fromEntries(buckets.map((bucket) => [bucket.key, 0]));
			for (const row of party.rows) by[row.bucket] += num(row.outstanding);
			return { kind: "", cells: [text_cell(party.party_name), ...buckets.map((bucket) => amount_cell(by[bucket.key], { blank_zero: true })), amount_cell(party.outstanding)] };
		});
		matrix.push({ kind: "total", cells: [text_cell(__("Sum")), ...buckets.map((bucket) => amount_cell(data.buckets[bucket.key])), amount_cell(data.total)] });
		holder.append(report_block({
			title: __("Aldersfordeling"),
			note: __("Dager er regnet fra forfallsdato til {0}.", [user_date(data.as_of)]),
			columns: [{ label: party_label }, ...buckets.map((bucket) => ({ label: bucket.label, align: "right", hide: true })), { label: __("Sum"), align: "right" }],
			rows: matrix,
			filename: `${customers ? "kundereskontro" : "leverandorreskontro"}-aldersfordeling-${data.as_of}`,
		}));
		const rows = [];
		for (const party of data.parties) {
			rows.push({ kind: "heading", label: `${party.party_name} · ${format_nok(party.outstanding)}` });
			for (const row of party.rows) {
				const foreign = row.currency && row.currency !== "NOK" ? ` (${fmt(row.outstanding_in_currency)} ${row.currency})` : "";
				rows.push({
					cells: [
						document_cell(row.doctype, row.name, row.bill_no ? `${row.name} · ${row.bill_no}` : row.name),
						text_cell(user_date(row.posting_date)),
						text_cell(user_date(row.due_date)),
						text_cell(row.days_overdue ? `${row.days_overdue}` : ""),
						{ html: `${esc(fmt(row.outstanding))}${esc(foreign)}`, text: csv_number(row.outstanding) },
					],
				});
			}
		}
		holder.append(report_block({
			title: __("Åpne poster"),
			columns: [{ label: __("Bilag") }, { label: __("Dato"), hide: true }, { label: __("Forfall") }, { label: __("Dager over"), align: "right", hide: true }, { label: __("Åpent beløp"), align: "right" }],
			rows,
			filename: `${customers ? "kundereskontro" : "leverandorreskontro"}-${data.as_of}`,
		}));
		return holder;
	}

	draw_controls();
	load();
}
