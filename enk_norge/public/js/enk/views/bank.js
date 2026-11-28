// Bank. Foreløpig side med inngangene til dagens bankdialoger, bankbeholdningen og
// betalinger og posteringer. Den fulle bankvisningen bygges i en senere runde.
import { document_list, page_header, section, stat_row, task_list } from "../components.js";
import { format_nok } from "../format.js";

export function render_bank(app) {
	const guard = app.guard();
	const company = app.company();
	app.body.append(page_header({ title: __("Bank"), subtitle: __("Betalinger, bankimport og oppgjør.") }));
	const balance = $(`<div></div>`);
	app.body.append(
		balance,
		section(__("Hva vil du gjøre?"), task_list([
			{ title: __("Importer bankutskrift"), text: __("Les inn en CSV-fil fra banken."), onclick: () => app.legacy.open_bank_import_dialog(company) },
			{ title: __("Innskudd eller uttak"), text: __("Penger du setter inn i foretaket eller tar ut til deg selv."), onclick: () => app.legacy.open_owner_transfer_dialog(company) },
			{ title: __("Utbetaling fra Stripe e.l."), text: __("Når en betalingstjeneste har betalt ut for fakturaer du har bokført."), onclick: () => app.legacy.open_settlement_dialog(company) },
		])),
	);
	const list = $(`<div class="enk-panel"></div>`);
	app.body.append(section(__("Betalinger og posteringer"), list));
	document_list({
		target: list,
		args: { company, kind: "other" },
		variant: "mixed",
		empty: { title: __("Ingen betalinger eller posteringer ennå"), text: __("Betalinger du registrerer på fakturaer vises under fakturaen. Innskudd, uttak og oppgjør vises her.") },
	});
	app.load_dashboard().then((data) => {
		if (guard()) balance.append(stat_row([{ label: __("Bank i regnskapet"), value: format_nok(data.bank_balance) }]));
	}).catch(() => {});
}
