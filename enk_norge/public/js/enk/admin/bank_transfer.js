// Innskudd og uttak for eieren som egen side. Gir en postering som kladd.
import { call, form_page, note } from "./common.js";
import { field, form_footer, form_section } from "../forms.js";

const KINDS = () => [
	{ value: "Deposit", label: __("Innskudd"), text: __("Du setter penger inn på foretakets konto fra privat konto. Pengene teller som innskutt egenkapital, ikke som inntekt.") },
	{ value: "Withdrawal", label: __("Uttak"), text: __("Du tar penger ut av foretaket til deg selv. Uttak er ikke en kostnad og gir ikke fradrag.") },
	{ value: "Refund", label: __("Tilbakebetaling"), text: __("Foretaket betaler tilbake penger du tidligere har satt inn, for eksempel et innskudd du ikke lenger vil ha stående.") },
];

export function render_owner_transfer(app) {
	const company = app.company();
	const kinds = KINDS();
	const page = form_page(app, {
		title: __("Innskudd eller uttak"),
		subtitle: __("Penger mellom deg privat og foretaket."),
		back: { label: __("Bank"), route: ["bank"] },
	});
	page.append(note({ text: __("Du får en postering som kladd. Kontroller den og bokfør fra bilaget. Selve overføringen gjør du i nettbanken.") }));

	const section_el = form_section({ title: __("Overføringen") });
	const kind = field({ type: "select", name: "direction", label: __("Type"), required: true, options: kinds.map(({ value, label }) => ({ value, label })) });
	const hint = $(`<p class="enk-kind-hint enk-muted is-wide"></p>`);
	const amount = field({ type: "amount", name: "amount", label: __("Beløp (NOK)"), required: true });
	const date = field({ type: "date", name: "posting_date", label: __("Dato"), required: true, value: frappe.datetime.get_today() });
	const description = field({ type: "textarea", name: "description", label: __("Forklaring"), required: true, rows: 2, placeholder: __("For eksempel «Innskudd til drift»"), help: __("Brukes som tekst på posteringen.") });
	const reference = field({ type: "text", name: "reference", label: __("Referanse fra banken"), required: true, help: __("Transaksjons-ID eller KID fra kontoutskriften. Den hindrer at samme overføring bokføres to ganger.") });
	description.el.addClass("is-wide");
	section_el.body.append(kind.el, hint, amount.el, date.el, description.el, reference.el);
	const show_hint = () => hint.text(kinds.find((item) => item.value === kind.get())?.text || "");
	kind.onchange(show_hint);
	show_hint();
	page.append(section_el.el);

	const footer = form_footer({
		actions: [
			{ label: __("Avbryt"), onclick: () => app.go(["bank"]) },
			{ label: __("Lagre som kladd"), primary: true, onclick: () => submit() },
		],
	});
	app.body.append(footer.el);

	const submit = async () => {
		const fields = [amount, date, description, reference];
		const invalid = fields.filter((item) => !item.valid());
		if (!invalid.length && !(amount.get() > 0)) {
			amount.set_error(__("Skriv et beløp større enn null."));
			invalid.push(amount);
		}
		if (invalid.length) return invalid[0].focus();
		footer.set_busy(true);
		try {
			const doc = await call("enk_norge.banking.owner_transfer", {
				company,
				direction: kind.get(),
				amount: amount.get().toFixed(2),
				posting_date: date.get(),
				description: description.get(),
				reference: reference.get(),
			}, { message: __("Lager kladd") });
			frappe.show_alert({ message: __("Kladden er lagret. Kontroller og bokfør."), indicator: "blue" });
			app.open_document(doc.doctype, doc.name);
		} catch (error) {
			footer.set_busy(false);
		}
	};
}
