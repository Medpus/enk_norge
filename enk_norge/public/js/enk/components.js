// Felles komponenter for alle seksjoner. Hver funksjon returnerer et jQuery-element
// (eller HTML-tekst der det står), slik at visningene bare setter dem sammen.
import { display_number, doctype_label, document_href, esc, format_money, num, status_label, user_date } from "./format.js";

let uid = 0;
export function next_id(prefix = "enk") {
	uid += 1;
	return `${prefix}-${uid}`;
}

// Sidehode: tittel, undertekst, handlinger til høyre og eventuell tilbake-lenke over tittelen.
// back: { label, route: [..deler etter enk-norge] }
// actions: [{ label, primary, icon, onclick, href, menu: [{ label, onclick }] }]
export function page_header({ title, subtitle = "", back = null, actions = [] }) {
	const id = next_id("enk-title");
	const header = $(`<header class="enk-header">
		${back ? `<a class="enk-back" href="${esc(route_href(back.route))}" data-enk-route="${esc(JSON.stringify(back.route))}">${frappe.utils.icon("arrow-left", "sm")}<span>${esc(back.label)}</span></a>` : ""}
		<div class="enk-header-row">
			<div class="enk-header-text">
				<h1 id="${id}">${esc(title)}</h1>
				${subtitle ? `<p class="enk-subtitle">${esc(subtitle)}</p>` : ""}
			</div>
			<div class="enk-header-actions"></div>
		</div>
	</header>`);
	const holder = header.find(".enk-header-actions");
	for (const action of actions.filter(Boolean)) holder.append(header_action(action));
	return header;
}

function header_action(action) {
	const cls = action.primary ? "btn-primary" : "btn-default";
	const label = `<span class="enk-action-label">${esc(action.label)}</span>`;
	const icon = action.icon ? frappe.utils.icon(action.icon, "sm") : "";
	if (action.menu) {
		const menu = $(`<div class="dropdown enk-menu">
			<button type="button" class="btn ${cls} btn-sm" data-toggle="dropdown" aria-haspopup="true" aria-expanded="false">
				${icon}${label}${frappe.utils.icon("chevron-down", "xs")}
			</button>
			<div class="dropdown-menu dropdown-menu-right" role="menu"></div>
		</div>`);
		for (const item of action.menu) {
			$(`<button type="button" class="dropdown-item" role="menuitem">${esc(item.label)}</button>`)
				.on("click", item.onclick)
				.appendTo(menu.find(".dropdown-menu"));
		}
		return menu;
	}
	const element = action.href
		? $(`<a class="btn ${cls} btn-sm" href="${esc(action.href)}">${icon}${label}</a>`)
		: $(`<button type="button" class="btn ${cls} btn-sm">${icon}${label}</button>`);
	if (action.onclick) element.on("click", action.onclick);
	return element;
}

// Rute etter /desk/enk-norge. Siste element kan være et objekt med query-parametre,
// for eksempel ["salg", { fane: "forfalt" }].
export function route_href(route = []) {
	const parts = route.filter((part) => typeof part !== "object");
	const query = route.find((part) => typeof part === "object");
	const search = query ? `?${new URLSearchParams(query)}` : "";
	return `/desk/enk-norge${parts.length ? "/" : ""}${parts.map(encodeURIComponent).join("/")}${search}`;
}

// Stripe som ruller sidelengs på smale skjermer. Setter data-fade til «start», «end» eller begge,
// og CSS tonet ut kanten der mer innhold skjuler seg. Fanen som er valgt rulles inn i bildet.
function scroll_hint(el) {
	const update = () => {
		const node = el[0];
		const more = [node.scrollLeft > 2 && "start", node.scrollLeft + node.clientWidth < node.scrollWidth - 2 && "end"].filter(Boolean);
		el.attr("data-fade", more.join(" "));
	};
	el.on("scroll", update);
	new ResizeObserver(update).observe(el[0]);
	return () => {
		const current = el.find('[aria-selected="true"], [aria-current="page"]')[0];
		current?.scrollIntoView?.({ block: "nearest", inline: "center" });
		update();
	};
}

