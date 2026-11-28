// Foretak. Foreløpig side med foretaksopplysningene og inngangen til dagens dialog for
// kontaktinformasjon og MVA-registrering.
import { error_state, facts, page_header, skeleton_rows } from "../components.js";
import { user_date } from "../format.js";

export function render_company(app) {
	const guard = app.guard();
	const company = app.company();
	app.body.append(
		page_header({ title: __("Foretak"), subtitle: company, actions: [{ label: __("Endre kontaktinfo og MVA"), primary: true, onclick: () => app.legacy.open_company_profile_dialog(company) }] }),
		`<div class="enk-skeleton-page">${skeleton_rows(3)}</div>`,
	);
	frappe.call({
		method: "enk_norge.setup.company_profile",
		args: { company },
		callback: (response) => {
			if (!guard()) return;
			const profile = response.message;
			app.body.find(".enk-skeleton-page").replaceWith(`<section class="enk-surface enk-pad">${facts([
				[__("Organisasjonsnummer"), profile.organization_number],
				[__("Adresse"), `${profile.address_line}, ${profile.postal_code} ${profile.city}`],
				[__("Telefon"), profile.phone],
				[__("E-post"), profile.email],
				[__("Bank"), `${profile.bank_name}, ${profile.bank_account}`],
				[__("Regnskapet starter"), user_date(profile.start_date)],
				[__("MVA"), profile.vat_registered ? __("Registrert fra {0}", [user_date(profile.vat_registration_date)]) : __("Ikke registrert i Merverdiavgiftsregisteret")],
			])}</section>`);
		},
		error: () => {
			if (!guard()) return;
			app.body.find(".enk-skeleton-page").replaceWith(error_state(() => app.route()));
		},
	});
}
