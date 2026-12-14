// Kontakter: kunder og leverandører. Detaljsiden viser opplysningene, det som står utestående
// og alle bilagene til kontakten.
import { actions } from "../actions.js";
import { document_list, error_state, facts, page_header, route_href, search_box, skeleton_rows, state_block, stat_row, tabs } from "../components.js";
import { esc, format_nok, num } from "../format.js";

const KIND = { Customer: "customers", Supplier: "suppliers" };

export function render_contacts(app, parts) {
	const guard = app.guard();
	const [, doctype, name] = parts;
	const holder = $(`<div class="enk-stack"></div>`).appendTo(app.body.append(`<div class="enk-skeleton-page">${skeleton_rows(4)}</div>`));
	frappe.call({
		method: "enk_norge.parties.list_parties",
		callback: (response) => {
			if (!guard()) return;
			app.body.find(".enk-skeleton-page").remove();
			const data = response.message;
			if (KIND[doctype] && name) detail(app, holder, data, doctype, name);
			else list(app, holder, data);
		},
		error: () => {
			if (!guard()) return;
			app.body.empty().append(page_header({ title: __("Kontakter") }), error_state(() => app.route()));
		},
	});
}

function party_meta(doctype, row) {
	if (doctype === "Customer") {
		return [row.address_line, [row.postal_code, row.city].filter(Boolean).join(" "), row.country !== "Norway" ? row.country : "", row.tax_id ? `${__("Org.nr.")} ${row.tax_id}` : "", row.email_id].filter(Boolean).join(", ");
	}
	return [row.country && row.country !== "Norway" ? __(row.country) : "", row.tax_id ? `${__("Org.nr.")} ${row.tax_id}` : ""].filter(Boolean).join(", ");
}

function party_name(doctype, row) {
	return doctype === "Customer" ? row.customer_name : row.supplier_name;
}

function list(app, holder, data) {
	const query = app.query();
	const state = { tab: query.get("fane") === "leverandorer" ? "leverandorer" : "kunder", search: "" };
	const header = $(`<div class="enk-header-slot"></div>`);
	const panel = $(`<div class="enk-panel" role="tabpanel"></div>`);
	const refresh = () => app.route();
	const draw_header = () => {
		header.empty().append(page_header({
			title: __("Kontakter"),
			actions: [state.tab === "kunder"
				? { label: __("Ny kunde"), primary: true, icon: "add", onclick: () => actions.new_customer(app, refresh) }
				: { label: __("Ny leverandør"), primary: true, icon: "add", onclick: () => actions.new_supplier(app, refresh) }],
		}));
	};
	const tab_bar = tabs({
		items: [{ key: "kunder", label: __("Kunder"), count: data.customers.length }, { key: "leverandorer", label: __("Leverandører"), count: data.suppliers.length }],
		active: state.tab,
		label: __("Kontakter"),
		onchange: (key) => {
			state.tab = key;
			app.set_query({ fane: key === "kunder" ? "" : key });
			draw_header();
			app.add_quick_search();
			draw_rows();
		},
	});
	const search = search_box({ placeholder: __("Søk på navn, organisasjonsnummer eller e-post"), onsearch: (value) => { state.search = value.toLowerCase(); draw_rows(); } });
	const draw_rows = () => {
		const doctype = state.tab === "kunder" ? "Customer" : "Supplier";
		panel.attr({ id: tab_bar.panel_id, "aria-labelledby": tab_bar.labelled_by() });
		const rows = data[KIND[doctype]].filter((row) => !state.search
			|| `${party_name(doctype, row)} ${row.tax_id || ""} ${row.email_id || ""}`.toLowerCase().includes(state.search));
		panel.empty();
		if (!rows.length) {
			panel.append(state.search
				? state_block({ title: __("Ingen treff"), text: __("Prøv et annet søk.") })
				: state_block({
					title: doctype === "Customer" ? __("Ingen kunder ennå") : __("Ingen leverandører ennå"),
					text: doctype === "Customer" ? __("Legg inn en kunde, så kan du lage faktura til dem.") : __("Legg inn en leverandør, så kan du registrere kjøp fra dem."),
					action_label: doctype === "Customer" ? __("Ny kunde") : __("Ny leverandør"),
					onaction: () => (doctype === "Customer" ? actions.new_customer(app, refresh) : actions.new_supplier(app, refresh)),
				}));
			return;
		}
		panel.append(`<ul class="enk-party-list">${rows.map((row) => {
			const route = ["kontakter", doctype, row.name];
			return `<li><a class="enk-row enk-party-row" href="${esc(route_href(route))}" data-enk-route="${esc(JSON.stringify(route))}">
				<span class="enk-party-main"><span class="enk-cell-party">${esc(party_name(doctype, row))}</span><span class="enk-party-meta">${esc(party_meta(doctype, row))}</span></span>
				<span class="enk-task-go" aria-hidden="true">${frappe.utils.icon("right", "sm")}</span>
			</a></li>`;
		}).join("")}</ul>`);
	};
	draw_header();
	draw_rows();
	holder.append(header, $(`<div class="enk-toolbar"></div>`).append(tab_bar.el, search), panel);
	app.add_quick_search();
}

