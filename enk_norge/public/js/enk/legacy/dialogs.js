// Dagens dialoger for faktura, kjøp, kunde og leverandør. Flyttet uendret fra den gamle siden.
// Skjemaarbeiderne erstatter dem med fulle sider; til da åpner «Ny faktura» og «Nytt kjøp» disse.
import { InvoiceLines } from "../forms.js";
import { format_nok, format_nb_date, last_payment_method, parse_nb_date, remember_payment_method } from "../format.js";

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

	open_sale_dialog(company, edit = null, draft = null) {
		const dialog = new frappe.ui.Dialog({
			title: draft ? __("Rediger faktura {0}", [draft]) : __("Ny faktura"),
			fields: this.with_defaults(edit, [
				...this.customer_fields(() => dialog),
				{ fieldname: "lines", fieldtype: "HTML" },
				{ fieldtype: "Section Break" },
				{ fieldname: "delivery_date", label: __("Leveringsdato"), fieldtype: "Date", reqd: 1, default: frappe.datetime.get_today() },
				{ fieldtype: "Column Break" },
				{ fieldname: "due_date", label: __("Forfallsdato"), fieldtype: "Date", reqd: 1, default: frappe.datetime.add_days(frappe.datetime.get_today(), 14) },
				{ fieldname: "customer_reference", label: __("Kundens referanse"), fieldtype: "Data", description: __("Valgfritt. Bestillingsnummer eller kontaktperson hos kunden, hvis de har bedt om det.") },
				{ fieldtype: "Section Break", label: __("Utenlandsk kunde, unntak eller abonnement"), collapsible: 1 },
				...this.sale_tax_fields(),
				{
					fieldname: "currency",
					label: __("Valuta"),
					fieldtype: "Link",
					options: "Currency",
					default: "NOK",
					description: __("Annen valuta enn NOK gjelder bare tjenester til utenlandske bedrifter."),
				},
				{ fieldname: "conversion_rate", label: __("Kurs til NOK"), fieldtype: "Float", precision: 6, depends_on: "eval:doc.currency!='NOK'", description: __("NOK per enhet i valutaen.") },
				{ fieldname: "exchange_rate_source", label: __("Kurskilde"), fieldtype: "Data", depends_on: "eval:doc.currency!='NOK'", description: __("For eksempel Norges Bank eller bankens kurs.") },
				{ fieldname: "exchange_rate_date", label: __("Kursdato"), fieldtype: "Date", depends_on: "eval:doc.currency!='NOK'" },
				{ fieldname: "defer_revenue", label: __("Abonnement eller forskudd for en periode"), fieldtype: "Check", change: () => this.toggle_subscription_fields(dialog), description: __("Inntekten fordeles over perioden. Etter bokføring kan du lage neste periode med ett klikk.") },
				{ fieldname: "service_start_date", label: __("Tjenestestart"), fieldtype: "Date", depends_on: "eval:doc.defer_revenue" },
				{ fieldname: "service_end_date", label: __("Tjenesteslutt"), fieldtype: "Date", depends_on: "eval:doc.defer_revenue" },
				{
					fieldname: "subscription_source_file",
					label: __("Avtale eller ordrebekreftelse"),
					fieldtype: "Attach",
					options: { make_attachments_public: false },
					depends_on: "eval:doc.defer_revenue",
					description: __("Dokumenterer perioden. Fakturadatoen må være før eller på tjenestestart."),
				},
			]),
			primary_action_label: draft ? __("Lagre endringer") : __("Lag kladd"),
			primary_action: async (values) => {
				if (!this.valid_dates(dialog)) return;
				if (!values.customer_address) {
					frappe.msgprint(__("Kunden mangler fakturaadresse. Opprett kunden med «Ny kunde», eller legg til adressen på kunden."));
					return;
				}
				const items = lines.values();
				if (!items) return;
				if (!this.validate_currency_values(values, values.delivery_date, values.tax_treatment === "Export services", __("Valutasalg"))) {
					return;
				}
				if (!this.validate_tax_reason(values)) return;
				if (values.defer_revenue) {
					if (!values.service_start_date || !values.service_end_date || !values.subscription_source_file) {
						frappe.msgprint(__("Abonnement som inntektsføres over perioden krever tjenestestart, tjenesteslutt og avtaledokument."));
						return;
					}
					if (values.delivery_date > values.service_start_date || values.service_end_date < values.service_start_date) {
						frappe.msgprint(__("Fakturaen må være før eller på tjenestestart, og tjenesteslutt kan ikke være før start."));
						return;
					}
					const file = await this.private_file_name(values.subscription_source_file, __("avtaledokumentet"));
					if (!file) return;
					values.subscription_source_file = file;
				}
				delete values.defer_revenue;
				delete values.address_display;
				delete values.lines;
				this.create_draft(dialog, "enk_norge.api.create_sale", { ...values, items, company, ...(draft ? { draft } : {}) });
			},
		});
		dialog.show();
		this.use_native_dates(dialog);
		const lines = new InvoiceLines(dialog.get_field("lines").$wrapper, () => this.dashboard_data?.vat_registered);
		if (edit) {
			lines.fill(edit.items);
			this.fill_billing_address(dialog).then(() => dialog.set_value("customer_address", edit.customer_address));
		}
		this.toggle_subscription_fields(dialog);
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

	customer_fields(get_dialog) {
		return [
			{
				fieldname: "new_customer",
				label: __("Ny kunde"),
				fieldtype: "Button",
				click: () => this.open_customer_dialog((created) => {
					const dialog = get_dialog();
					dialog.set_value("customer", created.customer);
				}),
			},
			{
				fieldname: "customer",
				label: __("Kunde"),
				fieldtype: "Link",
				options: "Customer",
				only_select: 1,
				reqd: 1,
				change: () => this.fill_billing_address(get_dialog()),
			},
			{ fieldname: "customer_address", fieldtype: "Data", hidden: 1 },
			{ fieldname: "address_display", fieldtype: "HTML" },
		];
	},

	async fill_billing_address(dialog) {
		const customer = dialog.get_value("customer");
		const display = dialog.get_field("address_display");
		if (!display) return;
		dialog.set_value("customer_address", "");
		display.$wrapper.html("");
		if (!customer) return;
		const response = await frappe.call({ method: "enk_norge.parties.billing_address", args: { customer } });
		const address = response.message;
		if (dialog.get_value("customer") !== customer) return;
		if (!address) {
			display.$wrapper.html(`<p class="text-danger small">${__("Kunden mangler fakturaadresse.")}</p>`);
			return;
		}
		dialog.set_value("customer_address", address.name);
		const lines = [address.address_line1, [address.pincode, address.city].filter(Boolean).join(" "), address.country !== "Norway" ? address.country : ""].filter(Boolean);
		display.$wrapper.html(`<p class="text-muted small enk-address">${lines.map(frappe.utils.escape_html).join(", ")}</p>`);
	},

	open_customer_dialog(on_created, edit = null) {
		const dialog = new frappe.ui.Dialog({
			title: edit ? __("Rediger kunde") : __("Ny kunde"),
			fields: this.with_defaults(edit, [
				{ fieldname: "customer_name", label: __("Navn"), fieldtype: "Data", reqd: 1 },
				{ fieldname: "customer_type", label: __("Type"), fieldtype: "Select", options: [{ label: __("Bedrift"), value: "Company" }, { label: __("Privatperson"), value: "Individual" }], default: "Company", reqd: 1 },
				{ fieldname: "organization_number", label: __("Organisasjonsnummer"), fieldtype: "Data", depends_on: "eval:doc.customer_type=='Company'" },
				{ fieldname: "email", label: __("E-post for faktura"), fieldtype: "Data", options: "Email" },
				{ fieldtype: "Section Break", label: __("Fakturaadresse") },
				{ fieldname: "address_line", label: __("Adresse"), fieldtype: "Data", reqd: 1 },
				{ fieldname: "postal_code", label: __("Postnummer"), fieldtype: "Data" },
				{ fieldname: "city", label: __("Poststed"), fieldtype: "Data", reqd: 1 },
				{ fieldname: "country", label: __("Land"), fieldtype: "Link", options: "Country", default: "Norway", reqd: 1 },
				...(edit ? [{ fieldtype: "HTML", options: `<p class="text-muted small">${__("Endringene gjelder nye fakturaer. Fakturaer som er bokført, beholder opplysningene de ble sendt med.")}</p>` }] : []),
			]),
			primary_action_label: edit ? __("Lagre endringer") : __("Opprett kunde"),
			primary_action: (values) => frappe.call({
				method: edit ? "enk_norge.parties.update_customer" : "enk_norge.parties.create_customer",
				args: edit ? { customer: edit.name, data: values } : { data: values },
				btn: dialog.get_primary_btn(),
				callback: (response) => {
					dialog.hide();
					frappe.show_alert({ message: edit ? __("Kunden er oppdatert.") : __("{0} er opprettet.", [frappe.utils.escape_html(response.message.customer_name)]), indicator: "green" });
					on_created?.(response.message);
				},
			}),
		});
		dialog.show();
	},

	supplier_fields(get_dialog) {
		return [
			{
				fieldname: "new_supplier",
				label: __("Ny leverandør"),
				fieldtype: "Button",
				click: () => this.open_supplier_dialog((created) => get_dialog().set_value("supplier", created.supplier)),
			},
			{
				fieldname: "supplier",
				label: __("Leverandør"),
				fieldtype: "Link",
				options: "Supplier",
				only_select: 1,
				reqd: 1,
				change: () => this.fill_supplier_country(get_dialog()),
			},
			{ fieldname: "foreign_service", label: __("Tjeneste fra utlandet"), fieldtype: "Check", hidden: 1 },
			{ fieldname: "supplier_display", fieldtype: "HTML" },
		];
	},

	async fill_supplier_country(dialog) {
		const supplier = dialog.get_value("supplier");
		const display = dialog.get_field("supplier_display");
		display.$wrapper.html("");
		if (!supplier) return;
		const response = await frappe.db.get_value("Supplier", supplier, "country");
		if (dialog.get_value("supplier") !== supplier) return;
		const country = response.message?.country;
		const foreign = Boolean(country && country !== "Norway");
		dialog.set_value("foreign_service", foreign ? 1 : 0);
		if (foreign) {
			display.$wrapper.html(`<p class="text-muted small">${__("Leverandøren holder til i {0}. Kjøpet føres som tjeneste fra utlandet, og beløpet oppgis uten norsk MVA.", [frappe.utils.escape_html(__(country))])}</p>`);
		}
	},

	open_supplier_dialog(on_created, edit = null) {
		const dialog = new frappe.ui.Dialog({
			title: edit ? __("Rediger leverandør") : __("Ny leverandør"),
			fields: this.with_defaults(edit, [
				{ fieldname: "supplier_name", label: __("Navn"), fieldtype: "Data", reqd: 1, description: __("For eksempel OpenAI, Apple eller Telenor.") },
				{ fieldname: "country", label: __("Land"), fieldtype: "Link", options: "Country", default: "Norway", reqd: 1, description: __("Landet leverandøren fakturerer fra. Avgjør om MVA skal beregnes som kjøp fra utlandet.") },
				{ fieldname: "organization_number", label: __("Organisasjonsnummer"), fieldtype: "Data", depends_on: "eval:doc.country=='Norway'" },
			]),
			primary_action_label: edit ? __("Lagre endringer") : __("Opprett leverandør"),
			primary_action: (values) => frappe.call({
				method: edit ? "enk_norge.parties.update_supplier" : "enk_norge.parties.create_supplier",
				args: edit ? { supplier: edit.name, data: values } : { data: { ...values, supplier_type: "Company" } },
				btn: dialog.get_primary_btn(),
				callback: (response) => {
					dialog.hide();
					frappe.show_alert({ message: edit ? __("Leverandøren er oppdatert.") : __("{0} er opprettet.", [frappe.utils.escape_html(response.message.supplier_name)]), indicator: "green" });
					on_created?.(response.message);
				},
			}),
		});
		dialog.show();
	},

	toggle_subscription_fields(dialog) {
		const enabled = Boolean(dialog.get_value("defer_revenue"));
		for (const fieldname of ["service_start_date", "service_end_date", "subscription_source_file"]) {
			dialog.get_field(fieldname).toggle(enabled);
		}
	},

	sale_tax_fields() {
		return [
			{
				fieldname: "tax_treatment",
				label: __("Avgiftsbehandling"),
				fieldtype: "Select",
				options: [
					{ label: __("Vanlig (velges ut fra MVA-status)"), value: "" },
					{ label: __("25 % MVA"), value: "Domestic 25" },
					{ label: __("15 % MVA (næringsmidler)"), value: "Domestic 15" },
					{ label: __("12 % MVA (persontransport, kultur m.m.)"), value: "Domestic 12" },
					{ label: __("Ikke MVA-registrert"), value: "Not registered" },
					{ label: __("Tjeneste til utenlandsk bedrift"), value: "Export services" },
					{ label: __("Unntatt fra MVA"), value: "Exempt" },
				],
				description: __("La stå på «Vanlig» med mindre kunden er i utlandet eller leveransen er unntatt."),
			},
			{ fieldname: "tax_reason", label: __("Regel og begrunnelse for unntaket"), fieldtype: "Small Text", depends_on: "eval:doc.tax_treatment=='Exempt'" },
		];
	},

	validate_tax_reason(values) {
		if (values.tax_treatment === "Exempt" && !values.tax_reason?.trim()) {
			frappe.msgprint(__("Oppgi den konkrete regelen og begrunnelsen for unntatt omsetning."));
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

	open_purchase_dialog(company, edit = null, draft = null) {
		const registered = Boolean(this.dashboard_data?.vat_registered);
		const dialog = new frappe.ui.Dialog({
			title: draft ? __("Rediger kjøp") : __("Nytt kjøp eller utgift"),
			fields: this.with_defaults(edit, [
				...this.supplier_fields(() => dialog),
				{ fieldname: "description", label: __("Hva er kjøpt, og hva skal det brukes til?"), fieldtype: "Small Text", reqd: 1, description: __("For eksempel «ChatGPT-abonnement til kundearbeid».") },
				{
					fieldname: "category",
					label: __("Type kjøp"),
					fieldtype: "Select",
					options: [
						{ label: __("Programvare og abonnementer"), value: "software" },
						{ label: __("Utstyr, for eksempel PC, Mac eller telefon"), value: "equipment" },
						{ label: __("Annen driftskostnad"), value: "expense" },
						{ label: __("Bank- og betalingsgebyr"), value: "fees" },
					],
					default: "software",
					reqd: 1,
				},
				{
					fieldname: "expected_life_months",
					label: __("Hvor mange måneder regner du med å bruke det?"),
					fieldtype: "Int",
					default: 36,
					depends_on: "eval:doc.category=='equipment'",
					description: __("Utstyr til 30 000 kr eller mer som varer minst tre år, aktiveres og avskrives automatisk."),
				},
				{ fieldtype: "Section Break" },
				{ fieldname: "gross_amount", label: __("Totalbeløp på kvitteringen"), fieldtype: "Currency", reqd: 1, description: __("Det du faktisk betalte, med eventuell MVA.") },
				{ fieldtype: "Column Break" },
				{ fieldname: "bill_date", label: __("Dato på kvitteringen"), fieldtype: "Date", reqd: 1, default: frappe.datetime.get_today() },
				{ fieldtype: "Section Break" },
				{
					fieldname: "payment_method",
					label: __("Hvordan ble det betalt?"),
					fieldtype: "Select",
					options: [
						{ label: __("Med egne penger"), value: "Private" },
						{ label: __("Fra foretakskontoen"), value: "Bank" },
						{ label: __("Ikke betalt ennå, faktura med forfall"), value: "Unpaid" },
					],
					default: last_payment_method(),
					reqd: 1,
					description: __("Betalingen registreres på kvitteringsdatoen når du bokfører kjøpet."),
				},
				{ fieldname: "bill_no", label: __("Kvitterings- eller fakturanummer"), fieldtype: "Data", reqd: 1, description: __("Står på kvitteringen. Brukes til å stoppe dobbeltregistrering.") },
				{
					fieldname: "vat_rate",
					label: __("MVA-sats på kvitteringen"),
					fieldtype: "Select",
					options: [{ label: "25 %", value: "25" }, { label: "15 %", value: "15" }, { label: "12 %", value: "12" }, { label: __("Ingen MVA"), value: "0" }],
					default: registered ? "25" : "0",
					hidden: registered ? 0 : 1,
					depends_on: "eval:!doc.foreign_service",
				},
				{
					fieldname: "tax_reason",
					label: __("Hvorfor er det ingen MVA?"),
					fieldtype: "Small Text",
					hidden: registered ? 0 : 1,
					depends_on: registered ? "eval:doc.vat_rate=='0' && !doc.foreign_service" : "eval:false",
					description: __("For eksempel unntatt ytelse eller leverandør som ikke er MVA-registrert."),
				},
				{ fieldtype: "Section Break", label: __("Betalt i utenlandsk valuta"), depends_on: "eval:doc.foreign_service" },
				{ fieldname: "currency", label: __("Valuta"), fieldtype: "Link", options: "Currency", default: "NOK" },
				{ fieldname: "conversion_rate", label: __("Kurs til NOK"), fieldtype: "Float", precision: 6, depends_on: "eval:doc.currency!='NOK'", description: __("NOK per enhet. Bruk kursen fra kontoutskriften eller Norges Bank.") },
				{ fieldname: "exchange_rate_source", label: __("Kurskilde"), fieldtype: "Data", depends_on: "eval:doc.currency!='NOK'" },
				{ fieldname: "exchange_rate_date", label: __("Kursdato"), fieldtype: "Date", depends_on: "eval:doc.currency!='NOK'" },
				{ fieldtype: "Section Break", label: __("Brukes også privat"), collapsible: 1 },
				{ fieldname: "business_fraction_percent", label: __("Hvor mye brukes i næringen (%)"), fieldtype: "Float", default: 100, description: __("Resten føres som privat uttak.") },
				{
					fieldname: "deductible_fraction_percent",
					label: __("Fradragsberettiget MVA (%)"),
					fieldtype: "Float",
					default: 100,
					hidden: registered ? 0 : 1,
					description: __("Kan ikke være høyere enn næringsandelen."),
				},
				{ fieldname: "tax_deductible_fraction_percent", label: __("Skattemessig fradrag av næringsdelen (%)"), fieldtype: "Float", default: 100, description: __("Normalt 100. Lavere bare når deler av kostnaden ikke gir fradrag, for eksempel representasjon.") },
				{ fieldname: "tax_adjustment_reason", label: __("Begrunnelse for redusert fradrag"), fieldtype: "Small Text", depends_on: "eval:doc.tax_deductible_fraction_percent<100" },
			]),
			primary_action_label: draft ? __("Lagre endringer") : __("Lag kladd"),
			primary_action: (values) => {
				if (!this.valid_dates(dialog)) return;
				remember_payment_method(values.payment_method);
				delete values.supplier_display;
				if (!registered) {
					values.vat_rate = "0";
					values.deductible_fraction_percent = values.business_fraction_percent;
				}
				if (values.foreign_service) values.vat_rate = "0";
				if (!this.validate_currency_values(values, values.bill_date, Boolean(values.foreign_service), __("Valutakjøp"))) {
					return;
				}
				const percent = (value) => (value === undefined || value === null || value === "" ? 100 : Number(value)) / 100;
				const business_fraction = percent(values.business_fraction_percent);
				const deductible_fraction = percent(values.deductible_fraction_percent);
				const tax_deductible_fraction = percent(values.tax_deductible_fraction_percent);
				if (!Number.isFinite(business_fraction) || !Number.isFinite(deductible_fraction) || business_fraction <= 0 || business_fraction > 1 || deductible_fraction < 0 || deductible_fraction > business_fraction) {
					frappe.msgprint(__("Oppgi næringsandel fra 1 til 100 prosent. MVA-andelen kan ikke være høyere enn næringsandelen."));
					return;
				}
				if (!Number.isFinite(tax_deductible_fraction) || tax_deductible_fraction < 0 || tax_deductible_fraction > 1) {
					frappe.msgprint(__("Den skattemessige fradragsandelen må være fra 0 til 100 prosent."));
					return;
				}
				if (tax_deductible_fraction < 1 && !values.tax_adjustment_reason?.trim()) {
					frappe.msgprint(__("Forklar hvorfor fradraget er redusert."));
					return;
				}
				if (values.category === "equipment" && !values.expected_life_months) {
					frappe.msgprint(__("Oppgi hvor lenge du regner med å bruke utstyret."));
					return;
				}
				this.create_draft(dialog, "enk_norge.api.create_purchase", {
					...values,
					company,
					business_fraction,
					deductible_fraction,
					tax_deductible_fraction,
					...(draft ? { draft } : {}),
				});
			},
		});
		dialog.show();
		this.use_native_dates(dialog);
		if (edit) this.fill_supplier_country(dialog);
	},

	validate_currency_values(values, document_date, allowed_foreign_currency, label) {
		const currency = (values.currency || "NOK").trim().toUpperCase();
		if (!/^[A-Z]{3}$/.test(currency)) {
			frappe.msgprint(__("Velg en ISO-valutakode med tre bokstaver."));
			return false;
		}
		if (currency === "NOK") {
			if (values.conversion_rate && Number(values.conversion_rate) !== 1) {
				frappe.msgprint(__("NOK-bilag skal ha kurs 1."));
				return false;
			}
			if (values.exchange_rate_source || values.exchange_rate_date) {
				frappe.msgprint(__("Fjern kurskilde og kursdato for et NOK-bilag."));
				return false;
			}
			values.currency = "NOK";
			return true;
		}
		if (!allowed_foreign_currency) {
			frappe.msgprint(__(`${label} støttes bare i den angitte utenlandsflyten. Velg riktig avgiftsbehandling før du fortsetter.`));
			return false;
		}
		const rate = Number(values.conversion_rate);
		if (!Number.isFinite(rate) || rate <= 0 || !values.exchange_rate_source?.trim() || !values.exchange_rate_date) {
			frappe.msgprint(__("Oppgi positiv kurs, kurskilde og kursdato for valutabilaget."));
			return false;
		}
		if (values.exchange_rate_date > document_date) {
			frappe.msgprint(__("Kursdato kan ikke være etter bilagsdatoen."));
			return false;
		}
		values.currency = currency;
		return true;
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

	create_draft(dialog, method, data) {
		frappe.call({
			method,
			args: { data },
			btn: dialog?.get_primary_btn(),
			freeze: true,
			freeze_message: __("Oppretter kladd"),
			callback: (response) => {
				dialog.hide();
				if (response.message.reused) {
					frappe.show_alert({ message: __("Bilaget fantes allerede. Viser det eksisterende."), indicator: "blue" });
				}
				this.open_document(response.message.doctype, response.message.name);
			},
		});
	},
};
