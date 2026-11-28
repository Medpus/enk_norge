// Avstemming av banklinjer: forslag per linje, bekreft med ett klikk, andre valg i en meny, angre.
// Backend ligger i enk_norge.bank_reconcile. Beløp derfra er tekst med punktum og gjøres om med num().
import { call } from "./common.js";
import { error_state, skeleton_rows, state_block } from "../components.js";
import { parse_amount } from "../forms.js";
import { display_number, document_href, esc, format_nok, num, user_date } from "../format.js";

const API = "enk_norge.bank_reconcile.";
const PAGE = 50;
const CONFIDENCE = () => ({
	high: [__("Sikkert treff"), "green"],
	medium: [__("Sannsynlig"), "blue"],
	low: [__("Usikkert"), "gray"],
});

export function signed_amount(amount) {
	const value = num(amount);
	return `${value < 0 ? "−" : "+"}${format_nok(Math.abs(value))}`;
}

// Forslagets tittel med kort bilagsnummer. Rå serienavn (ACC-PINV-...) vises ikke.
export function suggestion_title(item) {
	if (item.kind === "invoice") return `${voucher_label(item.doctype)} ${display_number(item.name, item.bill_no)}, ${item.party}`;
	return [voucher_label(item.doctype), item.party || item.text].filter(Boolean).join(", ");
}

function amount_html(line) {
	const out = line.direction === "out";
	return `<span class="enk-recon-amount ${out ? "is-out" : "is-in"}">${esc(signed_amount(line.amount))}<span class="enk-sr"> ${esc(out ? __("ut") : __("inn"))}</span></span>`;
}

function line_html(line) {
	return `<div class="enk-recon-line">
		<div class="enk-recon-main">
			<span class="enk-recon-date">${esc(user_date(line.date))}</span>
			<span class="enk-recon-text" title="${esc(line.transaction_id)}">${esc(line.description || line.transaction_id)}</span>
		</div>
		${amount_html(line)}
	</div>`;
}

function document_link(doctype, name, label) {
	return `<a href="${esc(document_href(doctype, name))}" target="_blank" rel="noopener" title="${esc(name)}">${esc(label)}</a>`;
}

function voucher_label(doctype) {
	return doctype === "Payment Entry" ? __("Betaling") : doctype === "Sales Invoice" ? __("Faktura") : doctype === "Purchase Invoice" ? __("Kjøp") : __("Postering");
}

// Kort dialog. fields følger frappe.ui.Dialog, men uten sammenleggbare seksjoner og datovelger.
function ask({ title, fields, primary_label, onsubmit, description = "" }) {
	const dialog = new frappe.ui.Dialog({
		title,
		fields: [
			...(description ? [{ fieldtype: "HTML", options: `<p class="enk-muted">${esc(description)}</p>` }] : []),
			...fields,
		],
		primary_action_label: primary_label,
		primary_action: async (values) => {
			dialog.disable_primary_action?.();
			try {
				if ((await onsubmit(values, dialog)) !== false) dialog.hide();
			} finally {
				dialog.enable_primary_action?.();
			}
		},
	});
	dialog.show();
	return dialog;
}

