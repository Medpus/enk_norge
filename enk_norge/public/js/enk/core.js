// Ruter og meny kommer fra én tabell, SECTIONS. Router, sidemeny og aktiv markering leser den.
// Menyen selv (workspace_sidebar/enk_norge.json) må ha samme etiketter og vis-verdier som tabellen.
import { quick_search, route_href, state_block } from "./components.js";
import { display_number, doctype_label, format_money, user_date } from "./format.js";
import { render_journal_editor } from "./editors/journal.js";
import { EnkLegacy } from "./legacy/index.js";
import { EnkShell } from "./shell.js";
import { render_bank } from "./views/bank.js";
import { render_company } from "./views/company.js";
import { render_contacts } from "./views/contacts.js";
import { render_document } from "./views/document.js";
import { render_hours } from "./views/hours.js";
import { render_overview } from "./views/overview.js";
import { product_search, render_products } from "./views/products.js";
import { project_search, render_projects } from "./views/projects.js";
import { render_purchases } from "./views/purchases.js";
import { render_quotes } from "./views/quotes.js";
import { render_reports } from "./views/reports.js";
import { render_sales } from "./views/sales.js";
import { render_vat } from "./views/vat.js";
import { render_year_end } from "./views/year_end.js";

// key: stabil nøkkel. slug: del av ruten etter /desk/enk-norge (tom for Hjem).
// icon: Frappe-ikon i menyen. render(app, parts): tegner seksjonen i app.body.
export const SECTIONS = [
	{ key: "overview", slug: "", label: __("Hjem"), icon: "home", render: render_overview },
	{ key: "sales", slug: "salg", label: __("Salg"), icon: "file-text", render: render_sales },
	{ key: "purchases", slug: "kjop", label: __("Kjøp"), icon: "shopping-cart", render: render_purchases },
	{ key: "hours", slug: "timer", label: __("Timer"), icon: "clock", render: render_hours },
	{ key: "products", slug: "produkter", label: __("Produkter"), icon: "package", render: render_products },
	{ key: "projects", slug: "prosjekter", label: __("Prosjekter"), icon: "folder-kanban", render: render_projects },
	{ key: "contacts", slug: "kontakter", label: __("Kontakter"), icon: "users", render: render_contacts },
	{ key: "bank", slug: "bank", label: __("Bank"), icon: "landmark", render: render_bank },
	{ key: "reports", slug: "rapporter", label: __("Rapporter"), icon: "chart-column", render: render_reports },
	{ key: "vat", slug: "mva", label: __("MVA"), icon: "receipt-text", render: render_vat },
	{ key: "year_end", slug: "arsoppgjor", label: __("Årsoppgjør"), icon: "calendar-check", render: render_year_end },
	{ key: "company", slug: "foretak", label: __("Foretak"), icon: "building", render: render_company },
];

// Bilag åpnes på egen rute, men hører til en seksjon (for tilbake-lenke og markering i menyen).
const DOCUMENT_SECTION = {
	"Sales Invoice": "sales",
	"Purchase Invoice": "purchases",
	"Payment Entry": "bank",
	"Journal Entry": "bank",
};

const OWN_SEARCH = new Set(["salg", "kjop", "kontakter", "produkter", "prosjekter"]);

export function section_by_key(key) {
	return SECTIONS.find((section) => section.key === key);
}

export function section_for_document(doctype) {
	return section_by_key(DOCUMENT_SECTION[doctype] || "overview");
}

export class EnkApp {
	constructor(wrapper) {
		this.wrapper = $(wrapper);
		this.page = wrapper.page;
		this.body = this.page.body.addClass("enk-norge-page");
		this.companies = [];
		this.token = 0;
		this.dashboard_data = null;
		this.legacy = new EnkLegacy(this);
		this.shell = new EnkShell(this, SECTIONS);
		// Kilder til hurtigsøket. Produkter og prosjekter legger seg til her når de finnes.
		this.search_sources = [this.document_search(), this.contact_search(), product_search(this), project_search(this)];
		this.bind_links();
		this.load_companies();
	}

	// Lenker med data-enk-route eller data-enk-document går gjennom Frappes router uten sideomlasting.
	bind_links() {
		this.body.on("click", "a[data-enk-route], a[data-enk-document]", (event) => {
			if (event.ctrlKey || event.metaKey || event.shiftKey || event.button > 0) return;
			event.preventDefault();
			const link = $(event.currentTarget);
			if (link.attr("data-enk-document")) {
				this.open_document(...JSON.parse(link.attr("data-enk-document")));
			} else {
				this.go(JSON.parse(link.attr("data-enk-route")));
			}
		});
	}

