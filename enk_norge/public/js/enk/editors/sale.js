// Fullt fakturaskjema: salg/ny og salg/<navn>/rediger. Lagrer kladd via api.create_sale.
import { error_state, page_header, skeleton_rows, state_block } from "../components.js";
import { advanced, check_fields, field, file_picker, form_section, InvoiceLines } from "../forms.js";
import { esc, format_money, user_date } from "../format.js";
import { check_currency, currency_fields, due_buttons, footer, form_page, has_projects, tax_fields, today, treatment_rate } from "./common.js";
import { render_hours_invoice_form } from "./hours_invoice.js";
import { open_panel } from "./panel.js";
import { open_customer_panel } from "./party.js";

const REPEAT_BILLING = () => [
	{ label: __("Måneden fakturadatoen er i (forskudd)"), value: "Advance" },
	{ label: __("Forrige måned (etterskudd)"), value: "Arrears" },
];

// «mars 2027» for første dag i måneden `offset` måneder etter datoen.
function month_label(iso, offset = 0) {
	const [year, month] = iso.split("-").map(Number);
	return new Date(year, month - 1 + offset, 1).toLocaleDateString("nb-NO", { month: "long", year: "numeric" });
}

function month_day(iso, offset, day) {
	const [year, month] = iso.split("-").map(Number);
	const date = new Date(year, month - 1 + offset, day);
	return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

const PAYMENT = () => [
	{ label: __("Ikke betalt ennå (vanlig faktura)"), value: "Unpaid" },
	{ label: __("Betalt med bank"), value: "Bank" },
	{ label: __("Betalt med kort"), value: "Card" },
	{ label: __("Betalt med Vipps"), value: "Vipps" },
];

export async function render_sale_form(app, name = null) {
	const guard = app.guard();
	const company = app.company();
	const back = name ? { label: __("Tilbake til fakturaen"), route: ["bilag", "Sales Invoice", name] } : { label: __("Salg"), route: ["salg"] };
	const title = name ? __("Rediger faktura {0}", [name]) : __("Ny faktura");
	app.body.empty().append(page_header({ title, back }), `<div class="enk-skeleton-page">${skeleton_rows(5)}</div>`);
	let dash;
	let doc = null;
	try {
		[dash, doc] = await Promise.all([
			app.load_dashboard(),
			name ? frappe.call({ method: "enk_norge.documents.get_document", args: { doctype: "Sales Invoice", name } }).then((response) => response.message) : null,
		]);
	} catch (error) {
		if (guard()) app.body.empty().append(page_header({ title, back }), error_state(() => app.route(), __("Kunne ikke hente fakturaen. Prøv igjen.")));
		return;
	}
	if (!guard()) return;
	if (doc?.hours_edit) {
		render_hours_invoice_form(app, doc, back);
		return;
	}
	if (doc && (doc.docstatus !== 0 || !doc.edit)) {
		app.body.empty().append(page_header({ title, back }), state_block({ title: __("Kladden kan ikke redigeres her"), text: __("Bare kladder du har laget selv kan endres. Slett kladden og lag den på nytt fra kilden."), action_label: back.label, onaction: () => app.go(back.route) }));
		return;
	}
	const edit = doc?.edit || null;
	const registered = Boolean(dash.vat_registered);
	const root = form_page(app, { title, back });
	let busy = false;

	// Kunde og fakturaadresse
	const customer = field({
		type: "link", name: "customer", label: __("Kunde"), required: true, doctype: "Customer",
		on_new: (text, done) => open_customer_panel((created) => done(created.customer), null, text ? { customer_name: text } : null),
	});
	const address_line = $(`<p class="enk-address is-wide" aria-live="polite"></p>`);
	let address = null;
	let current_customer = "";
	let preferred_address = edit?.customer_address;
	const load_address = async (value) => {
		current_customer = value;
		address = null;
		address_line.text("").removeClass("is-error");
		if (!value) return;
		let found;
		if (preferred_address && value === edit?.customer) {
			found = (await frappe.db.get_value("Address", preferred_address, ["name", "address_line1", "pincode", "city", "country"])).message;
		}
		preferred_address = null;
		if (!found?.name) found = (await frappe.call({ method: "enk_norge.parties.billing_address", args: { customer: value } })).message;
		if (current_customer !== value) return;
		if (!found) {
			address_line.text(__("Kunden mangler fakturaadresse. Legg den til under Kontakter.")).addClass("is-error");
			return;
		}
		address = found;
		address_line.text([found.address_line1, [found.pincode, found.city].filter(Boolean).join(" "), found.country !== "Norway" ? __(found.country) : ""].filter(Boolean).join(", "));
		customer.clear_error();
		if (found.country !== "Norway" && !tax.treatment.get()) {
			tax.treatment.set("Export services");
			tax_section.open();
			refresh();
			address_line.append(` <span class="enk-muted">${esc(__("Kunden er i utlandet, så MVA-behandlingen er satt til tjeneste til utenlandsk bedrift."))}</span>`);
		}
	};
	customer.onchange((value) => {
		if (value !== current_customer) load_address(value);
	});
	const who = form_section();
	customer.el.addClass("is-wide");
	who.body.append(customer.el, address_line);

	// Datoer
	const posting = field({ type: "date", name: "posting_date", label: __("Fakturadato"), required: true, value: doc?.posting_date || today() });
	const delivery = field({ type: "date", name: "delivery_date", label: __("Leveringsdato"), required: true, value: edit?.delivery_date || today(), help: __("Dagen tjenesten ble levert.") });
	const due = field({ type: "date", name: "due_date", label: __("Forfallsdato"), required: true, value: edit?.due_date || "" });
	const buttons = due_buttons(due, () => posting.get());
	due.el.find(".enk-field-control").after(buttons.el);
	if (edit?.due_date) buttons.from_dates(posting.get(), edit.due_date);
	else buttons.apply();
	posting.onchange(() => buttons.apply());
	const dates = form_section({ title: __("Datoer") });
	dates.body.addClass("is-three").append(posting.el, delivery.el, due.el);

	// Linjer
	const lines_box = $(`<div class="is-wide"></div>`);
	const lines_section = form_section({ title: __("Linjer") });
	lines_section.body.append(lines_box);
	const bar = footer(app, { cancel_route: back.route, save_label: __("Lagre kladd"), onsave: () => save() });
	const lines = new InvoiceLines(lines_box, () => registered, ({ gross }) => bar.set_note(gross ? __("Å betale {0}", [format_money(gross, lines.currency)]) : ""), {
		products: () => frappe.call({ method: "enk_norge.products.list_products", args: { company } }).then((response) => response.message),
		save_product: (line, done) => open_product_panel(company, line, done),
		on_product: (product) => {
			if (product.interval !== "Month" || edit?.recurring || repeat.get()) return;
			repeat.set(1);
			repeat_section.open();
			refresh();
			frappe.show_alert({ message: __("{0} faktureres hver måned, så fakturaen gjentas. Du kan slå det av under «Gjenta hver måned».", [esc(product.name)]), indicator: "blue" });
		},
	});
	if (edit) lines.fill(edit.items);

	// Avansert: MVA og utland
	const tax = tax_fields(registered, edit || {});
	const fx = currency_fields(edit || {});
	const fx_box = $(`<div class="is-wide"><p class="enk-section-text">${esc(__("Beløpet kan faktureres i annen valuta. Oppgi kursen og hvor du har den fra."))}</p><div class="enk-form-grid"></div></div>`);
	fx_box.find(".enk-form-grid").append(...fx.fields.map((item) => item.el));
	const tax_section = advanced({ title: __("MVA og utenlandsk kunde"), text: __("Bare nødvendig for kunder i utlandet eller leveranser som er unntatt MVA."), open: Boolean(edit?.tax_treatment) });
	tax.treatment.el.addClass("is-wide");
	tax_section.body.append(tax.treatment.el, tax.reason.el, fx_box);

	// Avansert: abonnement
	const defer = field({ type: "check", name: "defer_revenue", label: __("Abonnement eller forskudd for en periode"), value: edit?.defer_revenue || 0, help: __("Periodisering: inntekten fordeles over perioden. Etter bokføring lager du neste periode med ett klikk.") });
	defer.el.addClass("is-wide");
	const start = field({ type: "date", name: "service_start_date", label: __("Tjenestestart"), required: true, value: edit?.service_start_date || "" });
	const end = field({ type: "date", name: "service_end_date", label: __("Tjenesteslutt"), required: true, value: edit?.service_end_date || "" });
	const source = file_picker({ label: __("Avtale eller ordrebekreftelse"), required: true, help: __("Dokumenterer perioden. Filen lagres privat. Fakturadatoen må være før eller på tjenestestart.") });
	if (edit?.subscription_source_file) source.set_existing({ file_url: edit.subscription_source_file });
	source.el.addClass("is-wide");
	const defer_section = advanced({ title: __("Abonnement og periodisering"), open: Boolean(edit?.defer_revenue) });
	defer_section.body.append(defer.el, start.el, end.el, source.el);

	// Gjenta: fakturaen blir første måned i en fast faktura. Neste måneder lages som kladd.
	const repeat = field({ type: "check", name: "repeat", label: __("Send denne fakturaen hver måned"), value: 0, help: __("For drift, lisenser og annet som faktureres likt hver måned.") });
	repeat.el.addClass("is-wide");
	const repeat_billing = field({ type: "select", name: "repeat_billing", label: __("Fakturaen gjelder"), options: REPEAT_BILLING(), value: "Advance" });
	const repeat_note = $(`<p class="enk-section-text is-wide" aria-live="polite"></p>`);
	const repeat_section = advanced({ title: __("Gjenta hver måned"), open: Boolean(edit?.recurring) || app.query().get("gjenta") === "1" });
	if (edit?.recurring) {
		const label = edit.recurring.period ? month_label(edit.recurring.period) : "";
		const text = edit.recurring.first
			? __("Kladden er første måned, {1}, i den faste fakturaen «{0}». Linjer og pris her gjelder bare denne fakturaen. Flytter du fakturadatoen til en annen måned før neste måned er laget, starter den faste fakturaen den måneden.", [edit.recurring.title, label])
			: __("Kladden er laget fra den faste fakturaen «{0}» for {1}. Endringer her gjelder bare denne fakturaen.", [edit.recurring.title, label]);
		repeat_section.body.append($(`<p class="enk-section-text is-wide"></p>`).text(text),
			$(`<div class="is-wide"><button type="button" class="btn btn-default btn-sm">${esc(__("Åpne den faste fakturaen"))}</button></div>`).on("click", "button", () => app.go(["salg", "faste", edit.recurring.name])));
	} else {
		repeat_section.body.append(repeat.el, repeat_billing.el, repeat_note);
		if (app.query().get("gjenta") === "1") repeat.set(1);
	}

	// Avansert: betaling, referanse og prosjekt
	const payment = field({ type: "select", name: "payment_method", label: __("Betaling"), options: PAYMENT(), value: edit?.payment_method || "Unpaid", help: __("Velg «Betalt med ...» for kontantsalg. Betalingen bokføres sammen med fakturaen. Bare i NOK.") });
	payment.el.addClass("is-wide");
	const reference = field({ name: "customer_reference", label: __("Kundens referanse"), value: edit?.customer_reference || "", help: __("Bestillingsnummer eller kontaktperson hos kunden, hvis de har bedt om det.") });
	const project = field({ type: "link", name: "project", label: __("Prosjekt"), doctype: "Project", filters: () => ({ company, status: ["!=", "Cancelled"] }), value: edit?.project || "", help: __("Valgfritt. Knytter fakturaen til et prosjekt.") });
	const other_section = advanced({ title: __("Betaling, referanse og prosjekt"), open: Boolean(edit && (edit.payment_method !== "Unpaid" || edit.customer_reference || edit.project)) });
	other_section.body.append(payment.el, reference.el, project.el);
	// Ny faktura: foreslå kundens referanse fra forrige faktura. Den er påkrevd i EHF.
	customer.onchange((value) => {
		if (!value || edit || reference.get()) return;
		frappe.call({ method: "enk_norge.parties.last_reference", args: { customer: value } }).then((response) => {
			if (response.message && customer.get() === value && !reference.get()) reference.set(response.message);
		});
	});

	root.append(who.el, dates.el, lines_section.el, repeat_section.el, tax_section.el, defer_section.el, other_section.el, bar.el);

	function refresh() {
		const treatment_value = tax.treatment.get();
		const export_sale = treatment_value === "Export services";
		fx_box.prop("hidden", !export_sale);
		lines.set_context({ rate: treatment_rate(treatment_value), currency: export_sale ? fx.values().currency : "NOK" });
		for (const item of [start, end, source]) item.show(Boolean(defer.get()));
		const unpaid = payment.get() === "Unpaid";
		due.show(unpaid);
		buttons.el.prop("hidden", !unpaid);
		const repeating = Boolean(repeat.get()) && !edit?.recurring;
		repeat_billing.show(repeating);
		repeat_note.prop("hidden", !repeating);
		const date = posting.get();
		if (repeating && date) {
			const advance = repeat_billing.get() === "Advance";
			const day = Math.min(Number(date.slice(8, 10)), 28);
			// Neste periode lages på samme dag måneden etter. Etterskudd gjelder måneden før.
			repeat_note.text(__("Denne fakturaen gjelder {0}. Kladden for {1} lages {2}, og du kontrollerer og sender den selv.", [
				month_label(date, advance ? 0 : -1),
				month_label(date, advance ? 1 : 0),
				user_date(month_day(date, 1, day)),
			]));
		}
	}
	for (const item of [tax.treatment, defer, payment, repeat, repeat_billing, posting, ...fx.fields]) item.onchange(refresh);
	refresh();
	if (edit?.customer) customer.set(edit.customer);
	has_projects(company).then((found) => project.show(found));
	app.add_quick_search();

	async function save() {
		if (busy) return;
		const export_sale = tax.treatment.get() === "Export services";
		const subscription = Boolean(defer.get());
		const fields = [customer, posting, delivery, due, tax.treatment, tax.reason, reference, project, start, end, source, payment, ...(export_sale ? fx.fields : [])];
		if (!check_fields(fields)) return;
		if (!address) {
			customer.set_error(__("Kunden mangler fakturaadresse. Legg den til under Kontakter."));
			customer.focus();
			return;
		}
		if (due.visible() && due.get() < posting.get()) {
			due.set_error(__("Forfallsdatoen kan ikke være før fakturadatoen."));
			due.focus();
			return;
		}
		if (export_sale && !check_currency(fx, posting.get(), true, __("Valutasalg"))) {
			tax_section.open();
			return;
		}
		const currency = export_sale ? fx.values() : { currency: "NOK" };
		if (payment.get() !== "Unpaid" && currency.currency !== "NOK") {
			payment.set_error(__("Betaling ved salg krever beløp i NOK. Velg «Ikke betalt ennå» og registrer betalingen etterpå."));
			other_section.open();
			payment.focus();
			return;
		}
		let subscription_values = {};
		if (subscription) {
			if (posting.get() > start.get()) {
				start.set_error(__("Fakturadatoen må være før eller på tjenestestart."));
				start.focus();
				return;
			}
			if (end.get() < start.get()) {
				end.set_error(__("Tjenesteslutt kan ikke være før start."));
				end.focus();
				return;
			}
			const file = await source.get();
			if (!file) {
				if (source.valid()) source.set_error(__("Last opp avtalen på nytt som privat fil."));
				return;
			}
			subscription_values = { service_start_date: start.get(), service_end_date: end.get(), subscription_source_file: file.name };
		}
		const items = lines.values();
		if (!items) return;
		const unpaid = payment.get() === "Unpaid";
		const data = {
			company,
			customer: customer.get(),
			customer_address: address.name,
			posting_date: posting.get(),
			delivery_date: delivery.get(),
			due_date: unpaid ? due.get() : posting.get(),
			items,
			tax_treatment: tax.treatment.get(),
			tax_reason: tax.treatment.get() === "Exempt" ? tax.reason.get() : "",
			customer_reference: reference.get(),
			payment_method: payment.get(),
			project: project.get() || undefined,
			...currency,
			...subscription_values,
			...(name ? { draft: name } : {}),
			...(repeat.get() && !edit?.recurring ? { recurring: { billing: repeat_billing.get() } } : {}),
		};
		busy = true;
		bar.set_busy(true);
		try {
			const response = await frappe.call({ method: "enk_norge.api.create_sale", args: { data }, freeze: true, freeze_message: __("Lagrer kladd") });
			if (!guard()) return;
			if (response.message.reused) frappe.show_alert({ message: __("Bilaget fantes allerede. Viser det eksisterende."), indicator: "blue" });
			if (response.message.recurring) frappe.show_alert({ message: __("Fast faktura er startet. Neste måned kommer som kladd du godkjenner."), indicator: "green" });
			app.open_document(response.message.doctype, response.message.name);
		} catch (error) {
			// Serveren har vist feilmeldingen.
		} finally {
			busy = false;
			bar.set_busy(false);
		}
	}
}

// Lagre en fakturalinje som produkt.
function open_product_panel(company, line, done) {
	open_panel({
		title: __("Lagre som produkt"),
		submit_label: __("Lagre produkt"),
		build(body) {
			const product_name = field({ name: "name", label: __("Navn på produktet"), required: true, value: line.description.split("\n")[0].slice(0, 140) });
			const price = field({ type: "amount", name: "price", label: __("Pris uten MVA"), required: true, value: line.unit_price });
			const grid = form_section();
			grid.body.append(product_name.el, price.el);
			body.append(grid.el);
			return {
				check: () => check_fields([product_name, price]) && (price.get() > 0 || (price.set_error(__("Prisen må være større enn null.")), false)),
				async submit(ctx) {
					const response = await frappe.call({
						method: "enk_norge.products.create_product",
						args: { data: { company, name: product_name.get(), price: price.get().toFixed(2), description: line.description } },
					});
					ctx.close();
					frappe.show_alert({ message: __("Produktet er lagret."), indicator: "green" });
					done(response.message);
				},
			};
		},
	});
}
