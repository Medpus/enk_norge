// Prosjekter: timer og fakturaer per prosjekt, med liste, detaljside og skjema.
import { actions } from "../actions.js";
import { error_state, page_header, search_box, section, skeleton_rows, state_block, stat_row, tabs } from "../components.js";
import { field, form_footer, form_section } from "../forms.js";
import { esc, format_hours, format_money, format_nok, num, status_label, user_date } from "../format.js";
import { call, data_table, pill } from "../lists.js";

const STATUS = () => ({
	open: [__("Pågår"), "blue"],
	completed: [__("Avsluttet"), "gray"],
	cancelled: [__("Kansellert"), "red"],
});

function project_pill(status) {
	const [label, color] = STATUS()[status] || [status, "gray"];
	return pill(label, color);
}

// Kilde til hurtigsøket. Treff åpner prosjektet.
export function project_search(app) {
	return {
		key: "projects",
		label: __("Prosjekter"),
		search: async (text) => {
			const rows = await call("enk_norge.projects.list_projects", { company: app.company(), search: text });
			return rows.slice(0, 5).map((row) => ({
				title: row.project_name,
				text: [row.customer_name, `${format_hours(row.hours_total)} ${__("timer")}`].filter(Boolean).join(" · "),
				route: ["prosjekter", row.name],
			}));
		},
	};
}

// parts: ["prosjekter"], [.., "ny"], [.., navn] eller [.., navn, "rediger"].
export function render_projects(app, parts = ["prosjekter"]) {
	const [, name, action] = parts;
	if (name === "ny") return render_project_form(app, "");
	if (name && action === "rediger") return render_project_form(app, name);
	if (name) return render_project(app, name);
	return render_project_list(app);
}

