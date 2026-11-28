// MVA. Dagens MVA-visning tegnes i en beholder under sidehodet.
import { page_header } from "../components.js";

export function render_vat(app, parts) {
	app.body.append(page_header({ title: __("MVA") }));
	const holder = $(`<div class="enk-vat-host"></div>`).appendTo(app.body);
	app.legacy.render_vat(holder, parts[1]);
}
