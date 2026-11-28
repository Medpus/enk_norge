// Avskrivning og salg eller uttak av utstyr. Begge gir en postering som kladd.
import { call, file_field, form_page, INCOME_YEAR, note } from "./common.js";
import { field, form_footer, form_section } from "../forms.js";
import { esc } from "../format.js";

export function render_depreciation(app) {
	const company = app.company();
	const page = form_page(app, {
		title: __("Lag avskrivning"),
		subtitle: __("Postering for årets avskrivning av utstyr, for {0}.", [INCOME_YEAR]),
		back: { label: __("Utstyr og saldogrupper"), route: ["arsoppgjor", "utstyr"] },
	});
	page.append(
		note({
			title: __("Slik virker det"),
			text: __("Appen sammenligner den skattemessige avskrivningen i årsrapporten med det som allerede er bokført, og lager en postering for differansen. Posteringen blir en kladd. Du kontrollerer den og bokfører fra bilaget. Bygg årsrapporten på nytt etterpå."),
		}),
		note({ tone: "warn", text: __("Krever en årsrapport som ikke er levert. Lag den først hvis du ikke har gjort det.") }),
	);
	const actions = $(`<div class="enk-inline-actions enk-gap-top">
		<button type="button" class="btn btn-primary">${esc(__("Lag avskrivning"))}</button>
		<a class="btn btn-default" href="/desk/enk-norge/arsoppgjor/rapport" data-enk-route='${esc(JSON.stringify(["arsoppgjor", "rapport"]))}'>${esc(__("Til årsrapporten"))}</a>
	</div>`);
	actions.find("button").on("click", async (event) => {
		const button = $(event.currentTarget).prop("disabled", true);
		try {
			const doc = await call("enk_norge.year_end.create_depreciation_journal_entry_draft", { company, income_year: INCOME_YEAR }, { message: __("Lager utkast") });
			app.open_document(doc.doctype, doc.name);
		} catch (error) {
			button.prop("disabled", false);
		}
	});
	page.append(actions);
}

export function render_disposal(app) {
	const company = app.company();
	const page = form_page(app, {
		title: __("Salg eller uttak av utstyr"),
		subtitle: __("Når utstyret er solgt eller tatt ut av foretaket."),
		back: { label: __("Utstyr og saldogrupper"), route: ["arsoppgjor", "utstyr"] },
	});
	page.append(note({
		title: __("Begrenset til dokumenterte tilfeller"),
		text: __("Gjelder allerede betalt og dokumentert salg, eller uttak, før MVA-registrering. Dette er ikke fakturering. Salg krever et komplett salgsbilag fra kjøperen, og uttak krever dokumentert markedsverdi. Du får en postering som kladd."),
	}));
	const section_el = form_section({ title: __("Salget eller uttaket") });
	const kind = field({ type: "select", name: "disposition", label: __("Type"), required: true, options: [{ value: "Sale", label: __("Salg") }, { value: "Withdrawal", label: __("Uttak til privat bruk") }] });
	const date = field({ type: "date", name: "posting_date", label: __("Dato"), required: true, value: frappe.datetime.get_today() });
	const proceeds = field({ type: "amount", name: "proceeds", label: __("Vederlag eller markedsverdi (NOK)"), required: true, help: __("Det du fikk for utstyret. Ved uttak er det dokumentert markedsverdi.") });
	const carrying = field({ type: "amount", name: "carrying_amount", label: __("Dokumentert bokført verdi (NOK)"), required: true, help: __("Verdien utstyret sto til i regnskapet.") });
	const direct = field({ type: "amount", name: "direct_income", label: __("Vederlag tatt direkte til inntekt (NOK)"), required: true, value: 0, help: __("Null i de fleste tilfeller.") });
	const description = field({ type: "textarea", name: "description", label: __("Hva er solgt eller tatt ut?"), required: true, rows: 2, placeholder: __("For eksempel «Brukt bærbar PC»") });
	const file = file_field({ label: __("Privat kildebilag"), required: true, accept: "image/*,application/pdf", help: __("Salgsbilaget eller dokumentasjonen av markedsverdien. Lagres privat.") });
	description.el.addClass("is-wide");
	file.el.addClass("is-wide");
	section_el.body.append(kind.el, date.el, proceeds.el, carrying.el, direct.el, description.el, file.el);
	page.append(section_el.el);

	const footer = form_footer({
		actions: [
			{ label: __("Avbryt"), onclick: () => app.go(["arsoppgjor", "utstyr"]) },
			{ label: __("Lag journalutkast"), primary: true, onclick: () => submit() },
		],
	});
	app.body.append(footer.el);

	const submit = async () => {
		const invalid = [kind, date, proceeds, carrying, direct, description, file].filter((item) => !item.valid());
		if (!invalid.length) {
			const [p, c, d] = [proceeds.get(), carrying.get(), direct.get()];
			if (!(p > 0) || !(c >= 0) || !(d >= 0) || d > p) {
				proceeds.set_error(__("Kontroller vederlag, bokført verdi og direkte inntekt."));
				invalid.push(proceeds);
			}
		}
		if (invalid.length) return invalid[0].focus();
		footer.set_busy(true);
		try {
			const doc = await call("enk_norge.year_end.create_asset_disposal_journal_entry_draft", {
				company,
				disposition: kind.get(),
				posting_date: date.get(),
				proceeds: proceeds.get().toFixed(2),
				carrying_amount: carrying.get().toFixed(2),
				direct_income: direct.get().toFixed(2),
				description: description.get(),
				private_source_file: file.get().name,
			}, { message: __("Lager utkast") });
			frappe.show_alert({ message: __("Kladden er laget. Kontroller og bokfør."), indicator: "blue" });
			app.open_document(doc.doctype, doc.name);
		} catch (error) {
			footer.set_busy(false);
		}
	};
}