// Dialog som lar brukeren velge en bokført betaling eller postering å koble banklinjen til.
function link_dialog(ctx, line, run) {
	const dialog = new frappe.ui.Dialog({
		title: __("Koble til en betaling som er bokført"),
		fields: [{ fieldtype: "HTML", fieldname: "list" }],
	});
	const holder = $(`<div class="enk-recon-link-list">${skeleton_rows(3)}</div>`);
	dialog.fields_dict.list.$wrapper.empty().append(
		`<p class="enk-muted">${esc(__("Betalinger og posteringer på bankkontoen som ikke er knyttet til en banklinje ennå."))}</p>`,
		holder,
	);
	dialog.show();
	call(API + "link_candidates", { company: ctx.company, bank_transaction: line.name }, { type: "GET", freeze: false }).then((rows) => {
		holder.empty();
		if (!rows.length) {
			holder.append(`<p class="enk-muted">${esc(__("Fant ingen bokførte betalinger eller posteringer som passer. Bokfør betalingen først, eller velg et annet alternativ."))}</p>`);
			return;
		}
		const list = $(`<ul class="enk-recon-candidates"></ul>`).appendTo(holder);
		for (const row of rows) {
			const item = $(`<li><button type="button" class="enk-recon-candidate">
				<span class="enk-recon-candidate-main"><strong>${esc(voucher_label(row.doctype))}${row.party ? `, ${esc(row.party)}` : ""}</strong>
				<small>${esc([user_date(row.posting_date), row.text, row.name].filter(Boolean).join(" · "))}</small></span>
				<span class="enk-recon-candidate-amount">${esc(format_nok(num(row.amount)))}${row.same_amount ? `<small>${esc(__("samme beløp"))}</small>` : ""}</span>
			</button></li>`).appendTo(list);
			item.find("button").on("click", () => {
				dialog.hide();
				run("link_existing", { doctype: row.doctype, name: row.name }, __("Koblet til {0} {1}.", [voucher_label(row.doctype).toLowerCase(), esc(row.name)]));
			});
		}
	}).catch(() => {
		holder.empty().append(error_state(() => { dialog.hide(); link_dialog(ctx, line, run); }, __("Kunne ikke hente betalingene. Prøv igjen.")));
	});
}

