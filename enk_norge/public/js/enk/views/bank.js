// Bank: avstemming av banklinjer mot regnskapet, avstemte linjer og posteringer på bankkontoen.
// Underssider: bank/import, bank/innskudd og bank/utbetaling.
import { call, data_table, get_list } from "../admin/common.js";
import { render_bank_import } from "../admin/bank_import.js";
import { render_done, render_open } from "../admin/bank_reconcile.js";
import { render_postings } from "../admin/bank_postings.js";
import { render_owner_transfer } from "../admin/bank_transfer.js";
import { render_settlement } from "../admin/bank_settlement.js";
import { error_state, page_header, skeleton_rows, tabs } from "../components.js";
import { esc, format_nok, num, user_date } from "../format.js";

const TAB_KEYS = ["avstem", "avstemt", "posteringer"];
// Eldre lenker brukte andre faner.
const OLD_TABS = { betalinger: "posteringer", bankhendelser: "avstemt", importer: "avstemt" };

export function render_bank(app, parts) {
	const page = parts[1];
	if (page === "import") return render_bank_import(app);
	if (page === "innskudd") return render_owner_transfer(app);
	if (page === "utbetaling") return render_settlement(app);
	return render_bank_home(app);
}

// Én rolig linje: bank i regnskapet, saldokontroll mot filen og hvor mange linjer som gjenstår.
function summary_html(status, bank_balance) {
	const check = status.check;
	let control = `<span class="enk-muted">${esc(__("Legg til en saldokolonne (balance) i bankfilen for å kontrollere mot banken."))}</span>`;
	let tone = "";
	if (check) {
		const diff = num(check.difference);
		const date = user_date(check.date);
		if (Math.abs(diff) < 0.005) {
			tone = "is-ok";
			control = esc(__("Stemmer med banken per {0}", [date]));
		} else {
			tone = "is-warn";
			control = esc(__("Avviker {0} fra banken per {1}", [format_nok(Math.abs(diff)), date]))
				+ `<small>${esc(__("Banken viser {0}, regnskapet {1}.", [format_nok(check.bank), format_nok(check.ledger)]))} ${esc(status.open
					? __("Avviket skyldes trolig linjer som ikke er avstemt ennå.")
					: __("Alle linjer er avstemt, så sjekk inngående saldo og betalinger som ikke står i bankfilen."))}</small>`;
		}
	}
	return `<div class="enk-recon-figures">
		<div><span class="enk-recon-figure-label">${esc(__("Bank i regnskapet"))}</span><strong>${esc(bank_balance === null ? "" : format_nok(bank_balance))}</strong></div>
		<div class="enk-recon-check ${tone}"><span class="enk-recon-figure-label">${esc(__("Saldokontroll"))}</span><span>${control}</span></div>
		<div><span class="enk-recon-figure-label">${esc(__("Linjer igjen"))}</span><strong>${esc(String(status.open))}</strong></div>
	</div>`;
}

function render_bank_home(app) {
	const guard = app.guard();
	const company = app.company();
	const go = (...route) => () => app.go(["bank", ...route]);
	app.body.append(page_header({
		title: __("Bank"),
		subtitle: __("Avstem bankutskriften mot regnskapet."),
		actions: [
			{ label: __("Importer bankutskrift"), primary: true, icon: "upload", onclick: go("import") },
			{
				label: __("Ny"),
				icon: "add",
				menu: [
					{ label: __("Innskudd eller uttak"), onclick: go("innskudd") },
					{ label: __("Utbetaling fra Stripe e.l."), onclick: go("utbetaling") },
				],
			},
		],
	}));
	const summary = $(`<div class="enk-surface enk-recon-summary" aria-live="polite">${skeleton_rows(1)}</div>`);
	const panel = $(`<div class="enk-panel" role="tabpanel"></div>`);
	const holder = $(`<div class="enk-tabs-gap enk-bank-tabs"></div>`);
	app.body.append(summary, holder, panel);

	const ctx = { app, company, guard, status: null, bank_balance: null, tab: null };
	let tab_bar = null;
	const draw = () => {
		panel.attr({ id: tab_bar.panel_id, "aria-labelledby": tab_bar.labelled_by() }).empty();
		if (ctx.tab === "avstem") render_open(ctx, panel);
		else if (ctx.tab === "avstemt") {
			render_done(ctx, panel);
			imports(app, panel, company, guard);
		} else render_postings(ctx, panel);
	};
	const show_status = () => {
		summary.empty().append(summary_html(ctx.status, ctx.bank_balance));
		tab_bar?.set_counts({ avstem: ctx.status.open || undefined });
	};
	// reload: tegn fanen på nytt, for eksempel etter angre.
	ctx.changed = async (reload = false) => {
		try {
			ctx.status = await call("enk_norge.bank_reconcile.bank_status", { company }, { type: "GET", freeze: false });
			ctx.bank_balance = num((await app.load_dashboard(true)).bank_balance);
		} catch (error) {
			return;
		}
		if (!guard()) return;
		show_status();
		if (reload) draw();
	};

	Promise.all([
		call("enk_norge.bank_reconcile.bank_status", { company }, { type: "GET", freeze: false }),
		app.load_dashboard(),
	]).then(([status, dashboard]) => {
		if (!guard()) return;
		ctx.status = status;
		ctx.bank_balance = num(dashboard.bank_balance);
		const asked = app.query().get("fane");
		const wanted = OLD_TABS[asked] || asked;
		ctx.tab = TAB_KEYS.includes(wanted) ? wanted : status.open > 0 ? "avstem" : status.total > 0 ? "avstemt" : "avstem";
		tab_bar = tabs({
			items: [
				{ key: "avstem", label: __("Avstem"), count: status.open || undefined },
				{ key: "avstemt", label: __("Avstemt") },
				{ key: "posteringer", label: __("Posteringer") },
			],
			active: ctx.tab,
			label: __("Bank"),
			onchange: (key) => {
				ctx.tab = key;
				app.set_query({ fane: key === "avstem" ? "" : key });
				draw();
			},
		});
		summary.empty().append(summary_html(status, ctx.bank_balance));
		holder.append(tab_bar.el);
		draw();
	}).catch(() => {
		if (guard()) summary.empty().append(error_state(() => app.route(), __("Banken kunne ikke hentes nå. Prøv igjen.")));
	});
}

// Importhistorikk nederst under Avstemt. Uten importer vises ingenting, siden Avstem forklarer starten.
function imports(app, panel, company, guard) {
	const holder = $(`<section class="enk-recon-imports"></section>`).appendTo(panel);
	get_list("ENK Bank Import", {
		filters: { company, docstatus: 1 },
		fields: ["name", "source_file_name", "row_count", "creation"],
		order_by: "creation desc",
	}).then((rows) => {
		if (!guard() || !rows.length) return;
		holder.append(`<h2 class="enk-recon-subhead">${esc(__("Tidligere importer"))}</h2><p class="enk-tab-intro">${esc(__("Bankfilene du har lest inn. Samme fil kan ikke importeres to ganger."))}</p>`);
		holder.append(data_table({
			caption: __("Importer"),
			columns: [{ label: __("Fil"), primary: true }, { label: __("Importert") }, { label: __("Linjer"), align: "end" }],
			rows: rows.map((row) => [row.source_file_name || row.name, user_date(String(row.creation).slice(0, 10)), String(row.row_count)]),
		}));
	}).catch(() => {});
}
