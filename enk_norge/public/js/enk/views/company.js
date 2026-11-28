// Foretak: opplysningene som ligger fast, kontaktinformasjon på fakturaen og MVA-registrering.
import { call, form_page } from "../admin/common.js";
import { error_state, facts, skeleton_rows } from "../components.js";
import { field, form_footer, form_section } from "../forms.js";
import { user_date } from "../format.js";

export function render_company(app) {
	const guard = app.guard();
	const company = app.company();
	const page = form_page(app, { title: __("Foretak"), subtitle: company });
	const holder = $(`<div>${skeleton_rows(3)}</div>`).appendTo(page);
	call("enk_norge.setup.company_profile", { company }, { freeze: false }).then((profile) => {
		if (guard()) draw(app, page, holder, company, profile);
	}).catch(() => {
		if (guard()) holder.empty().append(error_state(() => app.route()));
	});
}

function draw(app, page, holder, company, profile) {
	// Registrert og med bokførte bilag: registreringen kan ikke endres her.
	const locked = Boolean(profile.vat_registered && profile.has_postings);
	holder.empty();

	const fixed = form_section({
		title: __("Opplysninger som ligger fast"),
		text: __("Disse ble satt ved oppsettet og kan ikke endres her."),
	});
	fixed.body.append($(facts([
		[__("Organisasjonsnummer"), profile.organization_number],
		[__("Bank"), [profile.bank_name, profile.bank_account].filter(Boolean).join(", ")],
		[__("Regnskapet starter"), user_date(profile.start_date)],
	])).addClass("is-wide"));

	const contact = form_section({
		title: __("Kontaktinformasjon på fakturaen"),
		text: __("Bokførte fakturaer beholder opplysningene de ble utstedt med. Endringer gjelder nye fakturaer."),
	});
	const address = field({ type: "text", name: "address_line", label: __("Adresse"), required: true, value: profile.address_line });
	const postal = field({ type: "text", name: "postal_code", label: __("Postnummer"), required: true, value: profile.postal_code });
	const city = field({ type: "text", name: "city", label: __("Poststed"), required: true, value: profile.city });
	const phone = field({ type: "text", name: "phone", label: __("Telefon"), required: true, value: profile.phone });
	const email = field({ type: "text", name: "email", label: __("E-post"), required: true, value: profile.email });
	address.el.addClass("is-wide");
	phone.input.attr("inputmode", "tel");
	email.input.attr({ inputmode: "email", type: "email" });
	contact.body.append(address.el, postal.el, city.el, phone.el, email.el);

	const vat = form_section({
		title: __("MVA-registrering"),
		text: locked
			? __("Foretaket er registrert fra {0}, og det er bokført bilag. Registreringen kan ikke endres her.", [user_date(profile.vat_registration_date)])
			: __("Når Skatteetaten har registrert foretaket i Merverdiavgiftsregisteret, oppgir du datoen registreringen gjelder fra. Fakturaer fra og med den datoen får MVA."),
	});
	const registered = field({ type: "check", name: "vat_registered", label: __("Foretaket er MVA-registrert"), value: profile.vat_registered ? 1 : 0 });
	const vat_date = field({ type: "date", name: "vat_registration_date", label: __("Registrert fra"), value: profile.vat_registration_date || "", help: __("Datoen står i registreringsbeviset fra Skatteetaten.") });
	registered.el.addClass("is-wide");
	vat.body.append(registered.el, vat_date.el);
	if (locked) {
		registered.input.prop("disabled", true);
		vat_date.input.prop("disabled", true);
	}
	const show_date = () => vat_date.el.toggle(Boolean(registered.get()));
	registered.onchange(show_date);
	show_date();

	holder.append(fixed.el, contact.el, vat.el);

	const footer = form_footer({ actions: [{ label: __("Lagre"), primary: true, onclick: () => save() }] });
	app.body.append(footer.el);

	const save = async () => {
		const required = [address, postal, city, phone, email];
		const invalid = required.filter((item) => !item.valid());
		const wants_vat = Boolean(registered.get());
		if (!locked && wants_vat && !vat_date.get()) {
			vat_date.set_error(vat_date.get() === null ? __("Skriv datoen som dd.mm.åååå, for eksempel 02.10.2026.") : __("Oppgi datoen registreringen gjelder fra."));
			invalid.push(vat_date);
		} else if (!locked && wants_vat && !vat_date.valid()) {
			invalid.push(vat_date);
		}
		if (invalid.length) return invalid[0].focus();
		footer.set_busy(true);
		try {
			await call("enk_norge.setup.update_company_contact", {
				company,
				data: { address_line: address.get(), postal_code: postal.get(), city: city.get(), phone: phone.get(), email: email.get() },
			}, { message: __("Lagrer") });
			if (!locked) {
				await call("enk_norge.setup.update_vat_registration", {
					company,
					vat_registered: wants_vat ? 1 : 0,
					vat_registration_date: wants_vat ? vat_date.get() : null,
				}, { message: __("Lagrer") });
			}
			frappe.show_alert({ message: locked ? __("Opplysningene er lagret.") : __("Foretaket er lagret."), indicator: "green" });
			app.route();
		} catch (error) {
			footer.set_busy(false);
		}
	};
}
