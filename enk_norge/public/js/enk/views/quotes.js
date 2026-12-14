// Tilbud under Salg: liste med faner per status, tilbudsvisning med neste steg, og skjema.
import { error_state, page_header, search_box, skeleton_rows, state_block, sub_nav, summary_line, tabs } from "../components.js";
import { render_quote_editor } from "../editors/quote.js";
import { display_number, esc, format_nok, num, user_date } from "../format.js";
import { call, data_table, pill } from "../lists.js";

// Underfanene under Salg. active: "invoices" | "quotes".
export function sales_nav(active) {
	return sub_nav([
		{ label: __("Fakturaer"), route: ["salg"], active: active === "invoices" },
		{ label: __("Tilbud"), route: ["salg", "tilbud"], active: active === "quotes" },
		{ label: __("Faste fakturaer"), route: ["salg", "faste"], active: active === "recurring" },
	], __("Salg"));
}

const STATUS = () => ({
	draft: [__("Utkast"), "gray"],
	sent: [__("Sendt"), "blue"],
	accepted: [__("Akseptert"), "green"],
	declined: [__("Avslått"), "red"],
	expired: [__("Utløpt"), "orange"],
});

function quote_pill(status) {
	const [label, color] = STATUS()[status] || [status, "gray"];
	return pill(label, color);
}

// parts: ["salg", "tilbud", ...]. Ny: [.., "ny"]. Visning: [.., navn]. Redigering: [.., navn, "rediger"].
export function render_quotes(app, parts = ["salg", "tilbud"]) {
	const [, , name, action] = parts;
	if (name === "ny") return render_quote_editor(app);
	if (name && action === "rediger") return render_quote_editor(app, name);
	if (name) return render_quote(app, name);
	return render_quote_list(app);
}

function render_quote_list(app) {
	const guard = app.guard();
	const company = app.company();
	const query = app.query();
	const items = [
		{ key: "alle", label: __("Alle"), status: "" },
		{ key: "utkast", label: __("Utkast"), status: "draft" },
		{ key: "sendt", label: __("Sendt"), status: "sent" },
		{ key: "akseptert", label: __("Akseptert"), status: "accepted" },
		{ key: "avslatt", label: __("Avslått"), status: "declined" },
		{ key: "utlopt", label: __("Utløpt"), status: "expired" },
	];
	const empty = {
		alle: { title: __("Ingen tilbud ennå"), text: __("Lag et tilbud til en kunde. Når kunden sier ja, gjør du det om til en faktura med ett klikk.") },
		utkast: { title: __("Ingen utkast"), text: __("Et tilbud er et utkast til du har sendt det.") },
		sendt: { title: __("Ingen tilbud venter på svar"), text: __("Tilbud du har sendt og som fortsatt er gyldige, vises her.") },
		akseptert: { title: __("Ingen aksepterte tilbud"), text: __("Når en kunde har sagt ja, merker du tilbudet som akseptert.") },
		avslatt: { title: __("Ingen avslåtte tilbud"), text: __("Tilbud kunden har takket nei til, vises her.") },
		utlopt: { title: __("Ingen utløpte tilbud"), text: __("Sendte tilbud som er forbi «gyldig til», vises her.") },
	};
	const state = { tab: items.some((item) => item.key === query.get("fane")) ? query.get("fane") : "alle", search: "" };
	const new_quote = () => app.go(["salg", "tilbud", "ny"]);
	app.body.append(page_header({ title: __("Salg"), actions: [{ label: __("Nytt tilbud"), primary: true, icon: "add", onclick: new_quote }] }), sales_nav("quotes"));
	const summary = $(`<div class="enk-summary"></div>`);
	const tab_bar = tabs({
		items: items.map(({ key, label }) => ({ key, label })),
		active: state.tab,
		label: __("Tilbud"),
		onchange: (key) => {
			state.tab = key;
			app.set_query({ fane: key === "alle" ? "" : key });
			load();
		},
	});
	const search = search_box({ placeholder: __("Søk på tilbudsnummer eller kunde"), onsearch: (value) => { state.search = value; load(); } });
	const panel = $(`<div class="enk-panel" role="tabpanel" id="${tab_bar.panel_id}"></div>`);
	app.body.append(summary, $(`<div class="enk-toolbar"></div>`).append(tab_bar.el, search), panel);

	let token = 0;
	const load = () => {
		const mine = ++token;
		panel.attr("aria-labelledby", tab_bar.labelled_by()).html(skeleton_rows(5));
		const current = items.find((item) => item.key === state.tab);
		call("enk_norge.quotes.list_quotes", { company, status: current.status || undefined, search: state.search || undefined, limit: 200 }).then((rows) => {
			if (mine !== token || !guard()) return;
			panel.empty();
			if (!rows.length) {
				panel.append(state.search
					? state_block({ title: __("Ingen treff"), text: __("Prøv et annet søk.") })
					: state_block({ ...empty[state.tab], action_label: ["alle", "utkast"].includes(state.tab) ? __("Nytt tilbud") : "", onaction: new_quote }));
				return;
			}
			panel.append(quotes_table(rows));
		}).catch(() => {
			if (mine === token && guard()) panel.empty().append(error_state(load));
		});
	};
	load();

	call("enk_norge.quotes.quote_counts", { company }).then((data) => {
		if (!guard()) return;
		tab_bar.set_counts(Object.fromEntries(items.map((item) => [item.key, data.counts[item.status || "all"]])));
		const waiting = data.counts.sent;
		summary.append(summary_line({
			label: __("Venter på svar"),
			value: format_nok(data.open_value),
			note: waiting ? (waiting === 1 ? __("i 1 sendt tilbud") : __("i {0} sendte tilbud", [waiting])) : "",
		}));
	}).catch(() => {});
}

