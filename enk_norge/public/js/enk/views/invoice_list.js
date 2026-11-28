// Felles oppsett for Salg og Kjøp: sidehode, sum øverst, faner med antall, søk og bilagsliste.
import { document_list, filter_chip, page_header, search_box, stat_row, tabs } from "../components.js";
import { esc, user_date } from "../format.js";

// Sendt og purret fra e-postloggen, som en liten tekst under statusen på salgsrader.
function mark_sent(panel, rows) {
	panel.find(".enk-list-rows > li").each((index, li) => {
		const row = rows[index];
		const parts = [row?.reminded_at && __("Purret {0}", [user_date(row.reminded_at.slice(0, 10))]), row?.sent_at && __("Sendt {0}", [user_date(row.sent_at.slice(0, 10))])].filter(Boolean);
		if (parts.length) $(li).find(".enk-cell-status").append(`<small class="enk-sent">${esc(parts[0])}</small>`);
	});
}

// cfg: { kind, title, new_label, on_new, tabs: [{ key, label, status, empty: { title, text } }],
//        summary(counts) -> stat_row-elementer, search_placeholder, variant, nav (valgfri underfane-rad) }
export function render_invoice_list(app, cfg) {
	const guard = app.guard();
	const company = app.company();
	const query = app.query();
	const state = {
		tab: cfg.tabs.some((tab) => tab.key === query.get("fane")) ? query.get("fane") : cfg.tabs[0].key,
		search: "",
	};
	const current_tab = () => cfg.tabs.find((tab) => tab.key === state.tab);

	const header = page_header({
		title: cfg.title,
		actions: [{ label: cfg.new_label, primary: true, icon: "add", onclick: cfg.on_new }],
	});
	// Listene har sitt eget søkefelt. Merket hindrer at hurtigsøket i sidehodet kommer i tillegg.
	header.find(".enk-header-row").append(`<span class="enk-quick" hidden></span>`);
	app.body.append(header);
	if (cfg.nav) app.body.append(cfg.nav);
	const summary = $(`<div class="enk-summary"></div>`);
	const tab_bar = tabs({
		items: cfg.tabs.map(({ key, label }) => ({ key, label })),
		active: state.tab,
		label: cfg.title,
		onchange: (key) => {
			state.tab = key;
			app.set_query({ fane: key === cfg.tabs[0].key ? "" : key });
			reload();
		},
	});
	const search = search_box({ placeholder: cfg.search_placeholder, onsearch: (value) => { state.search = value; reload(); } });
	const chip_holder = $(`<div class="enk-chips"></div>`);
	const panel = $(`<div class="enk-panel" role="tabpanel" id="${tab_bar.panel_id}"></div>`);
	app.body.append(
		summary,
		$(`<div class="enk-toolbar"></div>`).append(tab_bar.el, search),
		chip_holder,
		panel,
	);

	const filter = () => ({ from_date: query.get("fra"), to_date: query.get("til"), account: query.get("konto"), label: query.get("etikett") });
	const draw_chip = () => {
		chip_holder.empty();
		const { label } = filter();
		if (!label) return;
		chip_holder.append(filter_chip(label, () => {
			app.set_query({ fra: "", til: "", konto: "", etikett: "" });
			query.delete("fra"); query.delete("til"); query.delete("konto"); query.delete("etikett");
			draw_chip();
			reload();
		}));
	};
	const list_args = () => {
		const { from_date, to_date, account } = filter();
		return {
			company,
			kind: cfg.kind,
			status: current_tab().status || undefined,
			search: state.search || undefined,
			from_date: from_date && to_date ? from_date : undefined,
			to_date: from_date && to_date ? to_date : undefined,
			account: account || undefined,
		};
	};
	const empty_for = () => {
		const tab = current_tab();
		if (state.search || filter().label) {
			return { title: __("Ingen treff"), text: __("Prøv et annet søk, eller fjern filteret.") };
		}
		return { ...tab.empty, action_label: tab.status === "draft" || !tab.status ? cfg.new_label : "", onaction: cfg.on_new };
	};
	// Én liste for hele siden, så et sent svar fra en tidligere fane eller søk kastes.
	let list;
	const reload = () => {
		panel.attr("aria-labelledby", tab_bar.labelled_by());
		if (list) list.reload(list_args(), empty_for());
		else list = document_list({ target: panel, args: list_args(), variant: cfg.variant, empty: empty_for(), on_loaded: (rows) => cfg.kind === "sales" && mark_sent(panel, rows) });
	};
	draw_chip();
	reload();

	frappe.call({
		method: "enk_norge.documents.document_counts",
		args: { company },
		callback: (response) => {
			if (!guard()) return;
			const data = response.message[cfg.kind];
			tab_bar.set_counts(Object.fromEntries(cfg.tabs.map((tab) => [tab.key, tab.status ? data.counts[tab.status] : data.counts.all])));
			summary.append(stat_row(cfg.summary(data)));
		},
	});
}