function open_row(ctx, line) {
	const inbound = line.direction === "in";
	const top = line.suggestions[0];
	const row = $(`<li class="enk-recon-row" data-name="${esc(line.name)}"><div class="enk-recon-inner">
		${line_html(line)}
		<div class="enk-recon-suggest"></div>
	</div></li>`);
	const suggest = row.find(".enk-recon-suggest");
	const set_busy = (busy) => row.toggleClass("is-busy", busy).find("button").prop("disabled", busy);

	const run = async (method, args, message) => {
		set_busy(true);
		try {
			await call(API + method, { company: ctx.company, bank_transaction: line.name, ...args }, { freeze: false });
		} catch (error) {
			set_busy(false);
			return;
		}
		ctx.leave(row);
		ctx.changed();
		// Frappe binder handlingen til et element med data-action inne i meldingen.
		frappe.show_alert({ message: `${message} <a href="#" class="enk-undo-link" data-action="undo">${esc(__("Angre"))}</a>`, indicator: "green" }, 15, {
			undo: (event) => {
				event.preventDefault();
				$(event.currentTarget).closest(".desk-alert").find(".close").trigger("click");
				undo(ctx, line.name);
			},
		});
	};

	const menu = [];
	const heading = (text) => menu.push({ heading: text });
	if (line.suggestions.length > 1) {
		heading(__("Andre forslag"));
		for (const item of line.suggestions.slice(1)) menu.push({ label: suggestion_title(item), onclick: () => confirm_suggestion(item) });
	}
	if (top?.kind === "invoice") {
		menu.push({ label: __("Bekreft med gebyr"), onclick: () => fee_dialog(top) });
	}
	if (menu.length) menu.push({ divider: true });
	heading(__("Dette er noe annet"));
	menu.push({ label: __("Koble til en betaling som er bokført"), onclick: () => link_dialog(ctx, line, run) });
	if (inbound) {
		menu.push({ label: __("Innskudd fra meg privat"), onclick: () => owner_confirm("Deposit", __("Bokfører linjen som innskudd fra deg, ikke som inntekt.")) });
	} else {
		menu.push({ label: __("Nytt kjøp eller utgift"), onclick: () => ctx.app.go(["kjop", "ny", { dato: line.date, belop: Math.abs(num(line.amount)).toFixed(2), tekst: line.description, betaling: "Bank" }]) });
		menu.push({ label: __("Bankgebyr"), onclick: () => confirm_fee_line() });
		menu.push({ label: __("Uttak til meg privat"), onclick: () => owner_confirm("Withdrawal", __("Bokfører linjen som uttak til deg. Uttak er ikke en kostnad.")) });
		menu.push({ label: __("Tilbakebetaling av innskudd"), onclick: () => owner_confirm("Refund", __("Bokfører linjen som tilbakebetaling av penger du tidligere satte inn.")) });
	}
	menu.push({ divider: true });
	menu.push({ label: __("Ignorer linjen"), onclick: () => ignore_dialog() });

	const confirm_suggestion = (item) => {
		if (item.kind === "payment") {
			run("link_existing", { doctype: item.doctype, name: item.name }, __("Koblet til {0}.", [esc(suggestion_title(item))]));
		} else {
			run("confirm_match", { doctype: item.doctype, name: item.name, fee: "0" }, __("Betaling bokført for {0}.", [esc(suggestion_title(item))]));
		}
	};
	const fee_dialog = (item) => {
		const diff = Math.max(0, num(item.outstanding) - Math.abs(num(line.amount)));
		ask({
			title: __("Bekreft med gebyr"),
			description: __("Beløpet på banklinjen er det som kom inn. Gebyret ligger mellom fakturabeløpet og det du fikk, og bokføres som bankkostnad."),
			fields: [{ fieldtype: "Data", fieldname: "fee", label: __("Gebyr (kr)"), reqd: 1, default: diff > 0 && diff < 500 ? String(diff.toFixed(2)).replace(".", ",") : "" }],
			primary_label: __("Bekreft"),
			onsubmit: (values) => {
				const fee = parse_amount(values.fee);
				if (!(fee >= 0) || Number.isNaN(fee)) {
					frappe.show_alert({ message: __("Skriv gebyret som et tall, for eksempel 25,00."), indicator: "red" });
					return false;
				}
				run("confirm_match", { doctype: item.doctype, name: item.name, fee: fee.toFixed(2) }, __("Betaling med gebyr bokført for {0}.", [esc(suggestion_title(item))]));
			},
		});
	};
	const owner_confirm = (direction, text) => {
		frappe.confirm(text, () => run("reconcile_owner_transfer", { direction }, __("Linjen er bokført.")));
	};
	const confirm_fee_line = () => {
		frappe.confirm(__("Bokfører linjen som bankgebyr, en kostnad uten MVA."), () => run("reconcile_fee", {}, __("Bankgebyr bokført.")));
	};
	const ignore_dialog = () => {
		ask({
			title: __("Ignorer linjen"),
			description: __("Linjen blir ikke bokført. Skriv hvorfor, så du finner den igjen under Avstemt. Du kan angre senere."),
			fields: [{ fieldtype: "Small Text", fieldname: "reason", label: __("Begrunnelse"), reqd: 1 }],
			primary_label: __("Ignorer"),
			onsubmit: (values) => {
				if (!(values.reason || "").trim()) return false;
				run("ignore_line", { reason: values.reason }, __("Linjen er ignorert."));
			},
		});
	};

	const menu_el = $(`<div class="dropdown enk-menu enk-recon-menu">
		<button type="button" class="btn btn-default btn-sm" data-toggle="dropdown" aria-haspopup="true" aria-expanded="false">
			<span>${esc(top ? __("Andre valg") : __("Velg hva linjen er"))}</span>${frappe.utils.icon("chevron-down", "xs")}
		</button>
		<div class="dropdown-menu dropdown-menu-right" role="menu"></div>
	</div>`);
	for (const item of menu) {
		const holder = menu_el.find(".dropdown-menu");
		if (item.divider) holder.append(`<div class="dropdown-divider" role="separator"></div>`);
		else if (item.heading) holder.append(`<h6 class="dropdown-header">${esc(item.heading)}</h6>`);
		else $(`<button type="button" class="dropdown-item" role="menuitem">${esc(item.label)}</button>`).on("click", item.onclick).appendTo(holder);
	}

	const actions = $(`<div class="enk-recon-actions"></div>`);
	if (top) {
		const [label, color] = CONFIDENCE()[top.confidence] || CONFIDENCE().low;
		const what = top.kind === "invoice" && top.partial
			? __("{0}. Delbetaling {1} av {2}", [suggestion_title(top), format_nok(num(top.amount)), format_nok(num(top.outstanding))])
			: suggestion_title(top);
		suggest.append($(`<div class="enk-recon-pick">
			<p class="enk-recon-title"><span class="enk-recon-label">${esc(__("Forslag"))}</span> ${document_link(top.doctype, top.name, what)} <span class="indicator-pill ${color} enk-status">${esc(label)}</span></p>
			<p class="enk-recon-why">${esc(top.reasons.join(". "))}.</p>
		</div>`));
		const confirm = $(`<button type="button" class="btn ${top.confidence === "low" ? "btn-default" : "btn-primary"} btn-sm">${esc(__("Bekreft"))}</button>`).on("click", () => confirm_suggestion(top));
		actions.append(confirm);
	} else {
		suggest.append(`<div class="enk-recon-pick"><p class="enk-recon-none">${esc(line.partial ? __("Linjen er delvis avstemt. Koble den til en betaling som dekker resten.") : __("Ingen forslag. Velg hva linjen er."))}</p></div>`);
	}
	actions.append(menu_el);
	suggest.append(actions);
	return row;
}

