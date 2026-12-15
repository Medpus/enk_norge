// Rammen rundt ENK-siden: egen sidemeny på PC, faner nederst på mobil, Ny-meny, tema og
// utlogging. Desks toppmeny, sidemeny og sidehode skjules mens ENK-siden er åpen (body.enk-shell).
import { actions } from "./actions.js";
import { route_href } from "./components.js";
import { journal_menu_item } from "./editors/journal.js";
import { esc } from "./format.js";

// Seksjonene som får plass i hovedmenyen. Resten ligger under «Mer».
const MAIN = ["overview", "sales", "purchases", "hours", "bank", "reports"];
// Fanene nederst på mobil. «Ny» og «Mer» kommer i tillegg.
const TABS = ["overview", "sales", "purchases"];

const THEMES = [
	{ mode: "light", label: __("Lyst"), value: "Light" },
	{ mode: "dark", label: __("Mørkt"), value: "Dark" },
	{ mode: "automatic", label: __("Auto"), value: "Automatic" },
];

export class EnkShell {
	constructor(app, sections) {
		this.app = app;
		this.sections = sections;
		this.root = $(`<div class="enk-shell-frame"></div>`).prependTo(app.wrapper);
		this.render();
		this.bind();
		this.sync();
		frappe.router.on("change", () => setTimeout(() => this.sync(), 0));
		// Desk-skjemaer byttes inn først når metadata er lastet, etter ruteendringen.
		$(document).on("page-change", () => this.sync());
	}

	// Klassen på body styrer om Desks ramme vises. Den skal bare stå mens ENK-siden er åpen.
	sync() {
		$("body").toggleClass("enk-shell", this.app.page_is_open());
		this.mark_theme(this.current_theme());
	}

	new_items() {
		const app = this.app;
		return [
			{ key: "sale", label: __("Faktura"), text: __("Lag og send"), icon: "file-text", tone: "accent", run: () => actions.new_sale(app) },
			{ key: "purchase", label: __("Kvittering"), text: __("Kjøp eller utgift"), icon: "camera", tone: "sun", run: () => actions.new_purchase(app) },
			{ key: "hours", label: __("Timer"), text: __("Før arbeid"), icon: "clock", tone: "blue", run: () => actions.log_hours(app) },
			{ key: "quote", label: __("Tilbud"), icon: "file-pen", run: () => app.go(["salg", "tilbud", "ny"]) },
			{ key: "customer", label: __("Kunde"), icon: "user-plus", run: () => actions.new_customer(app, () => app.go(["kontakter"])) },
			{ key: "supplier", label: __("Leverandør"), icon: "store", run: () => actions.new_supplier(app, () => app.go(["kontakter", { fane: "leverandorer" }])) },
			{ key: "journal", ...journal_menu_item(app), icon: "book-open" },
		];
	}

	section_link(section, extra = "") {
		const route = section.slug ? [section.slug] : [];
		return `<a class="enk-nav-item ${extra}" href="${route_href(route)}" data-enk-route='${esc(JSON.stringify(route))}' data-section="${section.key}">
			<span class="enk-nav-icon">${frappe.utils.icon(section.icon, "md")}</span><span>${esc(section.label)}</span></a>`;
	}

