// Timer. Foreløpig side med inngangene til dagens timedialoger. Den fulle timevisningen
// (hurtigføring, faner og redigering per rad) bygges i en senere runde.
import { actions } from "../actions.js";
import { page_header, section, stat_row, task_list } from "../components.js";
import { format_hours, format_nok, num } from "../format.js";

export function render_hours(app) {
	const guard = app.guard();
	app.body.append(
		page_header({ title: __("Timer"), subtitle: __("Før timene dine, og fakturer dem samlet per kunde."), actions: [{ label: __("Før timer"), primary: true, icon: "add", onclick: () => actions.log_hours(app) }] }),
		section(__("Hva vil du gjøre?"), task_list([
			{ title: __("Før timer"), text: __("Skriv inn kunde, dato, timer og pris."), onclick: () => actions.log_hours(app) },
			{ title: __("Fakturer timer"), text: __("Samle ufakturerte timer for en kunde i en fakturakladd."), onclick: () => actions.invoice_hours(app) },
		])),
	);
	const holder = $(`<div></div>`);
	app.body.append(holder);
	frappe.call({
		method: "enk_norge.hours.open_hours",
		args: { company: app.company() },
		callback: (response) => {
			if (!guard()) return;
			const groups = response.message || [];
			if (!groups.length) return;
			holder.append(section(__("Ufakturert"), stat_row([
				{ label: __("Timer"), value: format_hours(groups.reduce((sum, group) => sum + num(group.hours), 0)) },
				{ label: __("Beløp uten MVA"), value: format_nok(groups.reduce((sum, group) => sum + num(group.amount), 0)) },
				{ label: __("Kunder"), value: String(groups.length) },
			])));
		},
	});
}
