// Kunde og leverandør som rolige paneler. Brukes fra Kontakter og fra fakturaskjemaet (+ Ny kunde).
import { check_fields, field, form_section } from "../forms.js";
import { open_panel } from "./panel.js";

const COUNTRY_HELP = __("Landet leverandøren fakturerer fra. Avgjør om kjøpet føres som tjeneste fra utlandet.");

// on_saved får svaret fra serveren ({ customer, customer_name, customer_address }).
// edit: { name, ...verdier } for en eksisterende kunde. preset: { customer_name } fra «+ Ny» i lista.
export function open_customer_panel(on_saved, edit = null, preset = null) {
	return open_panel({
		title: edit ? __("Rediger kunde") : __("Ny kunde"),
		submit_label: edit ? __("Lagre endringer") : __("Opprett kunde"),
		build(body) {
			const start = { country: "Norway", customer_type: "Company", ...(preset || {}), ...(edit || {}) };
			const kind = field({
				type: "select", name: "customer_type", label: __("Type"), value: start.customer_type,
				options: [{ label: __("Bedrift"), value: "Company" }, { label: __("Privatperson"), value: "Individual" }],
			});
			const name = field({ name: "customer_name", label: __("Navn"), required: true, value: start.customer_name || "" });
			const org = field({ name: "organization_number", label: __("Organisasjonsnummer"), value: start.organization_number || "", help: __("Ni siffer. Valgfritt.") });
			const email = field({ name: "email", label: __("E-post for faktura"), value: start.email || "", help: __("Brukes når du sender fakturaen på e-post.") });
			const address = field({ name: "address_line", label: __("Adresse"), required: true, value: start.address_line || "" });
			const postal = field({ name: "postal_code", label: __("Postnummer"), value: start.postal_code || "" });
			const city = field({ name: "city", label: __("Poststed"), required: true, value: start.city || "" });
			const country = field({ type: "link", name: "country", label: __("Land"), doctype: "Country", required: true, value: start.country });
			kind.onchange(() => org.show(kind.get() === "Company"));
			org.show(start.customer_type === "Company");
			const top = form_section();
			top.body.append(kind.el, name.el, org.el, email.el);
			const bill = form_section({ title: __("Fakturaadresse") });
			bill.body.append(address.el, postal.el, city.el, country.el);
			body.append(top.el, bill.el);
			if (edit) body.append(`<p class="enk-help">${__("Endringene gjelder nye fakturaer. Bokførte fakturaer beholder opplysningene de ble sendt med.")}</p>`);
			const fields = [name, org, email, address, postal, city, country];
			return {
				check: () => check_fields(fields),
				async submit(ctx) {
					const data = Object.fromEntries([kind, ...fields].map((item) => [item.input.attr("name"), item.get()]));
					const response = await frappe.call({
						method: edit ? "enk_norge.parties.update_customer" : "enk_norge.parties.create_customer",
						args: edit ? { customer: edit.name, data } : { data },
					});
					ctx.close();
					frappe.show_alert({ message: edit ? __("Kunden er oppdatert.") : __("{0} er opprettet.", [frappe.utils.escape_html(data.customer_name)]), indicator: "green" });
					on_saved?.(edit ? { customer: edit.name, ...response.message } : response.message);
				},
			};
		},
	});
}

export function open_supplier_panel(on_saved, edit = null, preset = null) {
	return open_panel({
		title: edit ? __("Rediger leverandør") : __("Ny leverandør"),
		submit_label: edit ? __("Lagre endringer") : __("Opprett leverandør"),
		build(body) {
			const start = { country: "Norway", ...(preset || {}), ...(edit || {}) };
			const name = field({ name: "supplier_name", label: __("Navn"), required: true, value: start.supplier_name || "", help: __("For eksempel OpenAI, Apple eller Telenor.") });
			const country = field({ type: "link", name: "country", label: __("Land"), doctype: "Country", required: true, value: start.country, help: COUNTRY_HELP });
			const org = field({ name: "organization_number", label: __("Organisasjonsnummer"), value: start.organization_number || "", help: __("Valgfritt.") });
			const sync = () => org.show(country.get() === "Norway");
			country.onchange(sync);
			sync();
			const top = form_section();
			top.body.append(name.el, country.el, org.el);
			body.append(top.el);
			return {
				check: () => check_fields([name, country, org]),
				async submit(ctx) {
					const data = { supplier_name: name.get(), country: country.get(), organization_number: org.visible() ? org.get() : "" };
					const response = await frappe.call({
						method: edit ? "enk_norge.parties.update_supplier" : "enk_norge.parties.create_supplier",
						args: edit ? { supplier: edit.name, data } : { data: { ...data, supplier_type: "Company" } },
					});
					ctx.close();
					frappe.show_alert({ message: edit ? __("Leverandøren er oppdatert.") : __("{0} er opprettet.", [frappe.utils.escape_html(data.supplier_name)]), indicator: "green" });
					on_saved?.(edit ? { supplier: edit.name, ...response.message } : response.message);
				},
			};
		},
	});
}