	render() {
		const by_key = (key) => this.sections.find((section) => section.key === key);
		const main = MAIN.map(by_key).filter(Boolean);
		const more = this.sections.filter((section) => !MAIN.includes(section.key));
		const theme = this.current_theme();
		this.root.html(`
			<aside class="enk-rail" aria-label="${esc(__("ENK Norge"))}">
				<div class="enk-brand">
					<span class="enk-brand-mark" aria-hidden="true"></span>
					<span class="enk-brand-text"><span class="enk-brand-name"></span><span class="enk-brand-note"></span></span>
				</div>
				<div class="enk-new-wrap">
					<button type="button" class="enk-new-button" aria-haspopup="true" aria-expanded="false">${frappe.utils.icon("plus", "sm")}<span>${esc(__("Ny"))}</span></button>
				</div>
				<nav class="enk-nav" aria-label="${esc(__("Hovedmeny"))}">${main.map((section) => this.section_link(section)).join("")}</nav>
				<nav class="enk-nav enk-nav-more" aria-label="${esc(__("Mer"))}">
					<span class="enk-nav-heading">${esc(__("Mer"))}</span>
					${more.map((section) => this.section_link(section)).join("")}
				</nav>
				<div class="enk-rail-foot">
					${this.theme_picker(theme)}
					<button type="button" class="enk-logout">${frappe.utils.icon("log-out", "sm")}<span>${esc(__("Logg ut"))}</span></button>
				</div>
			</aside>
			<nav class="enk-tabbar" aria-label="${esc(__("Hovedmeny"))}">
				${TABS.slice(0, 2).map((key) => this.tab(by_key(key))).join("")}
				<button type="button" class="enk-bar-new" aria-label="${esc(__("Ny"))}" aria-haspopup="true" aria-expanded="false">${frappe.utils.icon("plus", "lg")}</button>
				${TABS.slice(2).map((key) => this.tab(by_key(key))).join("")}
				<button type="button" class="enk-bar-item enk-bar-more" aria-haspopup="true" aria-expanded="false">${frappe.utils.icon("layout-grid", "md")}<span>${esc(__("Mer"))}</span></button>
			</nav>
			<div class="enk-shell-sheet-backdrop" hidden></div>
			<div class="enk-shell-sheet" role="dialog" aria-modal="true" hidden></div>
		`);
		this.update_company();
	}

	tab(section) {
		const route = section.slug ? [section.slug] : [];
		return `<a class="enk-bar-item" href="${route_href(route)}" data-enk-route='${esc(JSON.stringify(route))}' data-section="${section.key}">
			${frappe.utils.icon(section.icon, "md")}<span>${esc(section.label)}</span></a>`;
	}

	theme_picker(current) {
		return `<div class="enk-theme" role="group" aria-label="${esc(__("Tema"))}">
			${THEMES.map((theme) => `<button type="button" data-theme-mode="${theme.mode}" aria-pressed="${theme.mode === current}">${esc(theme.label)}</button>`).join("")}
		</div>`;
	}

	current_theme() {
		return document.documentElement.getAttribute("data-theme-mode") || "light";
	}

	set_theme(mode) {
		const theme = THEMES.find((row) => row.mode === mode);
		if (!theme) return;
		document.documentElement.setAttribute("data-theme-mode", mode);
		frappe.ui.set_theme();
		this.mark_theme(mode);
		frappe.xcall("frappe.core.doctype.user.user.switch_theme", { theme: theme.value });
	}

	// Temaet kan også byttes utenfor skallet, for eksempel med Desks hurtigtast. Velgeren følger med.
	mark_theme(mode) {
		this.root.find(".enk-theme button").each((_, button) => {
			button.setAttribute("aria-pressed", String(button.dataset.themeMode === mode));
		});
	}

	set_note(text) {
		this.root.find(".enk-brand-note").text(text || "");
	}

	update_company() {
		const selected = this.app.companies?.length ? this.app.selected_company() : null;
		const name = selected?.company || __("ENK Norge");
		const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join("").toUpperCase();
		this.root.find(".enk-brand-mark").text(initials);
		this.root.find(".enk-brand-name").text(name);
		if (selected?.configured) this.set_note(selected.vat_registered ? __("MVA-registrert") : __("Ikke MVA-registrert"));
	}

	mark(section) {
		const key = section?.key;
		this.root.find("[data-section]").each((_, link) => {
			if (link.dataset.section === key) link.setAttribute("aria-current", "page");
			else link.removeAttribute("aria-current");
		});
		const in_more = key && !TABS.includes(key);
		this.root.find(".enk-bar-more").toggleClass("is-active", Boolean(in_more));
	}