// Faner med antall. Tastatur: pil venstre/høyre, Home og End. Valgt fane lagres av visningen
// i URL-en (?fane=...), så tilbake-knappen og delte lenker virker.
// Returnerer { el, set_counts({key: antall}), set_active(key), panel_id }.
export function tabs({ items, active, label, onchange }) {
	const panel_id = next_id("enk-panel");
	const el = $(`<div class="enk-tabs" role="tablist" aria-label="${esc(label || "")}"></div>`);
	const button_id = (key) => `${panel_id}-tab-${key}`;
	const hint = scroll_hint(el);
	const draw = () => {
		el.empty();
		for (const item of items) {
			const selected = item.key === active;
			const count = item.count === undefined || item.count === null ? "" : `<span class="enk-tab-count">${esc(item.count)}</span>`;
			$(`<button type="button" class="enk-tab" role="tab" id="${button_id(item.key)}"
				aria-selected="${selected}" aria-controls="${panel_id}" tabindex="${selected ? 0 : -1}"
				data-key="${esc(item.key)}"><span>${esc(item.label)}</span>${count}</button>`).appendTo(el);
		}
		hint();
	};
	const select = (key, focus) => {
		if (key === active) return;
		active = key;
		draw();
		if (focus) el.find(`[data-key="${CSS.escape(key)}"]`).trigger("focus");
		onchange?.(key);
	};
	el.on("click", ".enk-tab", (event) => select($(event.currentTarget).attr("data-key")));
	el.on("keydown", ".enk-tab", (event) => {
		const keys = items.map((item) => item.key);
		const at = keys.indexOf($(event.currentTarget).attr("data-key"));
		const target = { ArrowRight: keys[(at + 1) % keys.length], ArrowLeft: keys[(at - 1 + keys.length) % keys.length], Home: keys[0], End: keys[keys.length - 1] }[event.key];
		if (!target) return;
		event.preventDefault();
		select(target, true);
	});
	draw();
	return {
		el,
		panel_id,
		labelled_by: () => button_id(active),
		set_counts(counts) {
			for (const item of items) item.count = counts?.[item.key];
			draw();
		},
		set_active(key) {
			active = key;
			draw();
		},
	};
}

// Rolig rad med nøkkeltall. items: [{ label, value (tekst), href?, route?, tone? }]
export function stat_row(items) {
	const row = $(`<dl class="enk-stats"></dl>`);
	for (const item of items) {
		const inner = `<dt>${esc(item.label)}</dt><dd class="${item.tone ? `is-${item.tone}` : ""}">${esc(item.value)}</dd>`;
		const cell = item.route
			? `<div><a class="enk-stat-link" href="${esc(route_href(item.route))}" data-enk-route="${esc(JSON.stringify(item.route))}">${inner}</a></div>`
			: `<div>${inner}</div>`;
		row.append(cell);
	}
	return row;
}

// Én rolig oppsummeringslinje når det bare er ett tall å vise. note: dempet tekst etter beløpet.
export function summary_line({ label, value, note = "" }) {
	return $(`<p class="enk-summary-line"><span>${esc(label)}</span> <strong>${esc(value)}</strong>${note ? ` <span class="enk-muted">${esc(note)}</span>` : ""}</p>`);
}

export function skeleton_rows(count = 5) {
	return `<div class="enk-skeleton" aria-hidden="true">${Array.from({ length: count }, () => `<div class="skeleton enk-skeleton-row"></div>`).join("")}</div>`;
}

// Tom tilstand: forklarer og tilbyr handlingen. Feil: forteller hva som skjedde og tilbyr «Prøv igjen».
export function state_block({ title, text = "", action_label = "", onaction = null, assertive = false }) {
	const block = $(`<section class="enk-state" role="${assertive ? "alert" : "status"}">
		<h2>${esc(title)}</h2>
		${text ? `<p>${esc(text)}</p>` : ""}
		${action_label ? `<button type="button" class="btn btn-default btn-sm">${esc(action_label)}</button>` : ""}
	</section>`);
	if (action_label) block.find("button").on("click", onaction);
	return block;
}

