// Bank: beholdning i regnskapet, betalinger og posteringer, bankhendelser og importer.
// Underssider: bank/import, bank/innskudd og bank/utbetaling.
import { data_table, get_list } from "../admin/common.js";
import { transactions_table } from "../admin/bank_tables.js";
import { render_bank_import } from "../admin/bank_import.js";
import { render_owner_transfer } from "../admin/bank_transfer.js";
import { render_settlement } from "../admin/bank_settlement.js";
import { document_list, error_state, page_header, section, skeleton_rows, state_block, stat_row, tabs, task_list } from "../components.js";
import { esc, format_nok, user_date } from "../format.js";

const TAB_KEYS = ["betalinger", "bankhendelser", "importer"];

export function render_bank(app, parts) {
	const page = parts[1];
	if (page === "import") return render_bank_import(app);
	if (page === "innskudd") return render_owner_transfer(app);
	if (page === "utbetaling") return render_settlement(app);
	return render_bank_home(app);
}

function render_bank_home(app) {
	const guard = app.guard();
	const company = app.company();
	const go = (...route) => () => app.go(["bank", ...route]);
	app.body.append(page_header({
		title: __("Bank"),
		subtitle: __("Bankbeholdning, betalinger og oppgjør."),
		actions: [{
			label: __("Ny"),
			primary: true,
			icon: "add",
			menu: [
				{ label: __("Importer bankutskrift"), onclick: go("import") },
				{ label: __("Innskudd eller uttak"), onclick: go("innskudd") },
				{ label: __("Utbetaling fra Stripe e.l."), onclick: go("utbetaling") },
			],
		}],
	}));
	const balance = $(`<div class="enk-summary"></div>`);
	app.body.append(balance);
	app.body.append(section(__("Hva vil du gjøre?"), task_list([
		{ title: __("Importer bankutskrift"), text: __("Les inn en CSV-fil fra nettbanken. Importen legger bankhendelsene klare, men bokfører ingenting selv."), route: ["bank", "import"] },
		{ title: __("Innskudd eller uttak"), text: __("Penger du setter inn i foretaket fra privat konto, eller tar ut til deg selv."), route: ["bank", "innskudd"] },
		{ title: __("Utbetaling fra Stripe e.l."), text: __("Når Stripe, Vipps eller en lignende tjeneste har betalt ut penger for fakturaer du har bokført."), route: ["bank", "utbetaling"] },
	])));

	const query = app.query().get("fane");
	const state = { tab: TAB_KEYS.includes(query) ? query : "betalinger" };
	const panel = $(`<div class="enk-panel" role="tabpanel"></div>`);
	const tab_bar = tabs({
		items: [
			{ key: "betalinger", label: __("Betalinger og posteringer") },
			{ key: "bankhendelser", label: __("Bankhendelser") },
			{ key: "importer", label: __("Importer") },
		],
		active: state.tab,
		label: __("Bank"),
		onchange: (key) => {
			state.tab = key;
			app.set_query({ fane: key === "betalinger" ? "" : key });
			draw();
		},
	});
	const draw = () => {
		panel.attr({ id: tab_bar.panel_id, "aria-labelledby": tab_bar.labelled_by() }).empty();
		if (state.tab === "betalinger") payments(app, panel, company);
		else if (state.tab === "bankhendelser") bank_transactions(app, panel, company, guard);
		else imports(app, panel, company, guard);
	};
	app.body.append($(`<div class="enk-tabs-gap"></div>`).append(tab_bar.el), panel);
	draw();
	app.load_dashboard().then((data) => {
		if (guard()) balance.append(stat_row([{ label: __("Bank i regnskapet"), value: format_nok(data.bank_balance) }]));
	}).catch(() => {});
}

function payments(app, panel, company) {
	panel.append($(`<p class="enk-tab-intro">${esc(__("Betalinger du har registrert på fakturaer, og posteringer som innskudd, uttak og oppgjør. Trykk på en rad for å åpne bilaget."))}</p>`));
	const list = $(`<div></div>`).appendTo(panel);
	document_list({
		target: list,
		args: { company, kind: "other" },
		variant: "mixed",
		empty: {
			title: __("Ingen betalinger eller posteringer ennå"),
			text: __("Betalinger du registrerer på fakturaer vises her. Det samme gjør innskudd, uttak og oppgjør."),
			action_label: __("Innskudd eller uttak"),
			onaction: () => app.go(["bank", "innskudd"]),
		},
	});
}

function bank_transactions(app, panel, company, guard) {
	panel.append($(`<p class="enk-tab-intro">${esc(__("Linjene fra kontoutskriften du har importert. En bankhendelse er ikke bokført før den er knyttet til en betaling."))}</p>`));
	const holder = $(`<div>${skeleton_rows()}</div>`).appendTo(panel);
	const load = async () => {
		try {
			const rows = await get_list("Bank Transaction", {
				filters: { company, docstatus: 1 },
				fields: ["name", "date", "description", "deposit", "withdrawal", "status", "transaction_id"],
				order_by: "date desc, creation desc",
			});
			if (!guard()) return;
			holder.empty();
			if (!rows.length) {
				holder.append(state_block({
					title: __("Ingen bankhendelser ennå"),
					text: __("Importer en bankutskrift, så dukker linjene opp her."),
					action_label: __("Importer bankutskrift"),
					onaction: () => app.go(["bank", "import"]),
				}));
				return;
			}
			holder.append(transactions_table(rows));
		} catch (error) {
			if (guard()) holder.empty().append(error_state(() => { holder.html(skeleton_rows()); load(); }));
		}
	};
	load();
}

function imports(app, panel, company, guard) {
	panel.append($(`<p class="enk-tab-intro">${esc(__("Bankfilene du har lest inn. Samme fil kan ikke importeres to ganger."))}</p>`));
	const holder = $(`<div>${skeleton_rows(3)}</div>`).appendTo(panel);
	const load = async () => {
		try {
			const rows = await get_list("ENK Bank Import", {
				filters: { company, docstatus: 1 },
				fields: ["name", "source_file_name", "row_count", "creation"],
				order_by: "creation desc",
			});
			if (!guard()) return;
			holder.empty();
			if (!rows.length) {
				holder.append(state_block({
					title: __("Ingen importer ennå"),
					text: __("Last opp en CSV-fil fra nettbanken for å komme i gang."),
					action_label: __("Importer bankutskrift"),
					onaction: () => app.go(["bank", "import"]),
				}));
				return;
			}
			holder.append(data_table({
				caption: __("Importer"),
				columns: [{ label: __("Fil"), primary: true }, { label: __("Importert") }, { label: __("Linjer"), align: "end" }],
				rows: rows.map((row) => [row.source_file_name || row.name, user_date(String(row.creation).slice(0, 10)), String(row.row_count)]),
			}));
		} catch (error) {
			if (guard()) holder.empty().append(error_state(() => { holder.html(skeleton_rows(3)); load(); }));
		}
	};
	load();
}