	bind() {
		this.root.on("click", "a[data-enk-route]", (event) => {
			if (event.ctrlKey || event.metaKey || event.shiftKey || event.button > 0) return;
			event.preventDefault();
			this.close_sheet();
			this.app.go(JSON.parse(event.currentTarget.dataset.enkRoute));
		});
		this.root.on("click", ".enk-new-button, .enk-bar-new", (event) => this.open_sheet("new", event.currentTarget));
		this.root.on("click", ".enk-bar-more", (event) => this.open_sheet("more", event.currentTarget));
		this.root.on("click", ".enk-theme button", (event) => this.set_theme(event.currentTarget.dataset.themeMode));
		this.root.on("click", ".enk-logout", () => {
			this.close_sheet();
			frappe.app.logout();
		});
		this.root.on("click", ".enk-shell-sheet-backdrop", () => this.close_sheet());
		this.root.on("click", "[data-new]", (event) => {
			const item = this.new_items().find((row) => row.key === event.currentTarget.dataset.new);
			this.close_sheet();
			(item?.run || item?.onclick)?.();
		});
		// Frappe tar Escape på dokumentet og fjerner fokus. Arket stopper tasten, så fokus kan gå tilbake til knappen.
		this.root.on("keydown", ".enk-shell-sheet", (event) => {
			if (event.key !== "Escape") return;
			event.stopPropagation();
			this.close_sheet();
		});
	}

	open_sheet(kind, opener) {
		this.opener = opener;
		const sheet = this.root.find(".enk-shell-sheet");
		const items = this.new_items();
		const big = items.filter((item) => item.tone);
		const small = items.filter((item) => !item.tone);
		const title = kind === "new" ? __("Hva vil du lage?") : __("Mer");
		const body = kind === "new"
			? `<div class="enk-shell-sheet-tiles">${big.map((item) => `
				<button type="button" class="enk-tile" data-new="${item.key}">
					<span class="enk-tile-icon tone-${item.tone}">${frappe.utils.icon(item.icon, "md")}</span>
					<span class="enk-tile-text"><span class="enk-tile-title">${esc(item.label)}</span><span class="enk-tile-note">${esc(item.text)}</span></span>
				</button>`).join("")}</div>
				<div class="enk-shell-sheet-list">${small.map((item) => `
				<button type="button" class="enk-shell-sheet-row" data-new="${item.key}">${frappe.utils.icon(item.icon, "sm")}<span>${esc(item.label)}</span></button>`).join("")}</div>`
			: `<nav class="enk-shell-sheet-list" aria-label="${esc(__("Mer"))}">${this.sections.filter((section) => !TABS.includes(section.key)).map((section) => this.section_link(section, "enk-shell-sheet-row")).join("")}</nav>
				${this.theme_picker(this.current_theme())}
				<button type="button" class="enk-shell-sheet-row enk-logout">${frappe.utils.icon("log-out", "sm")}<span>${esc(__("Logg ut"))}</span></button>`;
		sheet.attr("aria-label", title).html(`
			<div class="enk-shell-sheet-head"><h2>${esc(title)}</h2>
				<button type="button" class="enk-shell-sheet-close" aria-label="${esc(__("Lukk"))}">${frappe.utils.icon("x", "md")}</button></div>
			${body}`).prop("hidden", false).toggleClass("is-new", kind === "new");
		sheet.find(".enk-shell-sheet-close").on("click", () => this.close_sheet());
		this.root.find(".enk-shell-sheet-backdrop").prop("hidden", false);
		$(opener).attr("aria-expanded", "true");
		sheet.find("button, a").first().trigger("focus");
		// enk_pwa.bundle.js demper statuslinjen sammen med bakteppet.
		document.dispatchEvent(new Event("enk-sheet"));
	}

	close_sheet() {
		const sheet = this.root.find(".enk-shell-sheet");
		if (sheet.prop("hidden")) return;
		sheet.prop("hidden", true).empty();
		this.root.find(".enk-shell-sheet-backdrop").prop("hidden", true);
		$(this.opener).attr("aria-expanded", "false").trigger("focus");
		document.dispatchEvent(new Event("enk-sheet"));
	}
}
