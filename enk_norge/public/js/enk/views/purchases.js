// Kjøp: kjøp og utgifter med faner.
import { actions } from "../actions.js";
import { format_nok } from "../format.js";
import { render_purchase_form } from "../editors/purchase.js";
import { render_invoice_list } from "./invoice_list.js";

export function render_purchases(app, parts = []) {
	if (parts[1] === "ny") {
		render_purchase_form(app);
		return;
	}
	if (parts[1] && parts[2] === "rediger") {
		render_purchase_form(app, parts[1]);
		return;
	}
	render_invoice_list(app, {
		kind: "purchases",
		variant: "purchases",
		title: __("Kjøp"),
		new_label: __("Nytt kjøp"),
		on_new: () => actions.new_purchase(app),
		search_placeholder: __("Søk på nummer eller leverandør"),
		tabs: [
			{ key: "alle", label: __("Alle"), status: "", empty: { title: __("Ingen kjøp ennå"), text: __("Registrer et kjøp eller en utgift, så dukker det opp her.") } },
			{ key: "kladder", label: __("Kladder"), status: "draft", empty: { title: __("Ingen kladder"), text: __("Kladder er kjøp du ikke har bokført ennå.") } },
			{ key: "ubetalt", label: __("Ubetalt"), status: "unpaid", empty: { title: __("Ingen ubetalte kjøp"), text: __("Bokførte kjøp som ikke er betalt, vises her.") } },
			{ key: "betalt", label: __("Betalt"), status: "paid", empty: { title: __("Ingen betalte kjøp ennå"), text: __("Når et kjøp er betalt, flyttes det hit.") } },
			{ key: "kreditnotaer", label: __("Kreditnotaer"), status: "credit_note", empty: { title: __("Ingen kreditnotaer"), text: __("En kreditnota retter opp et bokført kjøp. Du lager den fra kjøpet.") } },
			{ key: "mangler-kvittering", label: __("Mangler kvittering"), status: "missing_receipt", empty: { title: __("Alle kjøp har kvittering"), text: __("Kjøp uten vedlagt bilde eller PDF vises her.") } },
		],
		// Samme nøkkeltallrad som Salg: det som skal betales, og det som mangler kvittering.
		summary: (data) => [
			{ label: __("Ubetalt"), value: format_nok(data.outstanding) },
			{ label: __("Mangler kvittering"), value: String(data.counts.missing_receipt || 0), route: Number(data.counts.missing_receipt) ? ["kjop", { fane: "mangler-kvittering" }] : null },
		],
	});
}
