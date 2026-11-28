// Dialoger som ikke er flyttet til egne sider ennå: saldogruppe, merk betalt og felles hjelpere.
// Faktura, kjøp, kunde, leverandør og timer ligger i enk/editors/ og views/hours.js.
import { format_nb_date, format_nok, parse_nb_date } from "../format.js";

export const dialogs = {
	open_add_to_tax_pool_dialog(doc, done) {
		const dialog = new frappe.ui.Dialog({
			title: __("Legg i saldogruppe"),
			fields: [
				{ fieldtype: "HTML", options: `<p class="text-muted small">${__("Utstyret er aktivert og skal avskrives over flere år. Velg gruppen det hører til. {0} legges i gruppen.", [frappe.utils.escape_html(format_nok(doc.tax_pool_remaining))])}</p>` },
				{
					fieldname: "saldo_group",
					label: __("Saldogruppe"),
					fieldtype: "Select",
					options: [
						{ label: __("a: kontormaskiner, PC, Mac og telefon (30 % i året)"), value: "a" },
						{ label: __("d: maskiner, inventar og verktøy (20 % i året)"), value: "d" },
					],
					default: "a",
					reqd: 1,
				},
			],
			primary_action_label: __("Legg i gruppen"),
			primary_action: (values) => frappe.call({
				method: "enk_norge.documents.add_to_tax_pool",
				args: { name: doc.name, saldo_group: values.saldo_group },
				btn: dialog.get_primary_btn(),
				callback: (response) => {
					dialog.hide();
					frappe.msgprint({
						title: __("Lagt i saldogruppe {0}", [response.message.saldo_group]),
						message: __("Skattemessig avskrivning i år blir {0}. Saldoen som avskrives videre neste år er {1}.", [
							frappe.utils.escape_html(format_nok(response.message.depreciation_deduction)),
							frappe.utils.escape_html(format_nok(response.message.closing_balance)),
						]),
						indicator: "green",
					});
					done();
				},
			}),
		});
		dialog.show();
	},

	open_mark_paid_dialog(doc, done) {
		const sale = doc.doctype === "Sales Invoice";
		const outstanding = Number(doc.outstanding_amount);
		const dialog = new frappe.ui.Dialog({
			title: sale ? __("Faktura {0} er betalt", [doc.name]) : __("Kjøpet er betalt"),
			fields: this.with_defaults(null, [
				...(sale ? [] : [{
					fieldname: "method",
					label: __("Hvordan ble det betalt?"),
					fieldtype: "Select",
					options: [{ label: __("Fra foretakskontoen"), value: "Bank" }, { label: __("Med egne penger"), value: "Private" }],
					default: "Bank",
					reqd: 1,
				}]),
				{ fieldname: "posting_date", label: sale ? __("Dato pengene kom inn") : __("Dato det ble betalt"), fieldtype: "Date", default: frappe.datetime.get_today(), reqd: 1 },
				{
					fieldname: "amount",
					label: __("Beløp"),
					fieldtype: "Currency",
					options: "NOK",
					default: outstanding,
					reqd: 1,
					depends_on: "eval:doc.method!='Private'",
					description: sale ? __("Endre beløpet hvis kunden bare har betalt en del.") : "",
				},
				{ fieldtype: "Section Break", label: __("Gebyr og referanse"), collapsible: 1, depends_on: "eval:doc.method!='Private'" },
				{ fieldname: "fee", label: __("Bankgebyr (NOK)"), fieldtype: "Currency", options: "NOK", default: 0, description: __("Bare gebyr uten MVA som er trukket fra beløpet.") },
				{ fieldname: "reference", label: __("Referanse fra kontoutskriften"), fieldtype: "Data", description: __("Valgfritt. Fylles ut automatisk hvis du lar det stå tomt.") },
			]),
			primary_action_label: __("Merk som betalt"),
			primary_action: (values) => {
				if (!this.valid_dates(dialog)) return;
				const method = sale ? "Bank" : values.method;
				const amount = Number(values.amount || outstanding);
				if (method === "Bank" && (!(amount > 0) || amount > outstanding + 0.004)) {
					frappe.msgprint(__("Beløpet må være mer enn null og ikke mer enn det som gjenstår, {0}.", [frappe.utils.escape_html(format_nok(outstanding))]));
					return;
				}
				frappe.call({
					method: "enk_norge.documents.mark_paid",
					args: { doctype: doc.doctype, name: doc.name, posting_date: values.posting_date, amount: method === "Bank" ? amount.toFixed(2) : null, method, fee: Number(values.fee || 0).toFixed(2), reference: values.reference || null },
					btn: dialog.get_primary_btn(),
					freeze: true,
					freeze_message: __("Registrerer betalingen"),
					callback: (response) => {
						dialog.hide();
						const paid = response.message.status === "paid";
						frappe.show_alert({ message: paid ? __("Betalingen er registrert.") : __("Delbetalingen er registrert. {0} gjenstår.", [frappe.utils.escape_html(format_nok(response.message.outstanding_amount))]), indicator: "green" });
						done();
					},
				});
			},
		});
		dialog.show();
		this.use_native_dates(dialog);
	},

	with_defaults(edit, fields) {
		// Frappes datovelger kan låse hele siden i en løkke mellom velgeren og feltet. Disse
		// skjemaene bruker derfor et vanlig tekstfelt for dato, og en kladds verdier gis som
		// startverdier i stedet for å settes etter at skjemaet er åpnet.
		return fields.map((field) => {
			const value = edit?.[field.fieldname];
			const next = field.fieldname && value !== null && value !== undefined ? { ...field, default: value } : { ...field };
			if (next.fieldtype === "Date") {
				next.fieldtype = "Data";
				next.enk_native_date = 1;
			}
			return next;
		});
	},

	use_native_dates(dialog) {
		// Brukeren skriver dd.mm.åååå. Skjemaet lagrer datoen som åååå-mm-dd, slik serveren forventer.
		for (const field of dialog.fields_list) {
			if (!field.df.enk_native_date || !field.$input) continue;
			field.parse = (value) => parse_nb_date(value) ?? value;
			field.format_for_input = (value) => format_nb_date(value);
			field.$input.attr({ placeholder: "dd.mm.åååå", inputmode: "decimal", autocomplete: "off" });
			field.set_formatted_input(field.get_value());
		}
	},

	valid_dates(dialog) {
		const invalid = dialog.fields_list.find((field) => field.df.enk_native_date && field.get_value() && !/^\d{4}-\d{2}-\d{2}$/.test(field.get_value()));
		if (invalid) {
			frappe.msgprint(__("Skriv {0} som dd.mm.åååå, for eksempel 02.10.2026.", [invalid.df.label]));
			return false;
		}
		return true;
	},

	async private_file_name(file_url, label) {
		const file = await frappe.db.get_value("File", { file_url }, ["name", "is_private"]);
		if (!file.message?.name || !file.message.is_private) {
			frappe.msgprint(__("Last opp {0} på nytt som privat fil.", [label]));
			return "";
		}
		return file.message.name;
	},

	open_created_draft(dialog, method, args) {
		frappe.call({
			method,
			args,
			btn: dialog?.get_primary_btn(),
			freeze: true,
			freeze_message: __("Oppretter utkast"),
			callback: (response) => {
				dialog?.hide();
				if (["Sales Invoice", "Purchase Invoice", "Payment Entry", "Journal Entry"].includes(response.message?.doctype) && response.message?.name) {
					this.open_document(response.message.doctype, response.message.name);
				} else if (response.message?.doctype && response.message?.name) {
					frappe.set_route("Form", response.message.doctype, response.message.name);
				} else {
					frappe.show_alert({ message: __("Ferdig."), indicator: "green" });
					this.route();
				}
			},
		});
	},
};