function quotes_table(rows) {
	return data_table({
		label: __("Tilbud"),
		columns: [
			{ label: __("Nr."), width: "130px", render: (row) => `<span class="enk-muted" title="${esc(row.name)}">${esc(display_number(row.name))}</span>` },
			{ label: __("Kunde"), role: "title", width: "minmax(0, 1.6fr)", render: (row) => esc(row.customer_name) },
			{ label: __("Dato"), width: "100px", render: (row) => `<span class="enk-muted">${esc(user_date(row.transaction_date))}</span>` },
			{ label: __("Gyldig til"), width: "100px", render: (row) => `<span class="${row.status === "expired" ? "enk-overdue" : "enk-muted"}">${esc(user_date(row.valid_till))}</span>` },
			{ label: __("Beløp"), role: "amount", align: "right", width: "120px", render: (row) => esc(format_nok(row.total)) },
			{ label: __("Status"), role: "status", width: "110px", render: (row) => (row.invoice ? pill(__("Fakturert"), "green") : quote_pill(row.status)) },
		],
		rows,
		meta: (row) => [display_number(row.name), `${__("dato")} ${user_date(row.transaction_date)}`, row.valid_till && `${__("gyldig til")} ${user_date(row.valid_till)}`].filter(Boolean).join(" · "),
		link: (row) => ({ route: ["salg", "tilbud", row.name] }),
	});
}

function render_quote(app, name) {
	const guard = app.guard();
	const back = { label: __("Tilbud"), route: ["salg", "tilbud"] };
	app.body.append(page_header({ title: __("Tilbud"), back }), `<div class="enk-skeleton-page">${skeleton_rows(4)}</div>`);
	call("enk_norge.quotes.get_quote", { name }).then((quote) => {
		if (guard()) draw_quote(app, quote, back);
	}).catch(() => {
		if (!guard()) return;
		app.body.empty().append(
			page_header({ title: __("Fant ikke tilbudet"), back }),
			state_block({ title: __("Fant ikke tilbudet"), text: __("Det kan være slettet, eller du mangler tilgang."), action_label: back.label, onaction: () => app.go(back.route) }),
		);
	});
}