function render_project_list(app) {
	const guard = app.guard();
	const company = app.company();
	const query = app.query();
	const items = [
		{ key: "apne", label: __("Pågår"), status: "open" },
		{ key: "avsluttede", label: __("Avsluttet"), status: "completed" },
		{ key: "alle", label: __("Alle"), status: "" },
	];
	const state = { tab: items.some((item) => item.key === query.get("fane")) ? query.get("fane") : "apne", search: "", rows: [] };
	const new_project = () => app.go(["prosjekter", "ny"]);
	app.body.append(page_header({
		title: __("Prosjekter"),
		subtitle: __("Se timer og fakturaer samlet per prosjekt."),
		actions: [{ label: __("Nytt prosjekt"), primary: true, icon: "add", onclick: new_project }],
	}));
	const summary = $(`<div class="enk-summary"></div>`);
	const tab_bar = tabs({
		items: items.map(({ key, label }) => ({ key, label })),
		active: state.tab,
		label: __("Prosjekter"),
		onchange: (key) => {
			state.tab = key;
			app.set_query({ fane: key === "apne" ? "" : key });
			draw();
		},
	});
	const search = search_box({ placeholder: __("Søk i prosjekter"), onsearch: (value) => { state.search = value; load(); } });
	const panel = $(`<div class="enk-panel" role="tabpanel" id="${tab_bar.panel_id}"></div>`);
	app.body.append(summary, $(`<div class="enk-toolbar"></div>`).append(tab_bar.el, search), panel);

	const visible = () => {
		const status = items.find((item) => item.key === state.tab).status;
		return state.rows.filter((row) => !status || row.status === status);
	};
	const draw = () => {
		panel.attr("aria-labelledby", tab_bar.labelled_by()).empty();
		const rows = visible();
		tab_bar.set_counts(Object.fromEntries(items.map((item) => [item.key, state.rows.filter((row) => !item.status || row.status === item.status).length])));
		summary.empty();
		if (rows.length) {
			summary.append(stat_row([
				{ label: __("Timer"), value: format_hours(rows.reduce((sum, row) => sum + num(row.hours_total), 0)) },
				{ label: __("Ufakturert"), value: format_nok(rows.reduce((sum, row) => sum + num(row.amount_unbilled), 0)) },
				{ label: __("Fakturert uten MVA"), value: format_nok(rows.reduce((sum, row) => sum + num(row.invoiced_net), 0)) },
			]));
		}
		if (!rows.length) {
			panel.append(state.search
				? state_block({ title: __("Ingen treff"), text: __("Prøv et annet søk.") })
				: state.tab === "apne" || state.tab === "alle"
					? state_block({ title: __("Ingen prosjekter ennå"), text: __("Lag et prosjekt når du vil se hvor mange timer og hvor mye penger som hører til en jobb. Timer og fakturaer knyttes til prosjektet."), action_label: __("Nytt prosjekt"), onaction: new_project })
					: state_block({ title: __("Ingen avsluttede prosjekter"), text: __("Prosjekter du har avsluttet, vises her.") }));
			return;
		}
		panel.append(data_table({
			label: __("Prosjekter"),
			columns: [
				{ label: __("Prosjekt"), role: "title", width: "minmax(0, 1.5fr)", render: (row) => `<strong>${esc(row.project_name)}</strong>` },
				{ label: __("Kunde"), width: "minmax(0, 1fr)", render: (row) => `<span class="enk-muted enk-clip">${esc(row.customer_name || "")}</span>` },
				{ label: __("Timer"), align: "right", width: "80px", render: (row) => esc(format_hours(row.hours_total)) },
				{ label: __("Ufakturert"), align: "right", width: "130px", render: (row) => `${esc(format_nok(row.amount_unbilled))}${num(row.hours_unbilled) ? `<small>${esc(format_hours(row.hours_unbilled))} ${__("t")}</small>` : ""}` },
				{ label: __("Fakturert"), role: "amount", align: "right", width: "130px", render: (row) => esc(format_nok(row.invoiced_net)) },
				{ label: __("Status"), role: "status", width: "100px", render: (row) => project_pill(row.status) },
			],
			rows,
			meta: (row) => [row.customer_name, `${format_hours(row.hours_total)} ${__("timer")}`, num(row.amount_unbilled) ? `${format_nok(row.amount_unbilled)} ${__("ufakturert")}` : ""].filter(Boolean).join(" · "),
			link: (row) => ({ route: ["prosjekter", row.name] }),
		}));
	};
	let token = 0;
	const load = () => {
		const mine = ++token;
		panel.html(skeleton_rows(5));
		call("enk_norge.projects.list_projects", { company, search: state.search || undefined }).then((rows) => {
			if (mine !== token || !guard()) return;
			state.rows = rows;
			draw();
		}).catch(() => {
			if (mine === token && guard()) panel.empty().append(error_state(load));
		});
	};
	load();
}

function render_project(app, name) {
	const guard = app.guard();
	const back = { label: __("Prosjekter"), route: ["prosjekter"] };
	app.body.append(page_header({ title: __("Prosjekt"), back }), `<div class="enk-skeleton-page">${skeleton_rows(4)}</div>`);
	call("enk_norge.projects.project_detail", { project: name }).then((project) => {
		if (guard()) draw_project(app, project, back);
	}).catch(() => {
		if (!guard()) return;
		app.body.empty().append(
			page_header({ title: __("Fant ikke prosjektet"), back }),
			state_block({ title: __("Fant ikke prosjektet"), text: __("Det kan være slettet, eller du mangler tilgang."), action_label: back.label, onaction: () => app.go(back.route) }),
		);
	});
}

const HOUR_STATE = () => ({
	unbilled: [__("Ufakturert"), "orange"],
	draft: [__("På fakturakladd"), "blue"],
	billed: [__("Fakturert"), "green"],
});

