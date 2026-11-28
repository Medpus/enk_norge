// Dagens dialog for foretaksopplysninger og MVA-registrering. Flyttet uendret.

export const company = {
	async open_company_profile_dialog(company) {
		const response = await frappe.call({ method: "enk_norge.setup.company_profile", args: { company } });
		const profile = response.message;
		const escape = frappe.utils.escape_html;
		const locked = profile.vat_registered && profile.has_postings;
		const facts = [
			[__("Organisasjonsnummer"), profile.organization_number],
			[__("Adresse"), `${profile.address_line}, ${profile.postal_code} ${profile.city}`],
			[__("Telefon"), profile.phone],
			[__("Bank"), `${profile.bank_name}, ${profile.bank_account}`],
			[__("Regnskapet starter"), frappe.datetime.str_to_user(profile.start_date)],
		];
		const dialog = new frappe.ui.Dialog({
			title: __("Foretak og MVA"),
			fields: [
				{ fieldtype: "HTML", options: `<dl class="enk-facts">${facts.filter(([label]) => ![__("Adresse"), __("Telefon")].includes(label)).map(([label, value]) => `<div><dt>${label}</dt><dd>${escape(value || "")}</dd></div>`).join("")}</dl>` },
				{ fieldtype: "Section Break", label: __("Kontaktinformasjon på fakturaen") },
				{ fieldname: "address_line", label: __("Adresse"), fieldtype: "Data", default: profile.address_line, reqd: 1 },
				{ fieldname: "postal_code", label: __("Postnummer"), fieldtype: "Data", default: profile.postal_code, reqd: 1 },
				{ fieldname: "city", label: __("Poststed"), fieldtype: "Data", default: profile.city, reqd: 1 },
				{ fieldname: "phone", label: __("Telefon"), fieldtype: "Data", default: profile.phone, reqd: 1 },
				{ fieldname: "email", label: __("E-post"), fieldtype: "Data", options: "Email", default: profile.email, reqd: 1 },
				{ fieldtype: "Section Break", label: __("MVA-registrering") },
				{
					fieldtype: "HTML",
					options: `<p class="text-muted small">${locked
						? __("Foretaket er registrert fra {0}, og det er bokført bilag. Registreringen kan ikke endres her.", [frappe.datetime.str_to_user(profile.vat_registration_date)])
						: __("Når Skatteetaten har registrert foretaket i Merverdiavgiftsregisteret, oppgir du datoen registreringen gjelder fra. Fakturaer fra og med den datoen får MVA.")}</p>`,
				},
				{ fieldname: "vat_registered", label: __("Foretaket er MVA-registrert"), fieldtype: "Check", default: profile.vat_registered ? 1 : 0, read_only: locked ? 1 : 0 },
				{ fieldname: "vat_registration_date", label: __("Registrert fra"), fieldtype: "Date", default: profile.vat_registration_date, depends_on: "eval:doc.vat_registered", read_only: locked ? 1 : 0 },
			],
			primary_action_label: __("Lagre"),
			primary_action: async (values) => {
				await frappe.call({
					method: "enk_norge.setup.update_company_contact",
					args: { company, data: { address_line: values.address_line, postal_code: values.postal_code, city: values.city, phone: values.phone, email: values.email } },
					btn: dialog.get_primary_btn(),
				});
				if (locked) {
					dialog.hide();
					frappe.show_alert({ message: __("Opplysningene er lagret."), indicator: "green" });
					this.render_dashboard();
					return;
				}
				if (values.vat_registered && !values.vat_registration_date) {
					frappe.msgprint(__("Oppgi datoen registreringen gjelder fra."));
					return;
				}
				frappe.call({
					method: "enk_norge.setup.update_vat_registration",
					args: { company, vat_registered: values.vat_registered ? 1 : 0, vat_registration_date: values.vat_registration_date || null },
					btn: dialog.get_primary_btn(),
					callback: () => {
						dialog.hide();
						frappe.show_alert({ message: __("MVA-status er lagret."), indicator: "green" });
						this.render_dashboard();
					},
				});
			},
		});
		dialog.show();
	},
};
