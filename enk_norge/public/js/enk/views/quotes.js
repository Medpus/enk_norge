// Tilbud under Salg. Bygges i en senere runde.
import { actions } from "../actions.js";
import { page_header, state_block, sub_nav } from "../components.js";

// Underfanene under Salg. active: "invoices" | "quotes".
export function sales_nav(active) {
	return sub_nav([
		{ label: __("Fakturaer"), route: ["salg"], active: active === "invoices" },
		{ label: __("Tilbud"), route: ["salg", "tilbud"], active: active === "quotes" },
	], __("Salg"));
}

export function render_quotes(app) {
	app.body.append(
		page_header({ title: __("Salg"), actions: [{ label: __("Ny faktura"), primary: true, icon: "add", onclick: () => actions.new_sale(app) }] }),
		sales_nav("quotes"),
		state_block({ title: __("Tilbud kommer"), text: __("Her lager du tilbud til kunder, og gjør dem om til faktura med ett klikk når de er akseptert.") }),
	);
}