export function error_state(onretry, text = __("Kunne ikke hente listen. Sjekk nettforbindelsen og prøv igjen.")) {
	return state_block({ title: __("Noe gikk galt"), text, action_label: __("Prøv igjen"), onaction: onretry, assertive: true });
}

// Bilagsliste. Tabell på skjerm, to linjer per rad på mobil. Hele raden er en lenke.
// variant: "sales" | "purchases" | "mixed".
// empty: { title, text, action_label, onaction }
// Returnerer { reload(args, empty) }. Utdatert svar fra en tidligere forespørsel kastes.
export function document_list({ target, args, variant = "mixed", empty, on_loaded }) {
	const container = $(target);
	let token = 0;
	let current = args;
	let current_empty = empty;
	const load = () => {
		const mine = ++token;
		container.html(skeleton_rows());
		frappe.call({
			method: "enk_norge.documents.list_documents",
			args: { limit: 200, ...current },
			callback: (response) => {
				if (mine !== token) return;
				const rows = response.message || [];
				container.empty().append(rows.length ? rows_html(rows, variant) : empty_block(current_empty));
				on_loaded?.(rows);
			},
			error: () => {
				if (mine !== token) return;
				container.empty().append(error_state(load));
			},
		});
	};
	load();
	return {
		// Én liste bruker ett svarnummer, så et sent svar fra en tidligere fane kastes.
		reload(next, next_empty) {
			if (next) current = next;
			if (next_empty) current_empty = next_empty;
			load();
		},
	};
}

function empty_block(empty = {}) {
	return state_block({
		title: empty.title || __("Ingenting her ennå"),
		text: empty.text || "",
		action_label: empty.action_label || "",
		onaction: empty.onaction,
	});
}

function rows_html(rows, variant) {
	const heads = {
		sales: [__("Nr."), __("Kunde"), __("Dato"), __("Forfall"), __("Beløp"), __("Status")],
		purchases: [__("Nr."), __("Leverandør"), __("Dato"), "", __("Beløp"), __("Status")],
		mixed: [__("Nr."), __("Motpart"), __("Dato"), __("Type"), __("Beløp"), __("Status")],
	}[variant];
	return `<div class="enk-list enk-list-${variant}">
		<div class="enk-list-head" aria-hidden="true">${heads.map((head, index) => `<span class="enk-c${index + 1}${index === 4 ? " is-amount" : ""}">${esc(head)}</span>`).join("")}</div>
		<ul class="enk-list-rows">${rows.map((row) => row_html(row, variant)).join("")}</ul>
	</div>`;
}

function row_html(row, variant) {
	const label = doctype_label(row.doctype, row);
	const party = row.party || row.description || label;
	const due = variant === "sales" && row.due_date && ["unpaid", "overdue"].includes(row.status) ? user_date(row.due_date) : "";
	const third = variant === "mixed" ? esc(label) : variant === "sales" ? due : "";
	const partly = ["unpaid", "overdue"].includes(row.status) && row.outstanding_amount !== undefined
		&& Math.abs(num(row.outstanding_amount) - num(row.total)) > 0.005;
	const number = display_number(row.name, row.bill_no);
	const meta = [variant === "mixed" ? `${label} ${number}` : number, user_date(row.posting_date), due && `${__("forfall")} ${due}`].filter(Boolean).join(" · ");
	return `<li><a class="enk-row" href="${esc(document_href(row.doctype, row.name))}" data-enk-document="${esc(JSON.stringify([row.doctype, row.name]))}">
		<span class="enk-c1 enk-cell-nr"${number !== row.name ? ` title="${esc(row.name)}"` : ""}>${esc(number)}</span>
		<span class="enk-c2 enk-cell-party">${esc(party)}</span>
		<span class="enk-c3 enk-cell-date">${esc(user_date(row.posting_date))}</span>
		<span class="enk-c4 enk-cell-due ${row.status === "overdue" ? "is-overdue" : ""}">${third}</span>
		<span class="enk-c5 enk-cell-amount is-amount">${esc(format_money(row.total, row.currency))}${partly ? `<small>${esc(__("gjenstår {0}", [format_money(row.outstanding_amount, row.currency)]))}</small>` : ""}</span>
		<span class="enk-c6 enk-cell-status">${status_label(row.status, row.payment_method)}</span>
		<span class="enk-cell-meta">${esc(meta)}</span>
	</a></li>`;
}

