// Dagens bankdialoger: bankimport, eierinnskudd/uttak og oppgjør fra Stripe e.l. Flyttet uendret.
import { format_nok } from "../format.js";

export const bank = {
	open_bank_import_dialog(company) {
		const dialog = new frappe.ui.Dialog({
			title: __("Importer bankutskrift"),
			fields: [
				{ fieldname: "file_url", label: __("Privat CSV-fil fra banken"), fieldtype: "Attach", reqd: 1 },
				{ fieldtype: "HTML", options: `<p class="text-muted small">${__("Filen må være UTF-8 CSV med transaction_id, date, amount, currency og description. Importen oppretter eller gjenbruker bankhendelser, men bokfører ikke automatisk.")}</p>` },
			],
			primary_action_label: __("Importer"),
			primary_action: (values) => this.open_created_draft(dialog, "enk_norge.banking.import_bank_csv", { company, file_url: values.file_url }),
		});
		dialog.show();
	},

	open_owner_transfer_dialog(company) {
		const dialog = new frappe.ui.Dialog({
			title: __("Eierinnskudd eller uttak"),
			fields: [
				{ fieldname: "direction", label: __("Type"), fieldtype: "Select", options: [{ label: __("Eierinnskudd"), value: "Deposit" }, { label: __("Eieruttak"), value: "Withdrawal" }, { label: __("Tilbakebetaling"), value: "Refund" }], default: "Deposit", reqd: 1 },
				{ fieldname: "amount", label: __("Beløp"), fieldtype: "Currency", reqd: 1 },
				{ fieldname: "posting_date", label: __("Dato"), fieldtype: "Date", default: frappe.datetime.get_today(), reqd: 1 },
				{ fieldname: "description", label: __("Forklaring"), fieldtype: "Small Text", reqd: 1 },
				{ fieldname: "reference", label: __("Referanse fra banken"), fieldtype: "Data", reqd: 1 },
			],
			primary_action_label: __("Opprett utkast"),
			primary_action: (values) => this.open_created_draft(dialog, "enk_norge.banking.owner_transfer", { company, ...values }),
		});
		dialog.show();
	},

	open_settlement_dialog(company) {
		const invoices = [];
		const credit_notes = [];
		const dialog = new frappe.ui.Dialog({
			title: __("Utbetaling fra Stripe e.l."),
			fields: [
				{ fieldtype: "HTML", fieldname: "settlement_intro", options: `<p class="text-muted small">${__("Bruk dette når Stripe, Vipps eller en lignende tjeneste har betalt ut penger for fakturaer du har bokført. Utbetalingen må være i NOK.")}</p>` },
				{ fieldname: "external_settlement_id", label: __("Utbetalings-ID"), fieldtype: "Data", reqd: 1, description: __("Står i oversikten fra Stripe, for eksempel «po_...».") },
				{ fieldname: "posting_date", label: __("Bokføringsdato"), fieldtype: "Date", default: frappe.datetime.get_today(), reqd: 1 },
				{
					fieldname: "source_file",
					label: __("Rapport for utbetalingen"),
					fieldtype: "Attach",
					options: { make_attachments_public: false },
					reqd: 1,
					description: __("CSV eller PDF fra Stripe. Den lagres som bilag og skal ikke endres."),
				},
				{ fieldname: "merchant_of_record_confirmed", label: __("Foretaket selger selv til kundene, og Stripe er bare betalingstjeneste"), fieldtype: "Check", reqd: 1 },
				{ fieldtype: "Section Break", label: __("Fakturaer i oppgjøret") },
				{ fieldname: "invoice", label: __("Bokført salgsfaktura"), fieldtype: "Link", options: "Sales Invoice", only_select: 1 },
				{ fieldname: "invoice_amount", label: __("Beløp i oppgjøret (NOK)"), fieldtype: "Currency", options: "NOK" },
				{ fieldname: "add_invoice", label: __("Legg til faktura"), fieldtype: "Button", click: () => this.add_settlement_reference(dialog, invoices, "invoice", "invoice_amount", false) },
				{ fieldname: "invoice_list", fieldtype: "HTML" },
				{ fieldtype: "Section Break", label: __("Kreditnotaer i oppgjøret") },
				{ fieldname: "credit_note", label: __("Bokført kreditnota"), fieldtype: "Link", options: "Sales Invoice", only_select: 1 },
				{ fieldname: "credit_note_amount", label: __("Refusjon i oppgjøret (NOK)"), fieldtype: "Currency", options: "NOK" },
				{ fieldname: "add_credit_note", label: __("Legg til kreditnota"), fieldtype: "Button", click: () => this.add_settlement_reference(dialog, credit_notes, "credit_note", "credit_note_amount", true) },
				{ fieldname: "credit_note_list", fieldtype: "HTML" },
				{ fieldtype: "Section Break", label: __("Avstemming") },
				{
					fieldname: "fee",
					label: __("Gebyr trukket av Stripe (NOK)"),
					fieldtype: "Currency",
					options: "NOK",
					default: 0,
					description: __("Bare gebyr uten MVA. Får du faktura med MVA for tjenesten, føres den som eget kjøp."),
				},
				{ fieldname: "net_amount", label: __("Beløp utbetalt til banken (NOK)"), fieldtype: "Currency", options: "NOK", reqd: 1 },
			],
			primary_action_label: __("Lag kladd"),
			primary_action: async (values) => {
				const gross = this.settlement_total(invoices);
				const refunds = this.settlement_total(credit_notes);
				const fee = Number(values.fee || 0);
				const net = Number(values.net_amount);
				if (!invoices.length) {
					frappe.msgprint(__("Legg til minst én bokført salgsfaktura."));
					return;
				}
				if (!values.merchant_of_record_confirmed) {
					frappe.msgprint(__("Bekreft at foretaket er direkte selger før du lager oppgjøret."));
					return;
				}
				if (!Number.isFinite(fee) || fee < 0 || !Number.isFinite(net) || net <= 0 || Math.abs(gross - refunds - fee - net) > 0.004) {
					frappe.msgprint(__("Fakturaene minus refusjoner og gebyr må bli det samme som beløpet som ble utbetalt."));
					return;
				}
				const file = await frappe.db.get_value("File", { file_url: values.source_file }, "name");
				if (!file.message?.name) {
					frappe.msgprint(__("Rapporten for utbetalingen ble ikke funnet. Last den opp på nytt."));
					return;
				}
				frappe.call({
					method: "enk_norge.settlement.create_settlement",
					args: { data: { company, ...values, source_file: file.message.name, currency: "NOK", merchant_of_record: "Direct seller", invoices, credit_notes } },
					btn: dialog?.get_primary_btn(),
					freeze: true,
					freeze_message: __("Lager kladd"),
					callback: (response) => {
						dialog.hide();
						frappe.show_alert({ message: __("Oppgjøret er laget som kladd. Kontroller det og bokfør."), indicator: "blue" });
						this.open_document(response.message.doctype, response.message.name);
					},
				});
			},
		});
		dialog.show();
		dialog.enk_invoices = invoices;
		dialog.enk_credit_notes = credit_notes;
		dialog.$wrapper.addClass("enk-settlement-dialog");
		this.render_settlement_references(dialog, invoices, credit_notes);
	},

	add_settlement_reference(dialog, rows, name_field, amount_field, credit_note) {
		const name = (dialog.get_value(name_field) || "").trim();
		const amount = Number(dialog.get_value(amount_field));
		const other_rows = credit_note ? dialog.enk_invoices : dialog.enk_credit_notes;
		const duplicate = rows.some((row) => row.name === name) || other_rows.some((row) => row.name === name);
		if (!name || !Number.isFinite(amount) || amount <= 0) {
			frappe.msgprint(__("Velg dokumentet og oppgi et positivt NOK-beløp."));
			return;
		}
		if (duplicate) {
			frappe.msgprint(__("Dokumentet er allerede lagt til i oppgjøret og kan ikke være både faktura og kreditnota."));
			return;
		}
		rows.push({ name, amount: amount.toFixed(2) });
		dialog.set_value(name_field, "");
		dialog.set_value(amount_field, "");
		this.render_settlement_references(dialog, dialog.enk_invoices, dialog.enk_credit_notes);
	},

	render_settlement_references(dialog, invoices, credit_notes) {
		const render = (rows, empty) => rows.length
			? `<ul class="enk-settlement-reference-list">${rows.map((row) => `<li><span>${frappe.utils.escape_html(row.name)}</span><strong>${frappe.utils.escape_html(format_nok(row.amount))}</strong></li>`).join("")}</ul>`
			: `<p class="text-muted small mb-0">${empty}</p>`;
		dialog.get_field("invoice_list").$wrapper.html(render(invoices, __("Ingen fakturaer lagt til ennå.")));
		dialog.get_field("credit_note_list").$wrapper.html(render(credit_notes, __("Ingen kreditnotaer lagt til.")));
	},

	settlement_total(rows) {
		return rows.reduce((total, row) => total + Number(row.amount), 0);
	},
};