	// Gå til en rute etter /desk/enk-norge, for eksempel go(["salg", { fane: "forfalt" }]).
	// set_route tar ikke med query-parametre i adressen, så ruter med query settes her.
	go(route = []) {
		if (!route.some((part) => typeof part === "object")) {
			frappe.set_route("enk-norge", ...route);
			return;
		}
		window.history.pushState(null, "", route_href(route));
		frappe.router.route();
	}

	open_document(doctype, name) {
		const [, view, current_doctype, current_name] = frappe.get_route();
		// Samme bilag som er åpent: tegn det på nytt, siden ruten ikke endrer seg.
		if (view === "bilag" && current_doctype === doctype && current_name === name) this.route();
		else frappe.set_route("enk-norge", "bilag", doctype, name);
	}

	// Hører bare til siden som er åpen nå. Visninger som henter data asynkront sjekker dette
	// før de tegner, så et sent svar ikke overskriver en annen side.
	guard() {
		const mine = this.token;
		return () => mine === this.token;
	}

	query() {
		return new URLSearchParams(window.location.search);
	}

	// Oppdaterer query-parametre uten å legge til et steg i historikken.
	set_query(values) {
		const query = this.query();
		for (const [key, value] of Object.entries(values)) {
			if (value === "" || value === null || value === undefined) query.delete(key);
			else query.set(key, value);
		}
		const search = query.toString();
		window.history.replaceState(null, "", `${window.location.pathname}${search ? `?${search}` : ""}`);
	}

	load_companies() {
		this.render_loading();
		frappe.call({
			method: "enk_norge.setup.list_companies",
			callback: (response) => {
				this.companies = response.message || [];
				this.loaded = true;
				this.shell.update_company();
				this.route();
			},
			error: () => this.render_load_error(),
		});
	}

	selected_company() {
		return this.companies.find((company) => company.configured) || this.companies[0];
	}

	company() {
		return this.selected_company().company;
	}

	document_search() {
		return {
			key: "documents",
			label: __("Bilag"),
			search: (text) => new Promise((resolve, reject) => frappe.call({
				method: "enk_norge.documents.list_documents",
				args: { company: this.company(), kind: "all", search: text, limit: 5 },
				callback: (response) => resolve((response.message || []).map((row) => ({
					title: row.party || row.description || doctype_label(row.doctype, row),
					text: `${doctype_label(row.doctype, row)} ${display_number(row.name, row.bill_no)} · ${user_date(row.posting_date)} · ${format_money(row.total, row.currency)}`,
					route: ["bilag", row.doctype, row.name],
				}))),
				error: reject,
			})),
		};
	}

	contact_search() {
		return {
			key: "contacts",
			label: __("Kontakter"),
			search: async (text) => {
				if (!this.parties) {
					this.parties = (await frappe.call({ method: "enk_norge.parties.list_parties" })).message;
				}
				const needle = text.toLowerCase();
				const pick = (rows, doctype, name_field) => rows
					.filter((row) => `${row[name_field]} ${row.tax_id || ""} ${row.email_id || ""}`.toLowerCase().includes(needle))
					.map((row) => ({ title: row[name_field], text: doctype === "Customer" ? __("Kunde") : __("Leverandør"), route: ["kontakter", doctype, row.name] }));
				return [...pick(this.parties.customers, "Customer", "customer_name"), ...pick(this.parties.suppliers, "Supplier", "supplier_name")].slice(0, 5);
			},
		};
	}

	// Oversiktstallene og MVA-statusen. Hentes en gang per sidevisning og gjenbrukes av skjemaene.
	async load_dashboard(force = false) {
		if (this.dashboard_data && !force) return this.dashboard_data;
		const response = await frappe.call({ method: "enk_norge.api.dashboard", args: { company: this.company() } });
		this.dashboard_data = response.message || {};
		return this.dashboard_data;
	}

