// Utbetaling fra Stripe e.l. som skjema med referanseliste og kontrollsum.
import { call, file_field, form_page, note, reference_list } from "./common.js";
import { field, form_footer, form_section } from "../forms.js";
import { esc, format_nok } from "../format.js";

export function render_settlement(app) {
	const company = app.company();
	const page = form_page(app, {
		title: __("Utbetaling fra Stripe e.l."),
		subtitle: __("Før en utbetaling fra Stripe, Vipps eller en lignende tjeneste mot fakturaene den gjelder."),
		back: { label: __("Bank"), route: ["bank"] },
	});
	page.append(note({
		title: __("Når bruker du dette?"),
		text: __("Når betalingstjenesten har betalt ut penger for fakturaer du har bokført. Utbetalingen er summen av fakturaene, minus refusjoner og gebyr. Du får et oppgjør som kladd som du kontrollerer og bokfører. Utbetalingen må være i NOK."),
	}));

	const payout = form_section({ title: __("Utbetalingen") });
	const settlement_id = field({ type: "text", name: "external_settlement_id", label: __("Utbetalings-ID"), required: true, help: __("Står i oversikten fra Stripe, for eksempel «po_...».") });
	const posting_date = field({ type: "date", name: "posting_date", label: __("Bokføringsdato"), required: true, value: frappe.datetime.get_today(), help: __("Dagen pengene kom inn på bankkontoen.") });
	const report = file_field({ label: __("Rapport for utbetalingen"), required: true, accept: ".csv,.pdf,text/csv,application/pdf", help: __("CSV eller PDF fra Stripe. Den lagres som bilag og skal ikke endres.") });
	const net = field({ type: "amount", name: "net_amount", label: __("Beløp utbetalt til banken (NOK)"), required: true });
	const merchant = field({ type: "check", name: "merchant_of_record_confirmed", label: __("Foretaket selger selv til kundene, og Stripe er bare betalingstjeneste") });
	report.el.addClass("is-wide");
	merchant.el.addClass("is-wide");
	payout.body.append(settlement_id.el, posting_date.el, report.el, net.el, merchant.el);

	let credit_refs;
	const invoice_refs = reference_list({
		kinds: [{ key: "Sales Invoice", label: __("Bokført salgsfaktura"), filters: { company, docstatus: 1, is_return: 0 } }],
		amount_label: __("Beløp i oppgjøret (NOK)"),
		add_label: __("Legg til faktura"),
		empty: __("Ingen fakturaer lagt til ennå."),
		prefill: true,
		is_taken: (name) => credit_refs?.names().includes(name),
		onchange: () => update_check(),
	});
	credit_refs = reference_list({
		kinds: [{ key: "Sales Invoice", label: __("Bokført kreditnota"), filters: { company, docstatus: 1, is_return: 1 } }],
		amount_label: __("Refusjon i oppgjøret (NOK)"),
		add_label: __("Legg til kreditnota"),
		empty: __("Ingen kreditnotaer lagt til."),
		prefill: true,
		is_taken: (name) => invoice_refs.names().includes(name),
		onchange: () => update_check(),
	});
	const invoices_section = form_section({ title: __("Fakturaer i oppgjøret"), text: __("Legg til hver faktura utbetalingen gjelder, med beløpet som ligger i oppgjøret.") });
	invoices_section.body.append(invoice_refs.el.addClass("is-wide"));
	const credits_section = form_section({ title: __("Kreditnotaer i oppgjøret"), text: __("Bare hvis kunder har fått refundert penger gjennom betalingstjenesten.") });
	credits_section.body.append(credit_refs.el.addClass("is-wide"));

	const recon = form_section({ title: __("Avstemming") });
	const fee = field({ type: "amount", name: "fee", label: __("Gebyr trukket av betalingstjenesten (NOK)"), value: 0, help: __("Bare gebyr uten MVA. Får du faktura med MVA for tjenesten, føres den som eget kjøp.") });
	const check = $(`<dl class="enk-check-sum is-wide" aria-live="polite"></dl>`);
	recon.body.append(fee.el, check);
	fee.onchange(() => update_check());
	net.onchange(() => update_check());

	const totals = () => {
		const gross = invoice_refs.total();
		const refunds = credit_refs.total();
		const fee_value = fee.get();
		const fee_number = Number.isFinite(fee_value) && fee_value !== null ? fee_value : 0;
		const expected = gross - refunds - fee_number;
		const given = net.get();
		const difference = Number.isFinite(given) && given !== null ? Math.round((expected - given) * 100) / 100 : null;
		return { gross, refunds, fee: fee_number, expected, given, difference };
	};
	const update_check = () => {
		const sum = totals();
		const status = sum.difference === null
			? ""
			: sum.difference === 0
				? `<span class="indicator-pill green enk-status">${esc(__("Stemmer"))}</span>`
				: `<span class="indicator-pill red enk-status">${esc(__("Avvik {0}", [format_nok(sum.difference)]))}</span>`;
		check.html(`
			<div><dt>${esc(__("Fakturaer"))}</dt><dd>${esc(format_nok(sum.gross))}</dd></div>
			<div><dt>${esc(__("Minus refusjoner"))}</dt><dd>${esc(format_nok(sum.refunds))}</dd></div>
			<div><dt>${esc(__("Minus gebyr"))}</dt><dd>${esc(format_nok(sum.fee))}</dd></div>
			<div class="is-total"><dt>${esc(__("Skal utbetales"))}</dt><dd>${esc(format_nok(sum.expected))}</dd></div>
			<div><dt>${esc(__("Utbetalt til banken"))}</dt><dd>${esc(sum.given === null || Number.isNaN(sum.given) ? "–" : format_nok(sum.given))}</dd></div>
			${status ? `<div class="is-status"><dt>${esc(__("Kontrollsum"))}</dt><dd>${status}</dd></div>` : ""}`);
	};
	update_check();

	page.append(payout.el, invoices_section.el, credits_section.el, recon.el);
	const footer = form_footer({
		actions: [
			{ label: __("Avbryt"), onclick: () => app.go(["bank"]) },
			{ label: __("Lag kladd"), primary: true, onclick: () => submit() },
		],
	});
	app.body.append(footer.el);

	const submit = async () => {
		const invalid = [settlement_id, posting_date, net, report].filter((item) => !item.valid());
		const fee_value = fee.get();
		if (fee_value !== null && (Number.isNaN(fee_value) || fee_value < 0)) {
			fee.set_error(__("Gebyret må være null eller et positivt beløp."));
			invalid.push(fee);
		}
		if (invalid.length) return invalid[0].focus();
		const sum = totals();
		if (!invoice_refs.rows().length) {
			frappe.msgprint(__("Legg til minst én bokført salgsfaktura."));
			return;
		}
		if (!merchant.get()) {
			frappe.msgprint(__("Bekreft at foretaket er direkte selger før du lager oppgjøret."));
			return;
		}
		if (!(sum.given > 0) || sum.difference !== 0) {
			frappe.msgprint(__("Fakturaene minus refusjoner og gebyr må bli det samme som beløpet som ble utbetalt."));
			return;
		}
		footer.set_busy(true);
		try {
			const doc = await call("enk_norge.settlement.create_settlement", {
				data: {
					company,
					external_settlement_id: settlement_id.get(),
					posting_date: posting_date.get(),
					source_file: report.get().name,
					merchant_of_record_confirmed: 1,
					fee: sum.fee.toFixed(2),
					net_amount: sum.given.toFixed(2),
					currency: "NOK",
					merchant_of_record: "Direct seller",
					invoices: invoice_refs.rows(),
					credit_notes: credit_refs.rows(),
				},
			}, { message: __("Lager kladd") });
			frappe.show_alert({ message: __("Oppgjøret er laget som kladd. Kontroller det og bokfør."), indicator: "blue" });
			app.open_document(doc.doctype, doc.name);
		} catch (error) {
			footer.set_busy(false);
		}
	};
}