// Søkefelt for lister. onsearch kalles etter en kort pause i skrivingen.
export function search_box({ placeholder, value = "", onsearch }) {
	const box = $(`<input type="search" class="form-control enk-search" autocomplete="off"
		placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}" value="${esc(value)}">`);
	let timer;
	box.on("input", (event) => {
		clearTimeout(timer);
		timer = setTimeout(() => onsearch(event.target.value.trim()), 250);
	});
	return box;
}

// Fjernbart filter, for eksempel en måned eller en kostnadstype fra oversikten.
export function filter_chip(label, onremove) {
	const chip = $(`<button type="button" class="btn btn-default btn-xs enk-chip" aria-label="${esc(__("Fjern filteret {0}", [label]))}">
		${esc(label)} ${frappe.utils.icon("close", "xs")}</button>`);
	return chip.on("click", onremove);
}

// En liste med oppgaver eller innganger. items: [{ title, text, route | href | onclick, tone, action }]
// action: kort tekst på knappen til høyre, for eksempel «Bokfør». Uten den vises en pil.
export function task_list(items) {
	const list = $(`<ul class="enk-tasks"></ul>`);
	for (const item of items) {
		const go = item.action
			? `<span class="enk-task-action${item.tone ? ` is-${item.tone}` : ""}">${esc(item.action)}</span>`
			: `<span class="enk-task-go" aria-hidden="true">${frappe.utils.icon("right", "sm")}</span>`;
		const inner = `<span class="enk-task-body"><span class="enk-task-title">${esc(item.title)}</span>${item.text ? `<span class="enk-task-text">${esc(item.text)}</span>` : ""}</span>${go}`;
		const li = item.route
			? $(`<li><a class="enk-task ${item.tone ? `is-${item.tone}` : ""}" href="${esc(route_href(item.route))}" data-enk-route="${esc(JSON.stringify(item.route))}">${inner}</a></li>`)
			: item.href
				? $(`<li><a class="enk-task" href="${esc(item.href)}">${inner}</a></li>`)
				: $(`<li><button type="button" class="enk-task ${item.tone ? `is-${item.tone}` : ""}">${inner}</button></li>`).on("click", item.onclick);
		list.append(li);
	}
	return list;
}

// Opplysninger som etikett og verdi. rows: [[etikett, verdi]]
export function facts(rows) {
	return `<dl class="enk-facts">${rows.filter(Boolean).map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl>`;
}

// Overskrift over en gruppe på siden.
export function section(title, body) {
	const id = next_id("enk-sec");
	const el = $(`<section class="enk-section" aria-labelledby="${id}"><h2 id="${id}">${esc(title)}</h2></section>`);
	if (body) el.append(body);
	return el;
}

// Underfaner som er egne ruter, for eksempel Fakturaer og Tilbud under Salg.
// items: [{ label, route, active }]
export function sub_nav(items, label) {
	const nav = $(`<nav class="enk-subnav" aria-label="${esc(label)}"></nav>`);
	for (const item of items) {
		nav.append(`<a class="enk-subnav-link" href="${esc(route_href(item.route))}" data-enk-route="${esc(JSON.stringify(item.route))}"${item.active ? ' aria-current="page"' : ""}>${esc(item.label)}</a>`);
	}
	scroll_hint(nav)();
	return nav;
}

