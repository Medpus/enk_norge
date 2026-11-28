// Rapporter: resultat, balanse, saldobalanse, hovedbok og reskontro. Bygges i en senere runde.
import { render_placeholder } from "./placeholder.js";

export function render_reports(app) {
	render_placeholder(app, {
		title: __("Rapporter"),
		subtitle: __("Resultat, balanse og oversikt over hva kundene skylder deg."),
		heading: __("Rapportene kommer"),
		text: __("Her finner du resultatregnskap, balanse, saldobalanse, hovedbok og reskontro for en periode."),
	});
}
