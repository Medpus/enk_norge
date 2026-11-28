// SAF-T-eksport: velg periode og last ned filen.
import { download_file, form_page, INCOME_YEAR, note } from "./common.js";
import { field, form_footer, form_section } from "../forms.js";

export function render_saft(app, header_nav) {
	const company = app.company();
	const page = form_page(app, {
		title: __("SAF-T-eksport"),
		subtitle: __("Regnskapet som standardfil for en periode."),
	});
	app.body.find(".enk-header").after(header_nav);
	page.append(note({
		title: __("Hva er SAF-T?"),
		text: __("En standardfil (XML) med regnskapsdata, som revisor, regnskapsprogram og Skatteetaten kan lese. Filen lages fra hovedboken og kontrolleres før den lastes ned. Appen sender den ikke til noen."),
	}));
	const period = form_section({ title: __("Periode") });
	const from_date = field({ type: "date", name: "from_date", label: __("Fra dato"), required: true, value: `${INCOME_YEAR}-01-01` });
	const to_date = field({ type: "date", name: "to_date", label: __("Til dato"), required: true, value: `${INCOME_YEAR}-12-31` });
	period.body.append(from_date.el, to_date.el);
	const status = $(`<p class="enk-upload-status enk-muted is-wide" role="status"></p>`);
	period.body.append(status);
	page.append(period.el);

	const footer = form_footer({ actions: [{ label: __("Last ned SAF-T"), primary: true, onclick: () => submit() }] });
	app.body.append(footer.el);

	const submit = async () => {
		const invalid = [from_date, to_date].filter((item) => !item.valid());
		if (!invalid.length && from_date.get() > to_date.get()) {
			to_date.set_error(__("Til-datoen må være etter fra-datoen."));
			invalid.push(to_date);
		}
		if (invalid.length) return invalid[0].focus();
		const query = new URLSearchParams({ company, from_date: from_date.get(), to_date: to_date.get() });
		footer.set_busy(true);
		status.text(__("Lager filen"));
		try {
			const name = await download_file(`/api/method/enk_norge.saft.export_saf_t?${query}`, `SAF-T_${from_date.get()}_${to_date.get()}.xml`);
			status.text(__("{0} er lastet ned.", [name]));
			frappe.show_alert({ message: __("SAF-T-filen er lastet ned."), indicator: "green" });
		} catch (error) {
			status.text("");
			to_date.set_error(error.message || __("Kunne ikke lage filen."));
		} finally {
			footer.set_busy(false);
		}
	};
}
