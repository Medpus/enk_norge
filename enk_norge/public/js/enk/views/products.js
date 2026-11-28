// Produkter: varer og tjenester du selger. Bygges i en senere runde.
import { render_placeholder } from "./placeholder.js";

export function render_products(app) {
	render_placeholder(app, {
		title: __("Produkter"),
		subtitle: __("Varer og tjenester du selger ofte."),
		heading: __("Produktlisten kommer"),
		text: __("Her legger du inn tjenester og varer med navn og pris, så fyller de ut fakturalinjen for deg."),
	});
}