function draw_quote(app, quote, back) {
	app.page.set_title(`${__("Tilbud")} ${quote.name}`);
	app.body.empty().append(page_header({ title: quote.customer_name || quote.customer, subtitle: `${__("Tilbud")} ${display_number(quote.name)}`, back }));
	app.add_quick_search();
	const reload = () => app.route();
	const sheet = $(`<article class="enk-surface enk-sheet" aria-label="${esc(__("Tilbudet"))}">${sheet_html(quote)}</article>`);
	const side = $(`<aside class="enk-side" aria-label="${esc(__("Status og handlinger"))}"></aside>`);
	app.body.append($(`<div class="enk-doc-grid"></div>`).append(sheet, side));
	const mail_slot = $(`<div class="enk-mail-slot"></div>`);
	const steps = quote_steps(quote);
	const handlers = {
		send: () => open_mail_panel(quote, mail_slot, reload),
		edit: () => app.go(["salg", "tilbud", quote.name, "rediger"]),
		pdf: () => {
			const params = new URLSearchParams({ doctype: "Quotation", name: quote.name, format: quote.print_format, no_letterhead: "1" });
			window.open(`/api/method/frappe.utils.print_format.download_pdf?${params}`, "_blank", "noopener");
		},
		sent: () => set_status(quote, "sent", __("Merket som sendt."), reload),
		accepted: () => set_status(quote, "accepted", __("Tilbudet er akseptert."), reload),
		declined: () => frappe.confirm(__("Vil du merke tilbudet som avslått? Du kan åpne det igjen etterpå."), () => set_status(quote, "declined", __("Tilbudet er merket som avslått."), reload)),
		reopen: () => set_status(quote, "sent", __("Tilbudet er åpnet igjen."), reload),
		invoice: () => frappe.confirm(__("Vil du lage en fakturakladd fra tilbudet? Kladden bokføres ikke før du har kontrollert den."), () => convert(app, quote)),
		open_invoice: () => app.open_document("Sales Invoice", quote.invoice),
	};
	const labels = {
		send: quote.sent_at ? __("Send på e-post igjen") : __("Send på e-post"),
		edit: __("Rediger"),
		pdf: __("Last ned PDF"),
		sent: __("Merk som sendt"),
		accepted: __("Merk som akseptert"),
		declined: __("Merk som avslått"),
		reopen: __("Åpne på nytt"),
		invoice: __("Gjør om til faktura"),
		open_invoice: __("Åpne fakturaen"),
	};
	const button = (key, primary) => `<button type="button" class="btn ${primary ? "btn-primary" : "btn-default"}" data-step="${key}">${esc(labels[key])}</button>`;
	const buttons = $(`<div class="enk-next">
		${steps.primary.map((key) => button(key, true)).join("")}
		${steps.other.length ? `<div class="enk-steps-other">${steps.other.map((key) => button(key, false)).join("")}</div>` : ""}
	</div>`);
	buttons.find("[data-step]").on("click", (event) => handlers[$(event.currentTarget).attr("data-step")]());
	side.append(
		`<div class="enk-side-status">${quote.invoice ? pill(__("Fakturert"), "green") : quote_pill(quote.status)}</div>`,
		`<p class="enk-guidance">${esc(guidance(quote))}</p>`,
		buttons,
		mail_slot,
		mail_log_html(quote),
		`<footer class="enk-side-footer">${quote.can_delete ? `<button class="btn btn-default btn-sm text-danger" type="button" data-delete>${__("Slett tilbudet")}</button>` : ""}</footer>`,
	);
	side.find("[data-delete]").on("click", () => frappe.confirm(
		__("Vil du slette tilbudet? Det kan ikke angres."),
		() => call("enk_norge.quotes.delete_quote", { name: quote.name }, { post: true, freeze: true }).then(() => {
			frappe.show_alert({ message: __("Tilbudet er slettet."), indicator: "green" });
			app.go(back.route);
		}).catch(() => {}),
	));
}

function quote_steps(quote) {
	if (quote.invoice) return { primary: ["open_invoice"], other: ["pdf"] };
	const edit = quote.can_edit ? ["edit"] : [];
	const convert_step = quote.can_convert ? ["invoice"] : [];
	if (quote.state === "draft") return { primary: ["send"], other: [...edit, "pdf", "sent", "accepted", "declined"] };
	if (quote.state === "sent") return { primary: ["accepted"], other: [...convert_step, "send", "declined", ...edit, "pdf"] };
	if (quote.state === "accepted") return { primary: convert_step, other: ["send", ...edit, "pdf"] };
	return { primary: ["reopen"], other: ["pdf"] };
}

function guidance(quote) {
	if (quote.invoice) return __("Tilbudet er gjort om til en faktura. Fakturaen bokføres og sendes fra fakturaen.");
	if (quote.state === "draft") return __("Tilbudet er et utkast. Send det på e-post, eller last ned PDF-en og send det selv, og merk det som sendt.");
	if (quote.status === "expired") return __("Tilbudet er sendt, men gyldigheten har gått ut. Rediger datoen for å åpne det igjen, eller merk det som akseptert eller avslått.");
	if (quote.state === "sent") return __("Tilbudet er sendt og venter på svar fra kunden. Merk det som akseptert når kunden sier ja.");
	if (quote.state === "accepted") return __("Kunden har sagt ja. Gjør tilbudet om til en fakturakladd.");
	return __("Kunden har takket nei. Du kan åpne tilbudet på nytt hvis det blir aktuelt igjen.");
}