async function undo(ctx, name) {
	try {
		await call(API + "undo_reconciliation", { company: ctx.company, bank_transaction: name }, { freeze: false });
	} catch (error) {
		return;
	}
	frappe.show_alert({ message: __("Avstemmingen er angret."), indicator: "blue" });
	ctx.changed(true);
}

// Fanen Avstem: uavstemte linjer med forslag.
export function render_open(ctx, panel) {
	const list = $(`<ul class="enk-recon-list" aria-label="${esc(__("Banklinjer som venter på avstemming"))}"></ul>`);
	const more = $(`<div class="enk-recon-more" hidden><button type="button" class="btn btn-default btn-sm">${esc(__("Vis flere linjer"))}</button></div>`);
	const holder = $(`<div>${skeleton_rows(4)}</div>`);
	panel.append(`<p class="enk-tab-intro">${esc(__("Hver linje fra banken står her til den er bokført. Bekreft forslaget, eller velg hva linjen er i menyen."))}</p>`, holder, list, more);
	let loaded = 0;
	const load = async (first) => {
		try {
			const result = await call(API + "list_lines", { company: ctx.company, state: "open", start: loaded, limit: PAGE }, { type: "GET", freeze: false });
			if (!ctx.guard()) return;
			holder.empty();
			for (const line of result.rows) list.append(open_row(ctx, line));
			loaded += result.rows.length;
			more.prop("hidden", loaded >= result.total);
			if (first && !result.total) holder.append(open_empty(ctx));
		} catch (error) {
			if (ctx.guard()) holder.empty().append(error_state(() => { holder.html(skeleton_rows(4)); load(first); }));
		}
	};
	more.find("button").on("click", () => load(false));
	ctx.leave = (row) => {
		row.addClass("is-leaving");
		const finish = () => {
			row.remove();
			if (!list.children().length) {
				if (loaded && !more.prop("hidden")) load(false);
				else holder.empty().append(open_empty(ctx));
			}
		};
		if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) finish();
		else setTimeout(finish, 320);
	};
	load(true);
}

function open_empty(ctx) {
	if (ctx.status && ctx.status.total > 0) {
		return state_block({
			title: __("Alt er avstemt"),
			text: __("Alle banklinjene er bokført eller ignorert. Importer en ny bankutskrift når du har nye bevegelser."),
			action_label: __("Importer bankutskrift"),
			onaction: () => ctx.app.go(["bank", "import"]),
		});
	}
	return state_block({
		title: __("Start med å importere en bankutskrift"),
		text: __("Last ned kontoutskriften som CSV fra nettbanken og importer den her. Hver linje får et forslag til hva den hører til, for eksempel en faktura som er betalt."),
		action_label: __("Importer bankutskrift"),
		onaction: () => ctx.app.go(["bank", "import"]),
	});
}

