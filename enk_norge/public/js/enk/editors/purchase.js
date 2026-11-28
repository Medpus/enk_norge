// Fullt kjøpsskjema: kjop/ny og kjop/<navn>/rediger. Kvitteringen først, med forhåndsvisning ved siden av feltene.
import { error_state, page_header, skeleton_rows, state_block } from "../components.js";
import { advanced, check_fields, field, form_section, upload_private } from "../forms.js";
import { esc, format_money, last_payment_method, remember_payment_method } from "../format.js";
import { check_currency, currency_fields, due_buttons, footer, form_page, today } from "./common.js";
import { open_supplier_panel } from "./party.js";

const CATEGORIES = () => [
	{ label: __("Programvare og abonnementer"), value: "software" },
	{ label: __("Utstyr, for eksempel PC, Mac eller telefon"), value: "equipment" },
	{ label: __("Annen driftskostnad"), value: "expense" },
	{ label: __("Bank- og betalingsgebyr"), value: "fees" },
];

const PAYMENT = () => [
	{ label: __("Med egne penger"), value: "Private" },
	{ label: __("Fra foretakskontoen"), value: "Bank" },
	{ label: __("Ikke betalt ennå, faktura med forfall"), value: "Unpaid" },
];

// Mottaker av kvitteringen: opplasting, forhåndsvisning av bilde eller PDF. get() gir den valgte filen.
function receipt_panel(existing) {
	const el = $(`<section class="enk-receipt" aria-label="${esc(__("Kvittering"))}">
		<h2>${__("Kvittering")}</h2>
		<label class="enk-dropzone">
			<span class="enk-dropzone-title">${__("Velg bilde eller PDF")}</span>
			<span class="enk-dropzone-text">${__("eller dra filen hit. På mobil kan du ta bilde av kvitteringen.")}</span>
			<input type="file" accept="image/*,application/pdf" aria-label="${esc(__("Velg bilde eller PDF av kvitteringen"))}">
		</label>
		<div class="enk-receipt-preview" hidden>
			<div class="enk-receipt-frame"></div>
			<div class="enk-receipt-bar"><span class="enk-receipt-name"></span><button type="button" class="btn btn-default btn-xs enk-receipt-clear">${__("Fjern")}</button></div>
		</div>
		<p class="enk-help enk-receipt-help">${__("Du kan legge ved kvitteringen senere, men kjøpet kan ikke bokføres uten den. Filen lagres privat.")}</p>
		<p class="enk-error" role="alert" hidden></p>
	</section>`);
	let file = null;
	let url = "";
	const frame = el.find(".enk-receipt-frame");
	const show = (src, type, label, owned) => {
		frame.empty();
		if (type.startsWith("image/")) frame.append($(`<img alt="${esc(__("Forhåndsvisning av kvitteringen"))}">`).attr("src", src));
		else frame.append($(`<object type="application/pdf" aria-label="${esc(__("Forhåndsvisning av PDF"))}"></object>`).attr("data", src).append(`<a href="${esc(src)}" target="_blank" rel="noopener">${esc(__("Åpne PDF-en"))}</a>`));
		el.find(".enk-receipt-name").text(label);
		el.find(".enk-receipt-clear").prop("hidden", !owned);
		el.find(".enk-receipt-preview").prop("hidden", false);
		el.find(".enk-dropzone").addClass("is-filled").find(".enk-dropzone-title").text(__("Bytt fil"));
	};
	const clear = () => {
		if (url) URL.revokeObjectURL(url);
		url = "";
		file = null;
		el.find("input").val("");
		el.find(".enk-dropzone").removeClass("is-filled").find(".enk-dropzone-title").text(__("Velg bilde eller PDF"));
		if (existing?.length) {
			const first = existing[0];
			show(first.file_url, /\.pdf$/i.test(first.file_url) ? "application/pdf" : "image/*", first.file_name || first.file_url, false);
		} else {
			el.find(".enk-receipt-preview").prop("hidden", true);
		}
	};
	const pick = (picked) => {
		el.find(".enk-error").prop("hidden", true);
		if (!picked) return;
		if (!/^image\/|^application\/pdf$/.test(picked.type)) {
			el.find(".enk-error").text(__("Velg et bilde eller en PDF.")).prop("hidden", false);
			return;
		}
		if (picked.size > 10 * 1024 * 1024) {
			el.find(".enk-error").text(__("Filen er større enn 10 MB. Ta et nytt bilde eller lagre som mindre PDF.")).prop("hidden", false);
			return;
		}
		if (url) URL.revokeObjectURL(url);
		file = picked;
		url = URL.createObjectURL(picked);
		show(url, picked.type, picked.name, true);
	};
	el.find("input").on("change", (event) => pick(event.target.files?.[0]));
	el.find(".enk-receipt-clear").on("click", clear);
	const zone = el.find(".enk-dropzone");
	zone.on("dragover", (event) => {
		event.preventDefault();
		zone.addClass("is-over");
	}).on("dragleave drop", () => zone.removeClass("is-over")).on("drop", (event) => {
		event.preventDefault();
		pick(event.originalEvent.dataTransfer?.files?.[0]);
	});
	clear();
	return { el, get: () => file };
}

