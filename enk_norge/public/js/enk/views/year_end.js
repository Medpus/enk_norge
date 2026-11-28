// Årsoppgjør. Foreløpig side med inngangene til dagens dialoger for årsrapport, utstyr og SAF-T.
// De fulle skjermbildene bygges i en senere runde.
import { page_header, section, task_list } from "../components.js";

export function render_year_end(app) {
	const company = app.company();
	const legacy = app.legacy;
	app.body.append(
		page_header({ title: __("Årsoppgjør"), subtitle: __("Årsrapport, utstyr og avskrivning, og eksport til regnskapskontroll.") }),
		section(__("Årsrapport"), task_list([
			{ title: __("Lag årsrapport"), text: __("Bygger et kontrollgrunnlag for skattemeldingen fra regnskapet."), onclick: () => legacy.open_year_report_dialog(company) },
			{ title: __("Årsrapporter"), text: __("Se rapporter du har laget tidligere."), href: "/desk/enk-year-report" },
		])),
		section(__("Utstyr og avskrivning"), task_list([
			{ title: __("Opprett saldogruppe"), text: __("Utstyr du skriver av over flere år."), onclick: () => legacy.open_tax_pool_dialog(company) },
			{ title: __("Saldogrupper"), text: __("Se saldogruppene for året."), onclick: () => frappe.set_route("List", "ENK Tax Pool", "List", { company, income_year: 2026 }) },
			{ title: __("Lag avskrivning"), text: __("Lager en postering for årets avskrivning av utstyr."), onclick: () => legacy.open_created_draft(null, "enk_norge.year_end.create_depreciation_journal_entry_draft", { company, income_year: 2026 }) },
			{ title: __("Salg eller uttak av utstyr"), text: __("Når du har solgt utstyret eller tatt det ut av foretaket."), onclick: () => legacy.open_asset_disposal_dialog(company) },
		])),
		section(__("Eksport"), task_list([
			{ title: __("Eksporter SAF-T"), text: __("Laster ned regnskapet som SAF-T-fil for en periode."), onclick: () => legacy.open_saft_dialog(company) },
		])),
	);
}