function detail(app, holder, data, doctype, name) {
	const row = data[KIND[doctype]].find((item) => item.name === name);
	const back = { label: __("Kontakter"), route: ["kontakter", ...(doctype === "Supplier" ? [{ fane: "leverandorer" }] : [])] };
	if (!row) {
		holder.append(page_header({ title: __("Kontakter"), back }), state_block({ title: __("Fant ikke kontakten"), text: __("Den kan være slettet, eller du mangler tilgang.") }));
		return;
	}
	const customer = doctype === "Customer";
	const refresh = () => app.route();
	const edit = () => (customer
		? actions.edit_customer(app, {
			name: row.name, customer_name: row.customer_name, customer_type: row.customer_type, organization_number: row.tax_id,
			email: row.email_id, address_line: row.address_line, postal_code: row.postal_code, city: row.city, country: row.country,
		}, refresh)
		: actions.edit_supplier(app, { name: row.name, supplier_name: row.supplier_name, country: row.country || "Norway", organization_number: row.tax_id }, refresh));
	holder.append(page_header({
		title: party_name(doctype, row),
		subtitle: customer ? __("Kunde") : __("Leverandør"),
		back,
		actions: [{ label: __("Rediger"), onclick: edit }],
	}));
	app.add_quick_search();
	const info = customer
		? [[__("Type"), row.customer_type === "Individual" ? __("Privatperson") : __("Bedrift")], [__("Organisasjonsnummer"), row.tax_id], [__("E-post for faktura"), row.email_id],
			[__("Fakturaadresse"), [row.address_line, [row.postal_code, row.city].filter(Boolean).join(" "), row.country !== "Norway" ? row.country : ""].filter(Boolean).join(", ")]]
		: [[__("Land"), __(row.country || "Norway")], [__("Organisasjonsnummer"), row.tax_id]];
	const present = info.filter(([, value]) => value);
	holder.append($(`<section class="enk-surface enk-pad" aria-label="${__("Opplysninger")}">${present.length ? facts(present) : `<p class="enk-muted">${__("Ingen opplysninger er lagt inn.")}</p>`}</section>`));
	const summary = $(`<div class="enk-summary"></div>`);
	const panel = $(`<div class="enk-panel"></div>`);
	holder.append(summary, $(`<h2 class="enk-subhead">${customer ? __("Fakturaer") : __("Kjøp")}</h2>`), panel);
	document_list({
		target: panel,
		args: { company: app.company(), kind: customer ? "sales" : "purchases", party: name },
		variant: customer ? "sales" : "purchases",
		empty: {
			title: customer ? __("Ingen fakturaer til denne kunden") : __("Ingen kjøp fra denne leverandøren"),
			text: customer ? __("Når du lager en faktura til kunden, vises den her.") : __("Når du registrerer et kjøp fra leverandøren, vises det her."),
			action_label: customer ? __("Ny faktura") : __("Nytt kjøp"),
			onaction: () => (customer ? actions.new_sale(app) : actions.new_purchase(app)),
		},
		on_loaded: (rows) => {
			const open = rows.filter((item) => ["unpaid", "overdue"].includes(item.status));
			const in_nok = (item) => (item.currency || "NOK") === "NOK";
			const outstanding = open.filter(in_nok).reduce((sum, item) => sum + num(item.outstanding_amount), 0);
			const overdue = open.filter((item) => item.status === "overdue" && in_nok(item)).reduce((sum, item) => sum + num(item.outstanding_amount), 0);
			summary.empty().append(stat_row([
				{ label: customer ? __("Utestående") : __("Ubetalt"), value: format_nok(outstanding) },
				...(customer ? [{ label: __("Forfalt"), value: format_nok(overdue), tone: overdue > 0 ? "danger" : "" }] : []),
				{ label: __("Antall bilag"), value: String(rows.length) },
			]));
			if (open.some((item) => !in_nok(item))) summary.append(`<p class="enk-muted">${__("Beløp i annen valuta er ikke regnet med i summene.")}</p>`);
		},
	});
}
