// Tilbudsskjema: kunde, datoer, linjer med produktvelger og levende sum.
import { actions } from "../actions.js";
import { page_header, skeleton_rows } from "../components.js";
import { field, form_footer, form_section, InvoiceLines } from "../forms.js";
import { esc, format_nok, format_plain, num } from "../format.js";
import { call, iso_date } from "../lists.js";

const VALID_DAYS = 30;

function days_from_today(days) {
	const date = new Date();
	date.setDate(date.getDate() + days);
	return iso_date(date);
}

// name: tilbudet som redigeres, eller tom for nytt.
export async function render_quote_editor(app, name = "") {
	const guard = app.guard();
	const back = name ? { label: __("Tilbudet"), route: ["salg", "tilbud", name] } : { label: __("Tilbud"), route: ["salg", "tilbud"] };
	app.body.append(page_header({ title: name ? __("Rediger tilbud") : __("Nytt tilbud"), back }), `<div class="enk-skeleton-page">${skeleton_rows(4)}</div>`);
	let quote = null;
	let products = [];
	let dashboard;
	try {
		[dashboard, products, quote] = await Promise.all([
			app.load_dashboard(),
			call("enk_norge.products.list_products", { company: app.company() }),
			name ? call("enk_norge.quotes.get_quote", { name }) : null,
		]);
	} catch (error) {
		if (guard()) app.go(["salg", "tilbud"]);
		return;
	}
	if (!guard()) return;
	if (quote && !quote.edit) {
		frappe.show_alert({ message: __("Tilbudet kan ikke endres lenger."), indicator: "orange" });
		app.go(["salg", "tilbud", name]);
		return;
	}
	const edit = quote?.edit;
	app.body.empty().append(page_header({ title: name ? __("Rediger tilbud {0}", [name]) : __("Nytt tilbud"), back }));
	app.add_quick_search();

	const customer = field({
		type: "link", name: "customer", label: __("Kunde"), doctype: "Customer", required: true,
		on_new: (_text, done) => actions.new_customer(app, (created) => done(created.customer)),
	});
	const address_note = $(`<p class="enk-address enk-muted" aria-live="polite"></p>`);
	let address = edit?.customer_address || "";
	const show_address = async () => {
		const selected = customer.get();
		address = "";
		address_note.removeClass("text-danger").text("");
		if (!selected) return;
		const found = await call("enk_norge.parties.billing_address", { customer: selected });
		if (customer.get() !== selected) return;
		if (!found) {
			address_note.addClass("text-danger").text(__("Kunden mangler fakturaadresse. Åpne kunden under Kontakter og legg den inn."));
			return;
		}
		address = found.name;
		address_note.text([found.address_line1, [found.pincode, found.city].filter(Boolean).join(" "), found.country !== "Norway" ? found.country : ""].filter(Boolean).join(", "));
	};
	const date = field({ type: "date", name: "date", label: __("Tilbudsdato"), required: true, value: edit?.transaction_date || iso_date(new Date()) });
	const valid = field({ type: "date", name: "valid", label: __("Gyldig til"), required: true, value: edit?.valid_till || days_from_today(VALID_DAYS), help: __("Etter denne datoen vises tilbudet som utløpt.") });
	const description = field({ type: "textarea", name: "description", label: __("Om leveransen"), value: edit?.description || "", rows: 2, help: __("Valgfritt. Vises på tilbudet og tas med når det gjøres om til faktura.") });

	const top = form_section({ title: __("Kunde og datoer") });
	top.body.append(customer.el.addClass("is-wide"), address_note.addClass("is-wide"), date.el, valid.el, description.el.addClass("is-wide"));

	const lines_holder = $(`<div></div>`);
	const lines_section = form_section({ title: __("Linjer"), text: __("Skriv hva tilbudet gjelder, eller velg et produkt fra listen. Prisene er uten MVA.") });
	lines_section.body.append(lines_holder.addClass("is-wide"));
	const lines = new InvoiceLines(lines_holder, () => Boolean(dashboard.vat_registered));
	if (edit) lines.fill(edit.items);
	add_product_picker(lines, lines_holder, products);

	const footer = form_footer({
		actions: [
			{ label: __("Avbryt"), onclick: () => app.go(back.route) },
			{ label: name ? __("Lagre endringer") : __("Lagre tilbud"), primary: true, onclick: () => save() },
		],
	});
	app.body.append(top.el, lines_section.el, footer.el);

	const save = async () => {
		const checks = [customer.valid(), date.valid(), valid.valid()];
		if (checks.includes(false)) return;
		if (!address) {
			frappe.msgprint(__("Kunden mangler fakturaadresse. Åpne kunden under Kontakter og legg den inn."));
			return;
		}
		if (valid.get() < date.get()) {
			valid.set_error(__("Tilbudet kan ikke utløpe før tilbudsdatoen."));
			return;
		}
		const items = lines.values();
		if (!items) return;
		footer.set_busy(true);
		const data = {
			company: app.company(),
			customer: customer.get(),
			customer_address: address,
			transaction_date: date.get(),
			valid_till: valid.get(),
			description: description.get(),
			// En tidligere valgt avgiftsbehandling beholdes når tilbudet redigeres.
			tax_treatment: edit?.tax_treatment || "",
			tax_reason: edit?.tax_reason || "",
			items,
		};
		try {
			const saved = name
				? await call("enk_norge.quotes.update_quote", { name, data }, { post: true, freeze: true })
				: await call("enk_norge.quotes.create_quote", { data }, { post: true, freeze: true });
			frappe.show_alert({ message: __("Tilbudet er lagret."), indicator: "green" });
			app.go(["salg", "tilbud", saved.name]);
		} catch (error) {
			footer.set_busy(false);
		}
	};

	customer.onchange(() => show_address());
	if (edit) {
		customer.set(edit.customer);
	} else {
		customer.focus();
	}
}

// Legger en rad med beskrivelse og pris fra et produkt. Fyller den siste raden når den er tom.
function add_product_picker(lines, holder, products) {
	const wrap = $(`<div class="enk-product-pick"></div>`);
	if (!products.length) {
		wrap.append(`<p class="enk-muted enk-product-none">${__("Du har ingen produkter ennå. Legg dem inn under Produkter, så kan du velge dem her.")}</p>`);
	} else {
		const select = $(`<select class="form-control" aria-label="${esc(__("Legg til produkt"))}">
			<option value="">${esc(__("Legg til produkt…"))}</option>
			${products.map((product) => `<option value="${esc(product.item_code)}">${esc(product.name)} · ${esc(format_nok(num(product.price)))} / ${esc(product.unit_label)}</option>`).join("")}
		</select>`);
		select.on("change", () => {
			const product = products.find((item) => item.item_code === select.val());
			select.val("");
			if (!product) return;
			let row = lines.rows.children().last();
			if (row.find(".enk-line-desc").val().trim() || row.find(".enk-line-rate").val().trim()) {
				lines.add(false);
				row = lines.rows.children().last();
			}
			row.find(".enk-line-desc").val(product.description || product.name).trigger("input");
			row.find(".enk-line-qty").val("1");
			row.find(".enk-line-rate").val(format_plain(num(product.price)));
			lines.update();
		});
		wrap.append(select);
	}
	holder.find(".enk-lines-add").after(wrap);
}
