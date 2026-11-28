// Veiviseren for første foretak: velkomst og tre steg (foretak, kontakt og MVA, kontroll).
// Samme flyt og samme backend-kall som før, tegnet med skjemakomponentene.
import { note } from "../admin/common.js";
import { facts, page_header } from "../components.js";
import { field, form_footer, form_section } from "../forms.js";
import { esc, user_date } from "../format.js";

const STEPS = () => [__("Foretak"), __("Kontakt og MVA"), __("Kontroller")];

export const onboarding = {
	render_onboarding() {
		this.page.clear_actions();
		const can_create_company = frappe.user.has_role("Accounts Manager") || frappe.user.has_role("System Manager");
		this.body.empty().append(page_header({
			title: __("Gjør klart foretaket før første bilag"),
			subtitle: __("Oppsettet kobler foretakets grunnopplysninger til ENK Norge. Du kan bruke ERPNext videre, men norsk bokføring må bygges og kontrolleres før reelle bilag føres."),
		}));
		const page = $(`<div class="enk-admin-page"></div>`).appendTo(this.body);
		const ready = form_section({ title: __("Ha dette klart") });
		ready.body.append($(`<ul class="enk-ready-list is-wide">
			<li>${esc(__("Firmanavn, organisasjonsnummer og forretningsadresse"))}</li>
			<li>${esc(__("Norsk bankkonto og første bokføringsdato"))}</li>
			<li>${esc(__("MVA-status og datoen registreringen gjelder fra, hvis aktuelt"))}</li>
		</ul>`));
		page.append(ready.el, note({
			title: __("Bytter du fra et tidligere regnskap?"),
			text: __("Avklar inngående balanse, åpne poster og første fakturanummer før du begynner. Oppsettet flytter ikke historikk automatisk."),
			tone: "warn",
		}));
		if (can_create_company) {
			const footer = form_footer({ actions: [{ label: __("Fullfør oppsett"), primary: true, onclick: () => this.start_onboarding() }] });
			this.body.append(footer.el);
		} else {
			page.append(note({ text: __("Du trenger rollen Accounts Manager eller System Manager for å opprette foretak.") }));
		}
	},

	start_onboarding() {
		this.wizard_step = 1;
		this.wizard_data = { vat_registered: 0, history_confirmed: 0 };
		this.render_wizard();
	},

	render_wizard() {
		const step = this.wizard_step;
		const data = this.wizard_data;
		this.body.empty().append(page_header({
			title: __("Sett opp foretak"),
			subtitle: __("Du kan gå tilbake og kontrollere opplysningene før foretaket opprettes."),
		}));
		const page = $(`<div class="enk-admin-page"></div>`).appendTo(this.body);
		page.append(this.stepper(step));

		const form = $(`<form class="enk-wizard-form" novalidate></form>`).appendTo(page);
		const fields = {};
		const text = (name, label, options = {}) => (fields[name] = field({ type: "text", name, label, required: true, value: data[name] || "", ...options }));
		const date = (name, label, options = {}) => (fields[name] = field({ type: "date", name, label, value: data[name] || "", ...options }));
		let section_el;
		if (step === 1) {
			section_el = form_section({ title: __("Foretaket") });
			section_el.body.append(
				text("company_name", __("Firmanavn")).el,
				text("abbr", __("Forkortelse"), { help: __("Brukes i kontonavn. Velg en kort og tydelig forkortelse, 2 til 5 bokstaver eller tall.") }).el,
				text("organization_number", __("Organisasjonsnummer"), { help: __("Ni siffer, uten personopplysninger.") }).el,
				date("start_date", __("Første bokføringsdato"), { required: true, help: __("Skriv som dd.mm.åååå. Regnskapet starter denne dagen.") }).el,
			);
			fields.organization_number.input.attr("inputmode", "numeric");
		} else if (step === 2) {
			section_el = form_section({ title: __("Kontakt, bank og MVA") });
			fields.address_line = text("address_line", __("Forretningsadresse"));
			fields.address_line.el.addClass("is-wide");
			section_el.body.append(
				fields.address_line.el,
				text("postal_code", __("Postnummer")).el,
				text("city", __("Poststed")).el,
				text("phone", __("Telefon"), { help: __("Bruk et telefonnummer foretaket kan kontaktes på.") }).el,
				text("bank_name", __("Bankens navn")).el,
				text("bank_account", __("Norsk bankkonto"), { help: __("Bruk kontonummeret foretaket bruker i regnskapet.") }).el,
			);
			fields.phone.input.attr("inputmode", "tel");
			fields.bank_account.input.attr("inputmode", "numeric");
			fields.vat_registered = field({ type: "check", name: "vat_registered", label: __("Foretaket er registrert i Merverdiavgiftsregisteret"), value: data.vat_registered ? 1 : 0 });
			fields.vat_registered.el.addClass("is-wide");
			date("vat_registration_date", __("MVA gjelder fra"), { required: false, help: __("Datoen står i registreringsbeviset fra Skatteetaten.") });
			section_el.body.append(fields.vat_registered.el, fields.vat_registration_date.el);
			const toggle = () => fields.vat_registration_date.el.toggle(Boolean(fields.vat_registered.get()));
			fields.vat_registered.onchange(toggle);
			toggle();
		} else {
			section_el = form_section({ title: __("Kontroller før opprettelse") });
			section_el.body.append($(facts([
				[__("Foretak"), data.company_name],
				[__("Organisasjonsnummer"), data.organization_number],
				[__("Første bokføringsdato"), user_date(data.start_date)],
				[__("Adresse"), [data.address_line, [data.postal_code, data.city].filter(Boolean).join(" ")].filter(Boolean).join(", ")],
				[__("Bank"), [data.bank_name, data.bank_account].filter(Boolean).join(", ")],
				[__("MVA-status"), data.vat_registered ? __("Registrert fra {0}", [user_date(data.vat_registration_date)]) : __("Ikke registrert")],
			])).addClass("is-wide"));
			fields.history_confirmed = field({ type: "check", name: "history_confirmed", label: __("Jeg har avklart tidligere regnskap, eller bekrefter at foretaket starter uten historikk."), value: data.history_confirmed ? 1 : 0 });
			fields.history_confirmed.el.addClass("is-wide");
			section_el.body.append(
				note({
					title: __("Tidligere regnskap må være avklart"),
					text: __("Hvis foretaket allerede har bokført aktivitet, må inngående balanse, åpne poster og første fakturanummer være avklart før du fortsetter."),
					tone: "warn",
				}).addClass("is-wide"),
				fields.history_confirmed.el,
			);
		}
		form.append(section_el.el);
		this.wizard_fields_ui = fields;

		const footer = form_footer({
			actions: [
				...(step > 1 ? [{ label: __("Tilbake"), onclick: () => this.go_to_step(step - 1, false) }] : []),
				{ label: step === 3 ? __("Opprett foretak") : __("Fortsett"), primary: true, onclick: () => this.advance_wizard() },
			],
		});
		this.wizard_footer = footer;
		this.body.append(footer.el);
		form.on("submit", (event) => {
			event.preventDefault();
			this.advance_wizard();
		});
		Object.values(fields).find((item) => item.input?.is?.(":visible"))?.focus();
	},

	// Trinnene er ekte navigasjon: tidligere steg kan åpnes igjen, og svarene beholdes.
	stepper(current) {
		const list = $(`<ol class="enk-stepper" aria-label="${esc(__("Fremdrift"))}"></ol>`);
		for (const [index, label] of STEPS().entries()) {
			const number = index + 1;
			const state = number === current ? "is-current" : number < current ? "is-complete" : "";
			const inner = `<span class="enk-step-number">${number}</span><span>${esc(label)}</span>`;
			const item = $(`<li class="enk-step ${state}" ${number === current ? 'aria-current="step"' : ""}></li>`);
			if (number < current) item.append($(`<button type="button" class="enk-step-button">${inner}</button>`).on("click", () => this.go_to_step(number, false)));
			else item.append(inner);
			list.append(item);
		}
		return list;
	},

	go_to_step(step, validate = true) {
		if (validate && !this.collect_wizard_data(true)) return;
		if (!validate) this.collect_wizard_data(false);
		this.wizard_step = step;
		this.render_wizard();
	},

	// Leser feltene inn i wizard_data. Med strict kontrolleres de, og feil vises ved feltet.
	collect_wizard_data(strict) {
		const fields = this.wizard_fields_ui || {};
		const data = this.wizard_data;
		let invalid = null;
		for (const [name, item] of Object.entries(fields)) {
			if (strict && !item.valid() && !invalid) invalid = item;
			if (item.el.hasClass("enk-field-check")) data[name] = item.get() ? 1 : 0;
			else if (name === "start_date" || name === "vat_registration_date") data[name] = item.get() || "";
			else data[name] = item.get();
		}
		if (data.vat_registered === 0) data.vat_registration_date = "";
		if (!strict) return true;
		if (invalid) {
			invalid.focus();
			return false;
		}
		const step = this.wizard_step;
		if (step === 2 && data.vat_registered && !data.vat_registration_date) {
			fields.vat_registration_date.set_error(__("Oppgi datoen MVA-registreringen gjelder fra."));
			fields.vat_registration_date.focus();
			return false;
		}
		if (step === 3 && !data.history_confirmed) {
			fields.history_confirmed.set_error(__("Bekreft at tidligere regnskap er avklart."));
			fields.history_confirmed.focus();
			return false;
		}
		return true;
	},

	advance_wizard() {
		if (!this.collect_wizard_data(true)) return;
		if (this.wizard_step < 3) {
			this.wizard_step += 1;
			this.render_wizard();
			return;
		}
		this.create_company();
	},

	create_company() {
		this.wizard_footer.set_busy(true);
		frappe.call({
			method: "enk_norge.setup.create_company",
			args: { data: this.wizard_data },
			freeze: true,
			freeze_message: __("Oppretter foretak"),
			callback: (response) => {
				const company = response.message?.company || this.wizard_data.company_name;
				frappe.show_alert({ message: __("{0} er opprettet.", [frappe.utils.escape_html(company)]), indicator: "green" });
				this.load_companies();
			},
			error: () => this.wizard_footer.set_busy(false),
		});
	},
};