function draw_project(app, project, back) {
	app.page.set_title(project.project_name);
	const open = project.status === "open";
	const in_use = project.hours.length > 0 || project.documents.length > 0;
	app.body.empty().append(page_header({
		title: project.project_name,
		subtitle: [project.customer_name, project.expected_start_date && `${user_date(project.expected_start_date)}${project.expected_end_date ? ` – ${user_date(project.expected_end_date)}` : ""}`].filter(Boolean).join(" · "),
		back,
		actions: [
			{ label: __("Rediger"), onclick: () => app.go(["prosjekter", project.name, "rediger"]) },
			{
				label: open ? __("Avslutt prosjektet") : __("Åpne på nytt"),
				onclick: () => call("enk_norge.projects.set_project_status", { name: project.name, status: open ? "completed" : "open" }, { post: true, freeze: true }).then(() => {
					frappe.show_alert({ message: open ? __("Prosjektet er avsluttet.") : __("Prosjektet er åpnet igjen."), indicator: "green" });
					app.route();
				}).catch(() => {}),
			},
		],
	}));
	app.add_quick_search();
	const figures = stat_row([
		{ label: __("Timer"), value: format_hours(project.hours_total) },
		{ label: __("Ufakturert"), value: format_nok(project.amount_unbilled) },
		{ label: __("Fakturert uten MVA"), value: format_nok(project.invoiced_net) },
		num(project.draft_net) ? { label: __("På fakturakladd"), value: format_nok(project.draft_net) } : null,
	].filter(Boolean));
	app.body.append($(`<div class="enk-summary"></div>`).append(figures));
	if (project.notes) app.body.append(`<p class="enk-project-notes">${esc(project.notes)}</p>`);

	const hours_head = $(`<div class="enk-section-head"></div>`);
	const hours_panel = $(`<div class="enk-panel"></div>`);
	hours_head.append(`<a class="btn btn-default btn-xs" href="/desk/enk-norge/timer?prosjekt=${encodeURIComponent(project.name)}" data-enk-route="${esc(JSON.stringify(["timer", { prosjekt: project.name }]))}">${__("Se i Timer")}</a>`);
	if (!project.hours.length) {
		hours_panel.append(state_block({ title: __("Ingen timer på prosjektet"), text: __("Når du fører timer og velger dette prosjektet, vises de her."), action_label: __("Før timer"), onaction: () => app.go(["timer"]) }));
	} else {
		hours_panel.append(data_table({
			label: __("Timer"),
			columns: [
				{ label: __("Dato"), width: "100px", render: (row) => `<span class="enk-muted">${esc(user_date(row.date))}</span>` },
				{ label: __("Beskrivelse"), role: "title", width: "minmax(0, 1.6fr)", render: (row) => esc(row.description || row.customer_name || "") },
				{ label: __("Timer"), align: "right", width: "80px", render: (row) => esc(format_hours(row.hours)) },
				{ label: __("Beløp"), role: "amount", align: "right", width: "120px", render: (row) => esc(format_nok(row.amount)) },
				{ label: __("Status"), role: "status", width: "140px", render: (row) => pill(...HOUR_STATE()[row.state] || [row.state, "gray"]) },
			],
			rows: project.hours,
			meta: (row) => `${user_date(row.date)} · ${format_hours(row.hours)} ${__("timer")}`,
			link: (row) => (row.invoice ? { document: ["Sales Invoice", row.invoice] } : null),
		}));
	}
	const hours_section = section(__("Timer"), hours_panel);
	hours_section.children("h2").after(hours_head);
	const documents_panel = $(`<div class="enk-panel"></div>`);
	if (!project.documents.length) {
		documents_panel.append(state_block({ title: __("Ingen fakturaer ennå"), text: __("Fakturaer som lages fra timene på prosjektet, vises her.") }));
	} else {
		documents_panel.append(data_table({
			label: __("Bilag"),
			columns: [
				{ label: __("Nr."), width: "170px", render: (row) => `<span class="enk-muted">${esc(row.name)}</span>` },
				{ label: __("Kunde"), role: "title", width: "minmax(0, 1.6fr)", render: (row) => `<strong>${esc(row.party || "")}</strong>` },
				{ label: __("Dato"), width: "100px", render: (row) => `<span class="enk-muted">${esc(user_date(row.posting_date))}</span>` },
				{ label: __("Beløp"), role: "amount", align: "right", width: "120px", render: (row) => esc(format_money(row.total, row.currency)) },
				{ label: __("Status"), role: "status", width: "110px", render: (row) => status_label(row.status, row.payment_method) },
			],
			rows: project.documents,
			meta: (row) => `${row.name} · ${user_date(row.posting_date)}`,
			link: (row) => ({ document: [row.doctype, row.name] }),
		}));
	}
	app.body.append(hours_section, section(__("Fakturaer"), documents_panel));
	if (!in_use) {
		const remove = $(`<div class="enk-project-delete"><button type="button" class="btn btn-default btn-sm text-danger">${__("Slett prosjektet")}</button></div>`);
		remove.find("button").on("click", () => frappe.confirm(__("Vil du slette prosjektet? Det kan ikke angres."), () => call("enk_norge.projects.delete_project", { name: project.name }, { post: true, freeze: true }).then(() => {
			frappe.show_alert({ message: __("Prosjektet er slettet."), indicator: "green" });
			app.go(back.route);
		}).catch(() => {})));
		app.body.append(remove);
	} else {
		app.body.append(`<p class="enk-muted enk-project-delete">${esc(__("Prosjektet har timer eller fakturaer og kan ikke slettes. Avslutt det i stedet."))}</p>`);
	}
}

