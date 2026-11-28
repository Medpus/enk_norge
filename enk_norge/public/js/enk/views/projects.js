// Prosjekter: timer og fakturaer per prosjekt. Bygges i en senere runde.
import { render_placeholder } from "./placeholder.js";

export function render_projects(app) {
	render_placeholder(app, {
		title: __("Prosjekter"),
		subtitle: __("Se timer og fakturaer samlet per prosjekt."),
		heading: __("Prosjektlisten kommer"),
		text: __("Her kan du knytte timer og fakturaer til et prosjekt, og se hva som er fakturert og ikke."),
	});
}