	route() {
		if (!this.loaded) return;
		// Sidemenyen kan bare lenke til siden, så menypunktene sender vis=<seksjon> som parameter.
		const target = frappe.route_options?.vis || this.query().get("vis");
		if (SECTIONS.some((section) => section.slug && section.slug === target)) {
			// Erstatt historikken, ellers sender Tilbake-knappen brukeren hit igjen.
			frappe.route_options = null;
			window.history.replaceState(null, "", `/desk/enk-norge/${target}`);
			frappe.router.route();
			return;
		}
		const parts = frappe.get_route().slice(1);
		this.token += 1;
		this.dashboard_data = null;
		this.body.off(".enkview").empty();
		$(window).off(".enkview");
		this.page.clear_actions();
		if (!this.companies.length) {
			this.mark_menu(null);
			this.legacy.render_onboarding();
			return;
		}
		const section = this.resolve(parts);
		this.page.set_title(section.label);
		frappe.breadcrumbs.add({ type: "Custom", label: section.label, route: `/desk/enk-norge${section.slug ? `/${section.slug}` : ""}` });
		this.mark_menu(section);
		if (!this.selected_company().configured) {
			this.body.append(state_block({ title: __("Foretaket trenger norsk oppsett"), text: __("Dette foretaket mangler ENK-innstillinger.") }));
			return;
		}
		if (parts[0] === "bilag" && parts[1] && parts[2]) {
			render_document(this, parts.slice(1));
			this.add_quick_search();
			return;
		}
		// Tilbud ligger under Salg, og annet bilag har eget skjema. Begge har egne ruter.
		if (parts[0] === "salg" && parts[1] === "tilbud") {
			render_quotes(this, parts);
			this.add_quick_search();
			return;
		}
		if (parts[0] === "bilag-annet" && parts[1]) {
			render_journal_editor(this, parts);
			return;
		}
		section.render(this, parts);
		this.add_quick_search();
	}

	// Hurtigsøket ligger bare på toppnivåsidene. Skjema og bilag har det ikke, og sider med eget
	// listesøk (Salg, Kjøp, Tilbud, Kontakter, Produkter, Prosjekter) bruker det i stedet.
	// Visninger som tegner sidehodet etter en forespørsel kaller denne selv.
	add_quick_search() {
		const parts = frappe.get_route().slice(1);
		if (parts.length > 1 || OWN_SEARCH.has(parts[0])) return;
		const row = this.body.find(".enk-header-row").first();
		if (!row.length || row.find(".enk-quick").length) return;
		row.append(quick_search({ sources: this.search_sources, onopen: (route) => this.go(route) }));
	}

	resolve(parts) {
		if (parts[0] === "bilag") return section_for_document(parts[1]);
		if (parts[0] === "bilag-annet") return section_by_key("bank");
		return SECTIONS.find((section) => section.slug === (parts[0] || "")) || SECTIONS[0];
	}

	// Frappe velger sin egen modulmeny etter at siden vises. Vi setter ENK-menyen etter Frappes
	// eget valg, så lenge ENK-siden er den aktive siden.
	mark_menu(section) {
		this.shell.sync();
		this.shell.mark(section);
		const apply = () => {
			const sidebar = frappe.app?.sidebar;
			if (frappe.container?.page !== this.wrapper[0] || !sidebar || !frappe.boot.workspace_sidebar_item?.["enk norge"]) return;
			if (sidebar.sidebar_title !== "ENK Norge") sidebar.setup("ENK Norge");
			// Alle menypunktene peker på samme side, så Frappe kan ikke se hvilket som er aktivt.
			$(".body-sidebar .standard-sidebar-item").each((_, item) => {
				$(item).toggleClass("active-sidebar", Boolean(section) && $(item).text().trim() === section.label);
			});
		};
		if (!this.sidebar_bound) {
			this.sidebar_bound = true;
			frappe.router.on("change", () => setTimeout(() => this.page_is_open() && this.mark_menu(this.resolve(frappe.get_route().slice(1))), 0));
		}
		setTimeout(apply, 0);
		setTimeout(apply, 250);
	}

	page_is_open() {
		return frappe.container?.page === this.wrapper[0];
	}

	render_loading() {
		this.body.html(`
			<div class="enk-loading" aria-live="polite">
				<div class="skeleton enk-loading-title"></div>
				<div class="skeleton enk-loading-line"></div>
				<div class="skeleton enk-loading-line short"></div>
			</div>
		`);
	}

	render_load_error() {
		this.body.empty().append(state_block({
			title: __("Kunne ikke hente foretak"),
			text: __("Prøv på nytt. Hvis feilen fortsetter, sjekk at ENK Norge-oppsettet er migrert."),
			action_label: __("Prøv igjen"),
			onaction: () => this.load_companies(),
			assertive: true,
		}));
	}
}