export async function render_purchase_form(app, name = null) {
	const guard = app.guard();
	const company = app.company();
	const back = name ? { label: __("Tilbake til kjøpet"), route: ["bilag", "Purchase Invoice", name] } : { label: __("Kjøp"), route: ["kjop"] };
	const title = name ? __("Rediger kjøp {0}", [name]) : __("Nytt kjøp eller utgift");
	app.body.empty().append(page_header({ title, back }), `<div class="enk-skeleton-page">${skeleton_rows(5)}</div>`);
	let dash;
	let doc = null;
	try {
		[dash, doc] = await Promise.all([
			app.load_dashboard(),
			name ? frappe.call({ method: "enk_norge.documents.get_document", args: { doctype: "Purchase Invoice", name } }).then((response) => response.message) : null,
		]);
	} catch (error) {
		if (guard()) app.body.empty().append(page_header({ title, back }), error_state(() => app.route(), __("Kunne ikke hente kjøpet. Prøv igjen.")));
		return;
	}
	if (!guard()) return;
	if (doc && (doc.docstatus !== 0 || !doc.edit)) {
		app.body.empty().append(page_header({ title, back }), state_block({ title: __("Kladden kan ikke redigeres her"), text: __("Bare kladder du har laget selv kan endres."), action_label: back.label, onaction: () => app.go(back.route) }));
		return;
	}
	const edit = doc?.edit || null;
	// Fra banklinjen: kjop/ny?dato=...&belop=...&tekst=... fyller ut et nytt skjema.
	const prefill = edit ? new URLSearchParams() : app.query();
	const registered = Boolean(dash.vat_registered);
	const root = form_page(app, { title, back, wide: true });
	let busy = false;
	let foreign = false;

	const receipt = receipt_panel(doc?.attachments || []);
	const fields_col = $(`<div class="enk-purchase-fields"></div>`);
	root.append($(`<div class="enk-purchase-grid"></div>`).append(receipt.el, fields_col));
	const bar = footer(app, { cancel_route: back.route, save_label: __("Lagre kladd"), onsave: () => save() });
	root.append(bar.el);

	// Leverandør
	const supplier = field({
		type: "link", name: "supplier", label: __("Leverandør"), required: true, doctype: "Supplier",
		on_new: (text, done) => open_supplier_panel((created) => done(created.supplier), null, text ? { supplier_name: text } : null),
	});
	supplier.el.addClass("is-wide");
	const supplier_note = $(`<p class="enk-address is-wide" aria-live="polite"></p>`);
	let current_supplier = "";
	const load_supplier = async (value) => {
		current_supplier = value;
		foreign = false;
		supplier_note.text("");
		refresh();
		if (!value) return;
		const response = await frappe.db.get_value("Supplier", value, "country");
		if (current_supplier !== value) return;
		const country = response.message?.country;
		foreign = Boolean(country && country !== "Norway");
		if (foreign) supplier_note.text(__("Leverandøren holder til i {0}. Kjøpet føres som tjeneste fra utlandet, og beløpet oppgis uten norsk MVA.", [__(country)]));
		refresh();
	};
	supplier.onchange((value) => {
		if (value !== current_supplier) load_supplier(value);
	});
	const description = field({ type: "textarea", name: "description", label: __("Hva er kjøpt, og hva skal det brukes til?"), required: true, rows: 2, value: edit?.description || (prefill.get("tekst") || "").slice(0, 140), help: __("For eksempel «ChatGPT-abonnement til kundearbeid».") });
	description.el.addClass("is-wide");
	const gross = field({ type: "amount", name: "gross_amount", label: __("Totalbeløp på kvitteringen"), required: true, value: edit ? edit.gross_amount : Number(prefill.get("belop")) > 0 ? Number(prefill.get("belop")) : "", help: __("Det du faktisk betalte, med eventuell MVA.") });
	const bill_date = field({ type: "date", name: "bill_date", label: __("Dato på kvitteringen"), required: true, value: edit?.bill_date || (/^\d{4}-\d{2}-\d{2}$/.test(prefill.get("dato") || "") ? prefill.get("dato") : today()) });
	const bill_no = field({ name: "bill_no", label: __("Kvitterings- eller fakturanummer"), required: true, value: edit?.bill_no || "", help: __("Står på kvitteringen. Brukes til å stoppe dobbeltregistrering.") });
	const category = field({ type: "select", name: "category", label: __("Type kjøp"), options: CATEGORIES(), value: edit?.category || "software" });
	const life = field({ type: "amount", name: "expected_life_months", label: __("Hvor mange måneder regner du med å bruke det?"), required: true, value: edit?.expected_life_months || 36, help: __("Utstyr til 30 000 kr eller mer som varer minst tre år, aktiveres og avskrives automatisk.") });
	life.el.addClass("is-wide");
	const payment = field({ type: "select", name: "payment_method", label: __("Hvordan ble det betalt?"), options: PAYMENT(), value: edit?.payment_method || (["Bank", "Private", "Unpaid"].includes(prefill.get("betaling")) ? prefill.get("betaling") : last_payment_method()), help: __("Betalingen registreres på kvitteringsdatoen når du bokfører kjøpet.") });
	const due = field({ type: "date", name: "due_date", label: __("Forfallsdato"), required: true, value: doc?.due_date || "" });
	const due_help = due_buttons(due, () => bill_date.get());
	due.el.find(".enk-field-control").after(due_help.el);
	if (doc?.due_date) due_help.from_dates(bill_date.get(), doc.due_date);
	else due_help.apply();
	bill_date.onchange(() => due_help.apply());

	const vat_rate = field({
		type: "select", name: "vat_rate", label: __("MVA-sats på kvitteringen"), value: edit?.vat_rate || (registered ? "25" : "0"),
		options: [{ label: "25 %", value: "25" }, { label: "15 %", value: "15" }, { label: "12 %", value: "12" }, { label: __("Ingen MVA"), value: "0" }],
	});
	const vat_reason = field({ type: "textarea", name: "tax_reason", label: __("Hvorfor er det ingen MVA?"), required: true, rows: 2, value: edit?.tax_reason || "", help: __("For eksempel unntatt ytelse eller leverandør som ikke er MVA-registrert.") });
	vat_reason.el.addClass("is-wide");

	// Utenlandsk valuta
	const fx = currency_fields(edit || {});
	const fx_box = $(`<div class="is-wide"><h3 class="enk-subtitle-h">${esc(__("Betalt i utenlandsk valuta"))}</h3><div class="enk-form-grid"></div></div>`);
	fx_box.find(".enk-form-grid").append(...fx.fields.map((item) => item.el));

	const main = form_section();
	main.body.append(supplier.el, supplier_note, description.el, gross.el, bill_date.el, bill_no.el, category.el, life.el, payment.el, due.el, vat_rate.el, vat_reason.el, fx_box);

	// Avansert: privat bruk og fradrag
	const business = field({ type: "amount", name: "business_fraction_percent", label: __("Hvor mye brukes i næringen (%)"), required: true, value: edit ? edit.business_fraction_percent : 100, help: __("Resten føres som privat uttak.") });
	const deductible = field({ type: "amount", name: "deductible_fraction_percent", label: __("Fradragsberettiget MVA (%)"), required: true, value: edit ? edit.deductible_fraction_percent : 100, help: __("Kan ikke være høyere enn næringsandelen.") });
	const tax_part = field({ type: "amount", name: "tax_deductible_fraction_percent", label: __("Skattemessig fradrag av næringsdelen (%)"), required: true, value: edit ? edit.tax_deductible_fraction_percent : 100, help: __("Normalt 100. Lavere bare når deler av kostnaden ikke gir fradrag, for eksempel representasjon.") });
	const tax_reason = field({ type: "textarea", name: "tax_adjustment_reason", label: __("Begrunnelse for redusert fradrag"), required: true, rows: 2, value: edit?.tax_adjustment_reason || "" });
	const private_use = advanced({
		title: __("Brukes også privat eller gir ikke fullt fradrag"),
		open: Boolean(edit && (Number(edit.business_fraction_percent) !== 100 || Number(edit.deductible_fraction_percent) !== 100 || Number(edit.tax_deductible_fraction_percent) !== 100)),
	});
	private_use.body.append(business.el, deductible.el, tax_part.el, tax_reason.el);

	const summary = $(`<dl class="enk-cost-summary" aria-live="polite" hidden></dl>`);
	fields_col.append(main.el, private_use.el, summary);

	function percent(item) {
		const value = item.get();
		return value === null || Number.isNaN(value) ? NaN : value / 100;
	}

	function recalc() {
		const total = gross.get();
		const rate = registered && !foreign ? Number(vat_rate.get()) : 0;
		const biz = percent(business);
		const fraction = registered ? percent(deductible) : biz;
		if (!(total > 0) || !(biz > 0 && biz <= 1) || Number.isNaN(fraction)) {
			summary.prop("hidden", true);
			bar.set_note("");
			return;
		}
		const money = (value) => esc(format_money(value, foreign ? (fx.values().currency || "NOK") : "NOK"));
		const net = total / (1 + rate / 100);
		const vat = registered ? (total - net) * fraction : 0;
		const private_part = total * (1 - biz);
		const cost = total - private_part - vat;
		summary.html([
			[__("Beløp på kvitteringen"), total],
			vat > 0.004 && [__("MVA-fradrag"), vat],
			private_part > 0.004 && [__("Privat uttak"), private_part],
			[__("Føres som kostnad"), cost, true],
		].filter(Boolean).map(([label, value, strong]) => `<div class="${strong ? "is-total" : ""}"><dt>${esc(label)}</dt><dd>${money(value)}</dd></div>`).join("")).prop("hidden", false);
		bar.set_note(__("Føres som kostnad {0}", [format_money(cost, foreign ? (fx.values().currency || "NOK") : "NOK")]));
	}

	function refresh() {
		life.show(category.get() === "equipment");
		const unpaid = payment.get() === "Unpaid";
		due.show(unpaid);
		due_help.el.prop("hidden", !unpaid);
		vat_rate.show(registered && !foreign);
		vat_reason.show(registered && !foreign && vat_rate.get() === "0");
		fx_box.prop("hidden", !foreign);
		deductible.show(registered);
		const reduced = tax_part.get();
		tax_reason.show(reduced !== null && !Number.isNaN(reduced) && reduced < 100);
		recalc();
	}
	for (const item of [category, payment, vat_rate, business, deductible, tax_part, gross, ...fx.fields]) item.onchange(refresh);
	refresh();
	if (edit?.supplier) supplier.set(edit.supplier);
	app.add_quick_search();

	async function save() {
		if (busy) return;
		const fields = [supplier, description, gross, bill_date, bill_no, category, life, payment, due, vat_rate, vat_reason, business, deductible, tax_part, tax_reason, ...(foreign ? fx.fields : [])];
		if (!check_fields(fields)) return;
		if (foreign && !check_currency(fx, bill_date.get(), true, __("Valutakjøp"))) return;
		const currency = foreign ? fx.values() : { currency: "NOK" };
		if (payment.get() !== "Unpaid" && currency.currency !== "NOK") {
			payment.set_error(__("Betaling ved bokføring krever beløp i NOK. Velg «Ikke betalt ennå» og registrer betalingen etterpå."));
			payment.focus();
			return;
		}
		const biz = percent(business);
		const fraction = registered ? percent(deductible) : biz;
		const reduced = percent(tax_part);
		const fail = (item, text) => {
			item.set_error(text);
			private_use.open();
			item.focus();
		};
		if (!(biz > 0 && biz <= 1)) return fail(business, __("Oppgi en næringsandel fra 1 til 100 prosent."));
		if (registered && !(fraction >= 0 && fraction <= biz)) return fail(deductible, __("MVA-andelen kan ikke være høyere enn næringsandelen."));
		if (!(reduced >= 0 && reduced <= 1)) return fail(tax_part, __("Fradragsandelen må være fra 0 til 100 prosent."));
		const method = payment.get();
		remember_payment_method(method);
		const data = {
			company,
			supplier: supplier.get(),
			description: description.get(),
			category: category.get(),
			gross_amount: gross.get().toFixed(2),
			bill_date: bill_date.get(),
			bill_no: bill_no.get(),
			payment_method: method,
			vat_rate: registered && !foreign ? vat_rate.get() : "0",
			tax_reason: registered && !foreign && vat_rate.get() === "0" ? vat_reason.get() : "",
			business_fraction: Number(biz.toFixed(4)),
			deductible_fraction: Number(fraction.toFixed(4)),
			tax_deductible_fraction: Number(reduced.toFixed(4)),
			tax_adjustment_reason: reduced < 1 ? tax_reason.get() : "",
			foreign_service: foreign ? 1 : 0,
			...(category.get() === "equipment" ? { expected_life_months: Math.round(life.get()) } : {}),
			...(method === "Unpaid" ? { due_date: due.get() } : {}),
			...currency,
			...(name ? { draft: name } : {}),
		};
		busy = true;
		bar.set_busy(true);
		try {
			const response = await frappe.call({ method: "enk_norge.api.create_purchase", args: { data }, freeze: true, freeze_message: __("Lagrer kladd") });
			const created = response.message;
			const picked = receipt.get();
			if (picked) {
				try {
					await upload_private(picked, created.doctype, created.name);
				} catch (error) {
					frappe.show_alert({ message: __("Kladden er lagret, men kvitteringen ble ikke lastet opp. Legg den ved fra bilaget."), indicator: "orange" });
				}
			}
			if (!guard()) return;
			if (created.reused) frappe.show_alert({ message: __("Bilaget fantes allerede. Viser det eksisterende."), indicator: "blue" });
			app.open_document(created.doctype, created.name);
		} catch (error) {
			// Serveren har vist feilmeldingen.
		} finally {
			busy = false;
			bar.set_busy(false);
		}
	}
}