// Fanen Avstemt: avstemte og ignorerte linjer, med angre.
export function render_done(ctx, panel) {
	const holder = $(`<div>${skeleton_rows(4)}</div>`);
	const list = $(`<ul class="enk-recon-list is-done"></ul>`);
	const more = $(`<div class="enk-recon-more" hidden><button type="button" class="btn btn-default btn-sm">${esc(__("Vis flere linjer"))}</button></div>`);
	panel.append(`<p class="enk-tab-intro">${esc(__("Linjene som er bokført eller ignorert. Du kan angre en avstemming. Betalinger som ble laget fra avstemmingen blir da kansellert."))}</p>`, holder, list, more);
	let loaded = 0;
	const load = async (first) => {
		try {
			const result = await call(API + "list_lines", { company: ctx.company, state: "done", start: loaded, limit: PAGE }, { type: "GET", freeze: false });
			if (!ctx.guard()) return;
			holder.empty();
			for (const line of result.rows) list.append(done_row(ctx, line));
			loaded += result.rows.length;
			more.prop("hidden", loaded >= result.total);
			if (first && !result.total) {
				holder.append(state_block({
					title: __("Ingen avstemte linjer ennå"),
					text: __("Når du bekrefter en linje under Avstem, havner den her."),
				}));
			}
		} catch (error) {
			if (ctx.guard()) holder.empty().append(error_state(() => { holder.html(skeleton_rows(4)); load(first); }));
		}
	};
	more.find("button").on("click", () => load(false));
	load(true);
}

function done_row(ctx, line) {
	const row = $(`<li class="enk-recon-row"><div class="enk-recon-inner">
		${line_html(line)}
		<div class="enk-recon-suggest"><div class="enk-recon-pick"></div><div class="enk-recon-actions"></div></div>
	</div></li>`);
	const pick = row.find(".enk-recon-pick");
	if (line.state === "ignored") {
		pick.append(`<p class="enk-recon-title"><span class="indicator-pill gray enk-status">${esc(__("Ignorert"))}</span></p><p class="enk-recon-why">${esc(line.reason)}</p>`);
	} else {
		const links = line.vouchers.map((voucher) => document_link(voucher.doctype, voucher.name, voucher_label(voucher.doctype))).join(", ");
		pick.append(`<p class="enk-recon-title"><span class="indicator-pill green enk-status">${esc(__("Avstemt"))}</span> ${links}</p>`);
	}
	if (line.undo) {
		const texts = {
			cancel: __("Betalingen som ble laget herfra blir kansellert, og fakturaen står som ubetalt igjen. Angre avstemmingen?"),
			unlink: __("Koblingen fjernes. Betalingen eller posteringen blir stående bokført. Angre avstemmingen?"),
		};
		$(`<button type="button" class="btn btn-default btn-sm">${esc(line.undo === "unignore" ? __("Ta med igjen") : __("Angre"))}</button>`)
			.on("click", () => {
				const go = async () => {
					row.addClass("is-busy").find("button").prop("disabled", true);
					try {
						await call(API + "undo_reconciliation", { company: ctx.company, bank_transaction: line.name }, { freeze: false });
					} catch (error) {
						row.removeClass("is-busy").find("button").prop("disabled", false);
						return;
					}
					row.addClass("is-leaving");
					setTimeout(() => row.remove(), 320);
					ctx.changed();
				};
				if (line.undo === "unignore") go();
				else frappe.confirm(texts[line.undo], go);
			})
			.appendTo(row.find(".enk-recon-actions"));
	}
	return row;
}
