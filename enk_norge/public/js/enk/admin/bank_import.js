// Bankimport fra CSV som egen side: velg fil, importer og se hva som ble lest inn.
import { transactions_table } from "./bank_tables.js";
import { call, file_field, form_page, get_list, note } from "./common.js";
import { section, stat_row } from "../components.js";
import { form_footer, form_section } from "../forms.js";
import { esc } from "../format.js";

const EXAMPLE = [
	"transaction_id,date,amount,currency,description,balance",
	"T-1001,2026-03-02,12500.00,NOK,Innbetaling faktura 1001,12500.00",
	"T-1002,2026-03-04,-349.00,NOK,Programvareabonnement,12151.00",
	"T-1003,2026-03-09,-85.50,NOK,Bankgebyr,12065.50",
].join("\n");

export function render_bank_import(app) {
	const company = app.company();
	const page = form_page(app, {
		title: __("Importer bankutskrift"),
		subtitle: __("Les inn kontobevegelsene fra nettbanken som en CSV-fil."),
		back: { label: __("Bank"), route: ["bank"] },
	});
	const result = $(`<div></div>`);
	const intro = note({
		title: __("Hva skjer med filen?"),
		text: __("Hver linje blir en banklinje som venter på avstemming. Importen bokfører ingenting selv. Filen lagres som privat bilag, og samme fil kan ikke importeres to ganger."),
	});
	page.append(intro);

	const upload = form_section({ title: __("Fil fra banken") });
	const file = file_field({
		label: __("CSV-fil"),
		accept: ".csv,text/csv",
		required: true,
		help: __("UTF-8 CSV med kolonnene transaction_id, date, amount, currency og description. Dato som åååå-mm-dd, beløp med punktum og to desimaler, negative beløp er penger ut. Bare NOK. Kolonnen balance (saldo etter linjen) er valgfri og brukes til saldokontrollen."),
	});
	file.el.addClass("is-wide");
	upload.body.append(file.el);
	const example = $(`<details class="enk-example"><summary>${esc(__("Se et eksempel på filen"))}</summary>
		<pre>${esc(EXAMPLE)}</pre>
		<button type="button" class="btn btn-default btn-sm">${esc(__("Last ned eksempelfil"))}</button>
	</details>`);
	example.find("button").on("click", () => {
		const url = URL.createObjectURL(new Blob([EXAMPLE], { type: "text/csv" }));
		const link = $(`<a download="eksempel-bankutskrift.csv" href="${url}"></a>`).appendTo(document.body);
		link[0].click();
		link.remove();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	});
	upload.el.append(example);
	page.append(upload.el, result);

	const footer = form_footer({
		actions: [
			{ label: __("Avbryt"), onclick: () => app.go(["bank"]) },
			{ label: __("Importer"), primary: true, onclick: () => submit() },
		],
	});
	app.body.append(footer.el);

	const submit = async () => {
		if (!file.valid()) return file.focus();
		footer.set_busy(true);
		try {
			const outcome = await call("enk_norge.banking.import_bank_csv", { company, file_url: file.get().file_url }, { message: __("Leser inn bankutskriften") });
			await show_result(outcome);
		} catch (error) {
			// Serverens melding er allerede vist.
		} finally {
			footer.set_busy(false);
		}
	};

	const show_result = async (outcome) => {
		const created = outcome.created || [];
		const reused = outcome.reused || [];
		upload.el.remove();
		intro.remove();
		footer.el.remove();
		result.empty().append(
			stat_row([
				{ label: __("Nye banklinjer"), value: String(created.length) },
				{ label: __("Fantes fra før"), value: String(reused.length) },
				{ label: __("Linjer i filen"), value: String(created.length + reused.length) },
			]),
			note({
				title: created.length ? __("Importen er ferdig") : __("Ingenting nytt å importere"),
				text: created.length
					? __("Linjene venter på avstemming. Ingenting er bokført ennå.")
					: __("Alle linjene fantes fra før, så ingenting ble endret."),
			}),
		);
		const waiting = await call("enk_norge.bank_reconcile.bank_status", { company }, { type: "GET", freeze: false }).then((status) => status.open, () => 0);
		const label = waiting ? __("Gå til avstemming, {0} linjer igjen", [waiting]) : __("Gå til avstemming");
		const link = $(`<a class="btn btn-primary btn-sm" href="/desk/enk-norge/bank?fane=avstem" data-enk-route='${esc(JSON.stringify(["bank", { fane: "avstem" }]))}'>${esc(label)}</a>`);
		app.body.find(".enk-header-actions").append(link);
		const names = [...created, ...reused];
		if (!names.length) return;
		const rows = await get_list("Bank Transaction", {
			filters: { name: ["in", names] },
			fields: ["name", "date", "description", "deposit", "withdrawal", "status", "transaction_id"],
			order_by: "date desc",
			limit: 500,
		});
		result.append(section(__("Linjene i filen"), transactions_table(rows)));
	};
}
