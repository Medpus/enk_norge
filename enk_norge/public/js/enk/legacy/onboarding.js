// Onboarding-veiviseren for første foretak. Flyttet uendret.

export const onboarding = {
	render_onboarding() {
		this.page.clear_actions();
		const can_create_company = frappe.user.has_role("Accounts Manager") || frappe.user.has_role("System Manager");
		this.body.html(`
			<section class="enk-onboarding" aria-labelledby="enk-welcome-title">
				<div class="enk-onboarding-intro">
					<h2 id="enk-welcome-title">${__("Gjør klart foretaket før første bilag")}</h2>
					<p>${__("Oppsettet kobler foretakets grunnopplysninger til ENK Norge. Du kan bruke ERPNext videre, men norsk bokføring må bygges og kontrolleres før reelle bilag føres.")}</p>
					${can_create_company
						? `<button class="btn btn-primary" type="button" data-action="start-onboarding">${__("Fullfør oppsett")}</button>`
						: `<p class="enk-permission-note">${__("Du trenger rollen Accounts Manager eller System Manager for å opprette foretak.")}</p>`}
				</div>
				<div class="enk-onboarding-details">
					<div>
						<h3>${__("Ha dette klart")}</h3>
						<ul>
							<li>${__("Firmanavn, organisasjonsnummer og forretningsadresse")}</li>
							<li>${__("Norsk bankkonto og første bokføringsdato")}</li>
							<li>${__("MVA-status og datoen registreringen gjelder fra, hvis aktuelt")}</li>
						</ul>
					</div>
					<div class="enk-history-note">
						<h3>${__("Bytter du fra et tidligere regnskap?")}</h3>
						<p>${__("Avklar inngående balanse, åpne poster og første fakturanummer før du begynner. Oppsettet flytter ikke historikk automatisk.")}</p>
					</div>
				</div>
			</section>
		`);

		this.body.find('[data-action="start-onboarding"]').on("click", () => this.start_onboarding());
	},

	start_onboarding() {
		this.wizard_step = 1;
		this.wizard_data = { vat_registered: 0, history_confirmed: 0 };
		this.render_wizard();
	},

	render_wizard() {
		const data = this.wizard_data;
		this.body.html(`
			<section class="enk-wizard" aria-labelledby="enk-wizard-title">
				<header class="enk-wizard-header">
					<div>
						<h2 id="enk-wizard-title">${__("Sett opp foretak")}</h2>
						<p>${__("Du kan gå tilbake og kontrollere opplysningene før foretaket opprettes.")}</p>
					</div>
					<div class="enk-stepper" aria-label="${__("Fremdrift")}">
						${this.step_button(1, __("Foretak"))}
						${this.step_button(2, __("Kontakt og MVA"))}
						${this.step_button(3, __("Kontroller"))}
					</div>
				</header>
				<form class="enk-wizard-form" novalidate>
					${this.wizard_fields(data)}
					<div class="enk-form-error hide" role="alert"></div>
					<footer class="enk-wizard-actions">
						<button class="btn btn-default ${this.wizard_step === 1 ? "hide" : ""}" type="button" data-action="previous">
							${__("Tilbake")}
						</button>
						<button class="btn btn-primary" type="submit">
							${this.wizard_step === 3 ? __("Opprett foretak") : __("Fortsett")}
						</button>
					</footer>
				</form>
			</section>
		`);

		this.body.find('[data-action="previous"]').on("click", () => {
			this.collect_wizard_data();
			this.wizard_step -= 1;
			this.render_wizard();
		});
		this.body.find(".enk-wizard-form").on("submit", (event) => this.advance_wizard(event));
		this.body.find('[name="vat_registered"]').on("change", () => this.toggle_vat_date());
		this.toggle_vat_date();
	},

	step_button(number, label) {
		const current = number === this.wizard_step;
		const complete = number < this.wizard_step;
		return `<span class="enk-step ${current ? "is-current" : ""} ${complete ? "is-complete" : ""}">
			<span class="enk-step-number">${number}</span>
			<span>${label}</span>
		</span>`;
	},

	wizard_fields(data) {
		if (this.wizard_step === 1) {
			return `
				<div class="enk-wform-section">
					<h3>${__("Foretaket")}</h3>
					<div class="enk-field-grid">
						${this.field("company_name", __("Firmanavn"), "text", data.company_name, true)}
						${this.field("abbr", __("Forkortelse"), "text", data.abbr, true, __("Brukes i kontonavn. Velg en kort og tydelig forkortelse."))}
						${this.field("organization_number", __("Organisasjonsnummer"), "text", data.organization_number, true, __("Ni siffer, uten personopplysninger."))}
						${this.field("start_date", __("Første bokføringsdato"), "date", data.start_date, true)}
					</div>
				</div>
			`;
		}

		if (this.wizard_step === 2) {
			return `
				<div class="enk-wform-section">
					<h3>${__("Kontakt, bank og MVA")}</h3>
					<div class="enk-field-grid">
						${this.field("address_line", __("Forretningsadresse"), "text", data.address_line, true)}
						${this.field("postal_code", __("Postnummer"), "text", data.postal_code, true)}
						${this.field("city", __("Poststed"), "text", data.city, true)}
						${this.field("phone", __("Telefon"), "tel", data.phone, true, __("Bruk et telefonnummer foretaket kan kontaktes på."))}
						${this.field("bank_name", __("Bankens navn"), "text", data.bank_name, true)}
						${this.field("bank_account", __("Norsk bankkonto"), "text", data.bank_account, true, __("Bruk kontonummeret foretaket bruker i regnskapet."))}
					</div>
					<label class="enk-check-field">
						<input name="vat_registered" type="checkbox" ${data.vat_registered ? "checked" : ""}>
						<span>${__("Foretaket er registrert i Merverdiavgiftsregisteret")}</span>
					</label>
					<div class="enk-vat-date">
						${this.field("vat_registration_date", __("MVA gjelder fra"), "date", data.vat_registration_date, false)}
					</div>
				</div>
			`;
		}

		return `
			<div class="enk-wform-section">
				<h3>${__("Kontroller før opprettelse")}</h3>
				<div class="enk-review-list">
					${this.review_item(__("Foretak"), data.company_name)}
					${this.review_item(__("Første bokføringsdato"), data.start_date)}
					${this.review_item(__("MVA-status"), data.vat_registered ? __("Registrert") : __("Ikke registrert"))}
				</div>
				<div class="enk-history-note">
					<h4>${__("Tidligere regnskap må være avklart")}</h4>
					<p>${__("Hvis foretaket allerede har bokført aktivitet, må inngående balanse, åpne poster og første fakturanummer være avklart før du fortsetter.")}</p>
				</div>
				<label class="enk-check-field">
					<input name="history_confirmed" type="checkbox" ${data.history_confirmed ? "checked" : ""}>
					<span>${__("Jeg har avklart tidligere regnskap, eller bekrefter at foretaket starter uten historikk.")}</span>
				</label>
			</div>
		`;
	},

	field(name, label, type, value, required, description) {
		const safe_value = frappe.utils.escape_html(value || "");
		return `
			<div class="form-group enk-wfield">
				<label for="enk-${name}">${label}${required ? ' <span class="text-danger">*</span>' : ""}</label>
				<input id="enk-${name}" class="form-control" name="${name}" type="${type}" value="${safe_value}" ${required ? "required" : ""}>
				${description ? `<p class="help-box small text-muted">${description}</p>` : ""}
			</div>
		`;
	},

	review_item(label, value) {
		return `<div><span>${label}</span><strong>${frappe.utils.escape_html(value || __("Ikke oppgitt"))}</strong></div>`;
	},

	collect_wizard_data() {
		const form = this.body.find(".enk-wizard-form");
		form.serializeArray().forEach(({ name, value }) => {
			this.wizard_data[name] = value.trim();
		});
		this.wizard_data.vat_registered = form.find('[name="vat_registered"]').is(":checked") ? 1 : 0;
		this.wizard_data.history_confirmed = form.find('[name="history_confirmed"]').is(":checked") ? 1 : 0;
	},

	advance_wizard(event) {
		event.preventDefault();
		this.collect_wizard_data();
		const error = this.validate_wizard_step();
		if (error) {
			this.show_wizard_error(error);
			return;
		}

		if (this.wizard_step < 3) {
			this.wizard_step += 1;
			this.render_wizard();
			return;
		}

		this.create_company();
	},

	validate_wizard_step() {
		const required_by_step = {
			1: ["company_name", "abbr", "organization_number", "start_date"],
			2: ["address_line", "postal_code", "city", "phone", "bank_name", "bank_account"],
			3: ["history_confirmed"],
		};
		const missing = required_by_step[this.wizard_step].some((fieldname) => !this.wizard_data[fieldname]);
		if (missing) {
			return __("Fyll ut feltene som er merket med stjerne.");
		}
		if (this.wizard_data.vat_registered && !this.wizard_data.vat_registration_date) {
			return __("Oppgi datoen MVA-registreringen gjelder fra.");
		}
		return null;
	},

	show_wizard_error(message) {
		this.body.find(".enk-form-error").removeClass("hide").text(message);
	},

	toggle_vat_date() {
		const vat_registered = this.body.find('[name="vat_registered"]').is(":checked");
		this.body.find(".enk-vat-date").toggleClass("hide", !vat_registered);
	},

	create_company() {
		const button = this.body.find('.enk-wizard-form button[type="submit"]');
		frappe.call({
			method: "enk_norge.setup.create_company",
			args: { data: this.wizard_data },
			btn: button,
			freeze: true,
			freeze_message: __("Oppretter foretak"),
			callback: (response) => {
				const company = response.message?.company || this.wizard_data.company_name;
				frappe.show_alert({ message: __("{0} er opprettet.", [frappe.utils.escape_html(company)]), indicator: "green" });
				this.load_companies();
			},
		});
	},
};