async function render_project_form(app, name) {
	const guard = app.guard();
	const back = name ? { label: __("Prosjektet"), route: ["prosjekter", name] } : { label: __("Prosjekter"), route: ["prosjekter"] };
	app.body.append(page_header({ title: name ? __("Rediger prosjekt") : __("Nytt prosjekt"), back }), `<div class="enk-skeleton-page">${skeleton_rows(3)}</div>`);
	let project = null;
	if (name) {
		try {
			project = await call("enk_norge.projects.project_detail", { project: name });
		} catch (error) {
			if (guard()) app.go(["prosjekter"]);
			return;
		}
	}
	if (!guard()) return;
	app.body.empty().append(page_header({ title: name ? __("Rediger {0}", [project.project_name]) : __("Nytt prosjekt"), back }));
	app.add_quick_search();
	const title = field({ type: "text", name: "project_name", label: __("Prosjektnavn"), required: true, value: project?.project_name || "", placeholder: __("For eksempel Ny nettside") });
	const customer = field({
		type: "link", name: "customer", label: __("Kunde"), doctype: "Customer",
		help: project && (project.hours.length || project.documents.length) ? __("Kunden kan ikke byttes fordi prosjektet har timer eller fakturaer.") : __("Valgfritt. Velg kunden prosjektet er for."),
		on_new: (_text, done) => actions.new_customer(app, (created) => done(created.customer)),
	});
	const start = field({ type: "date", name: "start", label: __("Startdato"), value: project?.expected_start_date || "" });
	const end = field({ type: "date", name: "end", label: __("Sluttdato"), value: project?.expected_end_date || "" });
	const notes = field({ type: "textarea", name: "notes", label: __("Notat"), value: project?.notes || "", rows: 3 });
	const form = form_section({ title: __("Prosjekt") });
	form.body.append(title.el.addClass("is-wide"), customer.el.addClass("is-wide"), start.el, end.el, notes.el.addClass("is-wide"));
	const footer = form_footer({
		actions: [
			{ label: __("Avbryt"), onclick: () => app.go(back.route) },
			{ label: name ? __("Lagre endringer") : __("Lagre prosjekt"), primary: true, onclick: () => save() },
		],
	});
	app.body.append(form.el, footer.el);
	if (project?.customer) customer.set(project.customer);
	const save = async () => {
		if ([title.valid(), start.valid(), end.valid()].includes(false)) return;
		if (start.get() && end.get() && end.get() < start.get()) {
			end.set_error(__("Sluttdatoen kan ikke være før startdatoen."));
			return;
		}
		footer.set_busy(true);
		const data = { project_name: title.get(), customer: customer.get(), expected_start_date: start.get(), expected_end_date: end.get(), notes: notes.get() };
		try {
			const saved = name
				? await call("enk_norge.projects.update_project", { name, data }, { post: true, freeze: true })
				: await call("enk_norge.projects.create_project", { data: { ...data, company: app.company() } }, { post: true, freeze: true });
			frappe.show_alert({ message: __("Prosjektet er lagret."), indicator: "green" });
			app.go(["prosjekter", saved?.name || name]);
		} catch (error) {
			footer.set_busy(false);
		}
	};
	if (!name) title.focus();
}