function sheet_html(quote) {
	const facts = [
		[__("Kunde"), quote.customer_name],
		[__("Tilbudsdato"), user_date(quote.transaction_date)],
		quote.valid_till && [__("Gyldig til"), user_date(quote.valid_till)],
		quote.description && [__("Om leveransen"), quote.description],
	].filter(Boolean);
	const money = (value) => esc(format_nok(value));
	const totals = num(quote.tax_total)
		? [[__("Ekskl. MVA"), quote.net_total], [__("MVA"), quote.tax_total], [__("Totalt"), quote.grand_total]]
		: [[__("Totalt"), quote.grand_total]];
	return `<dl class="enk-facts">${facts.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl>
		<table class="enk-lines"><thead><tr><th>${__("Beskrivelse")}</th><th class="is-amount">${__("Antall")}</th><th class="is-amount">${__("Pris")}</th><th class="is-amount">${__("Beløp")}</th></tr></thead>
		<tbody>${quote.lines.map((line) => `<tr><td>${esc(line.description)}</td><td class="is-amount" data-label="${__("Antall")}">${esc(num(line.qty).toLocaleString("nb-NO"))}</td><td class="is-amount" data-label="${__("Pris")}">${money(line.rate)}</td><td class="is-amount" data-label="${__("Beløp")}">${money(line.amount)}</td></tr>`).join("")}</tbody></table>
		<dl class="enk-totals">${totals.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${money(value)}</dd></div>`).join("")}</dl>`;
}

function mail_log_html(quote) {
	if (!quote.mail_log?.length) return "";
	return `<section class="enk-side-block"><h2>${__("Sendt på e-post")}</h2><ul>${quote.mail_log.map((entry) => `<li>${esc(entry.recipients)} <span class="enk-muted">${esc(frappe.datetime.str_to_user(String(entry.sent_at).replace("T", " ")))}</span></li>`).join("")}</ul></section>`;
}

function set_status(quote, status, message, done) {
	call("enk_norge.quotes.set_quote_status", { name: quote.name, status }, { post: true, freeze: true }).then(() => {
		frappe.show_alert({ message, indicator: "green" });
		done();
	}).catch(() => {});
}

function convert(app, quote) {
	call("enk_norge.quotes.quote_to_invoice", { name: quote.name }, { post: true, freeze: true, freeze_message: __("Lager fakturakladd") }).then((created) => {
		frappe.show_alert({ message: created.reused ? __("Tilbudet har allerede en fakturakladd. Åpner den.") : __("Fakturakladden er laget. Kontroller og bokfør den."), indicator: "blue" });
		app.open_document(created.doctype, created.name);
	}).catch(() => {});
}

// Panel for å sende tilbudet: mottakere, emne og tekst. Viser tydelig feil når e-post ikke er satt opp.
async function open_mail_panel(quote, slot, done) {
	if (slot.children().length) {
		slot.empty();
		return;
	}
	slot.html(skeleton_rows(2));
	let defaults;
	try {
		defaults = await call("enk_norge.mailing.mail_defaults", { doctype: "Quotation", name: quote.name, kind: "quote" });
	} catch (error) {
		slot.empty();
		return;
	}
	const panel = $(`<section class="enk-mail enk-side-block" aria-label="${esc(__("Send tilbudet"))}">
		<h2>${__("Send tilbudet")}</h2>
		${defaults.can_send ? "" : `<p class="enk-mail-error" role="alert">${esc(defaults.error || "")}</p>`}
		<div class="enk-field"><label for="enk-mail-to">${__("Til")}</label><input id="enk-mail-to" class="form-control" type="text" inputmode="email" autocomplete="off"><p class="enk-help">${__("Flere mottakere skilles med komma.")}</p></div>
		<div class="enk-field"><label for="enk-mail-subject">${__("Emne")}</label><input id="enk-mail-subject" class="form-control" type="text"></div>
		<div class="enk-field"><label for="enk-mail-text">${__("Melding")}</label><textarea id="enk-mail-text" class="form-control" rows="7"></textarea><p class="enk-help">${esc(__("PDF-en {0} legges ved.", [defaults.filename]))}</p></div>
		<div class="enk-mail-actions"><button type="button" class="btn btn-default btn-sm" data-cancel>${__("Avbryt")}</button><button type="button" class="btn btn-primary btn-sm" data-send ${defaults.can_send ? "" : "disabled"}>${__("Send")}</button></div>
	</section>`);
	panel.find("#enk-mail-to").val((defaults.recipients || []).join(", "));
	panel.find("#enk-mail-subject").val(defaults.subject || "");
	panel.find("#enk-mail-text").val(defaults.message || "");
	panel.find("[data-cancel]").on("click", () => slot.empty());
	panel.find("[data-send]").on("click", () => {
		const recipients = panel.find("#enk-mail-to").val().trim();
		if (!recipients) {
			frappe.msgprint(__("Skriv inn mottakerens e-postadresse."));
			return;
		}
		call("enk_norge.mailing.send_quote", {
			name: quote.name,
			recipients,
			subject: panel.find("#enk-mail-subject").val().trim(),
			message: panel.find("#enk-mail-text").val().trim(),
		}, { post: true, freeze: true, freeze_message: __("Sender") }).then(() => {
			frappe.show_alert({ message: __("Tilbudet er sendt."), indicator: "green" });
			done();
		}).catch(() => {});
	});
	slot.empty().append(panel);
	panel.find(defaults.recipients?.length ? "#enk-mail-subject" : "#enk-mail-to").trigger("focus");
}
