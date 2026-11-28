// Dagens timedialoger («Før timer» og «Fakturer timer»). Flyttet uendret.
import { format_hours, format_nok } from "../format.js";

export const hours = {
	open_log_hours_dialog(company) {
		const dialog = new frappe.ui.Dialog({
			title: __("Før timer"),
			fields: [
				...this.customer_fields(() => dialog).filter((field) => !["customer_address", "address_display"].includes(field.fieldname)),
				{ fieldname: "date", label: __("Dato"), fieldtype: "Date", default: frappe.datetime.get_today(), reqd: 1 },
				{ fieldtype: "Section Break" },
				{ fieldname: "hours", label: __("Timer"), fieldtype: "Float", precision: 2, reqd: 1, description: __("For eksempel 1,5 for halvannen time.") },
				{ fieldtype: "Column Break" },
				{ fieldname: "rate", label: __("Timepris"), fieldtype: "Currency", options: "NOK", reqd: 1, description: __("Uten MVA.") },
				{ fieldtype: "Section Break" },
				{ fieldname: "description", label: __("Hva jobbet du med?"), fieldtype: "Small Text", reqd: 1 },
			],
			primary_action_label: __("Lagre timer"),
			primary_action: (values) => frappe.call({
				method: "enk_norge.hours.log_hours",
				args: { data: { ...values, company } },
				btn: dialog.get_primary_btn(),
				callback: (response) => {
					const summary = response.message;
					frappe.show_alert({
						message: __("Lagret. {0} timer venter på fakturering hos {1}.", [format_hours(summary.hours), frappe.utils.escape_html(summary.customer_name)]),
						indicator: "green",
					});
					dialog.set_value("hours", "");
					dialog.set_value("description", "");
				},
			}),
			secondary_action_label: __("Lukk"),
			secondary_action: () => dialog.hide(),
		});
		dialog.show();
	},

	async open_invoice_hours_dialog(company) {
		const response = await frappe.call({ method: "enk_norge.hours.open_hours", args: { company } });
		const groups = response.message || [];
		if (!groups.length) {
			frappe.msgprint({
				title: __("Ingen timer å fakturere"),
				message: __("Før timer først. Timene samles per kunde til du fakturerer dem."),
			});
			return;
		}
		const escape = frappe.utils.escape_html;
		const options = groups.map((group) => ({ label: `${group.customer_name}: ${format_hours(group.hours)} t, ${format_nok(group.amount)}`, value: group.timesheet }));
		const render_logs = (dialog) => {
			const group = groups.find((item) => item.timesheet === dialog.get_value("timesheet"));
			if (!group) return;
			dialog.get_field("logs").$wrapper.html(`<table class="enk-lines"><thead><tr><th>${__("Dato")}</th><th>${__("Arbeid")}</th><th class="text-right">${__("Timer")}</th><th class="text-right">${__("Beløp")}</th><th></th></tr></thead><tbody>
				${group.logs.map((log) => `<tr><td>${frappe.datetime.str_to_user(log.date)}</td><td>${escape(log.description || "")}</td><td class="text-right">${format_hours(log.hours)}</td><td class="text-right">${escape(format_nok(log.amount))}</td>
					<td class="text-right">${group.docstatus === 0 ? `<button type="button" class="btn btn-xs btn-default" data-remove-row="${escape(log.row)}" aria-label="${__("Fjern")}">${__("Fjern")}</button>` : ""}</td></tr>`).join("")}
			</tbody></table>`);
			dialog.get_field("logs").$wrapper.find("[data-remove-row]").on("click", (event) => {
				frappe.call({
					method: "enk_norge.hours.remove_hours",
					args: { timesheet: group.timesheet, row: $(event.currentTarget).attr("data-remove-row") },
					callback: () => {
						dialog.hide();
						this.open_invoice_hours_dialog(company);
					},
				});
			});
		};
		const dialog = new frappe.ui.Dialog({
			title: __("Fakturer timer"),
			fields: [
				{ fieldname: "timesheet", label: __("Kunde"), fieldtype: "Select", options, default: options[0].value, reqd: 1, change: () => render_logs(dialog) },
				{ fieldname: "logs", fieldtype: "HTML" },
				{ fieldname: "delivery_description", label: __("Tekst på fakturaen"), fieldtype: "Small Text", reqd: 1, default: __("Konsulenttimer") },
				{ fieldtype: "Section Break" },
				{ fieldname: "posting_date", label: __("Fakturadato"), fieldtype: "Date", default: frappe.datetime.get_today(), reqd: 1 },
				{ fieldtype: "Column Break" },
				{ fieldname: "due_date", label: __("Forfallsdato"), fieldtype: "Date", default: frappe.datetime.add_days(frappe.datetime.get_today(), 14), reqd: 1 },
				{ fieldtype: "Section Break", label: __("Utenlandsk kunde eller unntak"), collapsible: 1 },
				...this.sale_tax_fields(),
			],
			primary_action_label: __("Lag fakturakladd"),
			primary_action: (values) => {
				if (!this.validate_tax_reason(values)) return;
				this.open_created_draft(dialog, "enk_norge.hours.invoice_hours", { data: { ...values, company } });
			},
		});
		dialog.show();
		render_logs(dialog);
	},
};
