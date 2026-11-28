// Plassholder for seksjoner som bygges senere: tittel og en forklaring på hva siden skal bli.
import { page_header, state_block } from "../components.js";

export function render_placeholder(app, { title, subtitle = "", heading, text }) {
	app.body.append(page_header({ title, subtitle }), state_block({ title: heading, text }));
}
