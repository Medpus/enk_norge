// Salg: fakturaer med faner, sum utestående og forfalt øverst.
import { actions } from "../actions.js";
import { format_nok } from "../format.js";
import { render_sale_form } from "../editors/sale.js";
import { render_invoice_list } from "./invoice_list.js";
import { render_quotes, sales_nav } from "./quotes.js";
import { render_recurring } from "./recurring.js";

export function render_sales(app, parts = []) {
	if (parts[1] === "ny") {
		render_sale_form(app);
		return;
	}
	if (parts[1] && parts[2] === "rediger") {
		render_sale_form(app, parts[1]);
		return;
	}
	if (parts[1] === "faste") {
		render_recurring(app, parts);
		return;
	}
	if (parts[1] === "tilbud") {
		render_quotes(app);
		return;
	}
	render_invoice_list(app, {
		nav: sales_nav("invoices"),
		kind: "sales",
		variant: "sales",
		title: __("Salg"),
		new_label: __("Ny faktura"),
		on_new: () => actions.new_sale(app),
		search_placeholder: __("Søk på fakturanummer eller kunde"),
		tabs: [
			{ key: "alle", label: __("Alle"), status: "", empty: { title: __("Ingen fakturaer ennå"), text: __("Lag den første fakturaen, så dukker den opp her.") } },
			{ key: "kladder", label: __("Kladder"), status: "draft", empty: { title: __("Ingen kladder"), text: __("Kladder er fakturaer du ikke har bokført ennå.") } },
			{ key: "ubetalt", label: __("Ubetalt"), status: "unpaid", empty: { title: __("Ingen ubetalte fakturaer"), text: __("Bokførte fakturaer som ikke er betalt, vises her.") } },
			{ key: "forfalt", label: __("Forfalt"), status: "overdue", empty: { title: __("Ingen forfalte fakturaer"), text: __("Fakturaer som er passert forfall, vises her.") } },
			{ key: "betalt", label: __("Betalt"), status: "paid", empty: { title: __("Ingen betalte fakturaer ennå"), text: __("Når en faktura er betalt, flyttes den hit.") } },
			{ key: "kreditnotaer", label: __("Kreditnotaer"), status: "credit_note", empty: { title: __("Ingen kreditnotaer"), text: __("En kreditnota retter opp en bokført faktura. Du lager den fra fakturaen.") } },
		],
		summary: (data) => [
			{ label: __("Utestående"), value: format_nok(data.outstanding) },
			{ label: __("Forfalt"), value: format_nok(data.overdue), tone: Number(data.overdue) > 0 ? "danger" : "" },
		],
	});
}
