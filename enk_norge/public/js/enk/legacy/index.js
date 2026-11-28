// Samler dagens dialoger og visninger i én klasse. De bruker `this` slik de gjorde på den gamle
// siden, og får det de trenger fra EnkApp (host) gjennom de små delegatene under.
import { bank } from "./bank.js";
import { company } from "./company.js";
import { dialogs } from "./dialogs.js";
import { hours } from "./hours.js";
import { onboarding } from "./onboarding.js";
import { vat } from "./vat.js";
import { year_end } from "./year_end.js";

export class EnkLegacy {
	constructor(host) {
		this.host = host;
	}

	get body() {
		return this.host.body;
	}

	get page() {
		return this.host.page;
	}

	get dashboard_data() {
		return this.host.dashboard_data;
	}

	selected_company() {
		return this.host.selected_company();
	}

	load_companies() {
		this.host.load_companies();
	}

	open_document(doctype, name) {
		this.host.open_document(doctype, name);
	}

	route() {
		this.host.route();
	}

	render_dashboard() {
		this.host.route();
	}
}

Object.assign(EnkLegacy.prototype, dialogs, hours, bank, year_end, company, onboarding, vat);
