// Fanen Posteringer: betalinger og posteringer som har gått på foretakets bankkonto, med retning.
import { call, data_table } from "./common.js";
import { signed_amount } from "./bank_reconcile.js";
import { error_state, skeleton_rows, state_block } from "../components.js";
import { document_href, esc, num, user_date } from "../format.js";

const PAGE = 50;

// ERPNexts egne merknader er engelsk tekst («Amount NOK 13200.0 received from ...») og vises ikke.
const ENGLISH_REMARK = /^Amount [A-Z]{3} [\d.,]+ (received from|paid to)/;

// Tittel og dempet referanse. Referansen står bare med når den ikke alt er en del av tittelen.
function title_parts(row) {
	const text = ENGLISH_REMARK.test(row.text || "") ? "" : (row.text || "").trim();
	if (row.party) {
		const head = row.direction === "in" ? __("Innbetaling fra {0}", [row.party]) : __("Utbetaling til {0}", [row.party]);
		return { head, note: text };
	}
	const reference = (row.reference || "").trim();
	if (text && reference && text.endsWith(reference)) return { head: text.slice(0, -reference.length).trim() || text, note: reference };
	if (text) return { head: text, note: "" };
	return { head: row.doctype === "Payment Entry" ? __("Betaling") : __("Postering"), note: reference };
}

export function render_postings(ctx, panel) {
	const holder = $(`<div>${skeleton_rows(4)}</div>`);
	const body = $(`<div class="enk-postings"></div>`);
	const more = $(`<div class="enk-recon-more" hidden><button type="button" class="btn btn-default btn-sm">${esc(__("Vis flere"))}</button></div>`);
	panel.append(`<p class="enk-tab-intro">${esc(__("Betalinger og posteringer som har gått inn eller ut av bankkontoen i regnskapet. Trykk på en rad for å åpne bilaget."))}</p>`, holder, body, more);
	const rows = [];
	let loaded = 0;
	const draw = () => {
		body.empty().append(data_table({
			caption: __("Betalinger og posteringer på bankkontoen"),
			columns: [
				{ label: __("Hva"), primary: true },
				{ label: __("Dato") },
				{ label: __("Beløp"), align: "end" },
				{ label: __("Mot banken") },
			],
			rows: rows.map((row) => {
				const parts = title_parts(row);
				return [
				{ html: `<a href="${esc(document_href(row.doctype, row.name))}" data-enk-document="${esc(JSON.stringify([row.doctype, row.name]))}" title="${esc(row.name)}">${esc(parts.head)}</a>${parts.note ? `<small class="enk-muted">${esc(parts.note)}</small>` : ""}` },
				user_date(row.date),
				{ html: `<span class="${num(row.amount) < 0 ? "enk-negative" : ""}">${esc(signed_amount(row.amount))}<span class="enk-sr"> ${esc(row.direction === "out" ? __("ut") : __("inn"))}</span></span>` },
				{ html: row.reconciled ? `<span class="indicator-pill green enk-status">${esc(__("Avstemt"))}</span>` : `<span class="indicator-pill orange enk-status">${esc(__("Ikke avstemt"))}</span>` },
			];
			}),
		}));
	};
	const load = async () => {
		try {
			const result = await call("enk_norge.bank_reconcile.list_bank_postings", { company: ctx.company, start: loaded, limit: PAGE }, { type: "GET", freeze: false });
			if (!ctx.guard()) return;
			holder.empty();
			rows.push(...result.rows);
			loaded += result.rows.length;
			more.prop("hidden", loaded >= result.total);
			if (!rows.length) {
				holder.append(state_block({
					title: __("Ingen betalinger eller posteringer på bankkontoen ennå"),
					text: __("Betalinger du bokfører på fakturaer og kjøp, og innskudd og uttak, vises her."),
				}));
				return;
			}
			draw();
		} catch (error) {
			if (ctx.guard()) holder.empty().append(error_state(() => { holder.html(skeleton_rows(4)); load(); }));
		}
	};
	more.find("button").on("click", load);
	load();
}