// Hurtigsøk i sidehodet. sources: [{ key, label, search(tekst) -> Promise<[{ title, text, route }]> }].
// Nye kilder (produkter, prosjekter) legges til i listen app.search_sources.
export function quick_search({ sources, onopen }) {
	const id = next_id("enk-quick");
	const el = $(`<div class="enk-quick">
		<button type="button" class="btn btn-default btn-sm enk-quick-toggle" aria-label="${esc(__("Søk"))}" aria-expanded="false">${frappe.utils.icon("search", "sm")}</button>
		<div class="enk-quick-field">
			<input type="search" class="form-control" role="combobox" aria-expanded="false" aria-controls="${id}" aria-autocomplete="list"
				autocomplete="off" placeholder="${esc(__("Søk"))}" aria-label="${esc(__("Søk i bilag, kontakter, produkter og prosjekter"))}">
		</div>
		<div class="enk-quick-results" id="${id}" role="listbox" hidden></div>
	</div>`);
	const input = el.find("input");
	const box = el.find(".enk-quick-results");
	let token = 0;
	let timer;
	let items = [];
	let active = -1;
	const close = () => {
		box.prop("hidden", true).empty();
		input.attr("aria-expanded", "false").removeAttr("aria-activedescendant");
		items = [];
		active = -1;
	};
	const highlight = (index) => {
		active = (index + items.length) % items.length;
		box.find(".enk-quick-item").removeClass("is-active").attr("aria-selected", "false").eq(active).addClass("is-active").attr("aria-selected", "true");
		input.attr("aria-activedescendant", box.find(".enk-quick-item").eq(active).attr("id"));
	};
	const choose = (index) => {
		const item = items[index];
		if (!item) return;
		close();
		input.val("");
		onopen(item.route);
	};
	const draw = (groups) => {
		items = groups.flatMap((group) => group.results);
		box.empty();
		if (!items.length) {
			box.append(`<p class="enk-quick-empty">${esc(__("Ingen treff."))}</p>`);
		}
		let index = 0;
		for (const group of groups.filter((entry) => entry.results.length)) {
			box.append(`<div class="enk-quick-group" role="presentation">${esc(group.label)}</div>`);
			for (const result of group.results) {
				$(`<div class="enk-quick-item" role="option" id="${id}-${index}" aria-selected="false" data-index="${index}">
					<span class="enk-quick-title">${esc(result.title)}</span><span class="enk-quick-text">${esc(result.text || "")}</span></div>`).appendTo(box);
				index += 1;
			}
		}
		box.prop("hidden", false);
		input.attr("aria-expanded", "true");
		active = -1;
	};
	input.on("input", () => {
		clearTimeout(timer);
		const text = input.val().trim();
		if (text.length < 2) {
			token += 1;
			close();
			return;
		}
		timer = setTimeout(async () => {
			const mine = ++token;
			const groups = await Promise.all(sources.map(async (source) => ({
				label: source.label,
				results: await source.search(text).catch(() => []),
			})));
			if (mine === token) draw(groups);
		}, 200);
	});
	input.on("keydown", (event) => {
		if (event.key === "Escape") close();
		else if (event.key === "ArrowDown" && items.length) { event.preventDefault(); highlight(active + 1); }
		else if (event.key === "ArrowUp" && items.length) { event.preventDefault(); highlight(active - 1); }
		else if (event.key === "Enter" && active >= 0) { event.preventDefault(); choose(active); }
	});
	box.on("mousedown", ".enk-quick-item", (event) => {
		event.preventDefault();
		choose(Number($(event.currentTarget).attr("data-index")));
	});
	// På mobil er søket et ikon i sidehodet. Feltet legger seg over sidehodet mens det er åpent.
	const toggle = el.find(".enk-quick-toggle");
	const fold = () => {
		el.removeClass("is-open");
		toggle.attr("aria-expanded", "false");
	};
	toggle.on("click", () => {
		el.addClass("is-open");
		toggle.attr("aria-expanded", "true");
		input.trigger("focus");
	});
	input.on("keydown", (event) => {
		if (event.key === "Escape") {
			fold();
			toggle.trigger("focus");
		}
	});
	input.on("blur", () => setTimeout(() => {
		close();
		if (!input.val().trim()) fold();
	}, 100));
	return el;
}
