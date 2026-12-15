// Produkter: varer og tjenester du selger ofte. Velges i tilbud og fyller beskrivelse og pris.
import { error_state, page_header, search_box, skeleton_rows, state_block } from "../components.js";
import { field, form_footer, form_section } from "../forms.js";
import { esc, format_nok, num } from "../format.js";
import { call, data_table, pill } from "../lists.js";

// Kilde til hurtigsøket. Treff åpner produktet.
export function product_search(app) {
	return {
		key: "products",
		label: __("Produkter"),
		search: async (text) => {
			const rows = await call("enk_norge.products.list_products", { company: app.company(), search: text });
			return rows.slice(0, 5).map((row) => ({
				title: row.name,
				text: row.interval === "Month" ? __("{0} per måned", [format_nok(num(row.price))]) : `${format_nok(num(row.price))} / ${row.unit_label}`,
				route: ["produkter", row.item_code, "rediger"],
			}));
		},
	};
}

// parts: ["produkter"], ["produkter", "ny"] eller ["produkter", kode, "rediger"].
export function render_products(app, parts = ["produkter"]) {
	if (parts[1] === "ny") return render_product_form(app, "");
	if (parts[1] && parts[2] === "rediger") return render_product_form(app, parts[1]);
	return render_product_list(app);
}

function render_product_list(app) {
	const guard = app.guard();
	const company = app.company();
	const query = app.query();
	const state = { search: query.get("sok") || "", disabled: false };
	const new_product = () => app.go(["produkter", "ny"]);
	app.body.append(page_header({
		title: __("Produkter"),
		subtitle: __("Tjenester og varer du selger ofte. Velg dem i tilbud, så fylles beskrivelse og pris ut for deg."),
		actions: [{ label: __("Nytt produkt"), primary: true, icon: "add", onclick: new_product }],
	}));
	const search = search_box({ placeholder: __("Søk i produkter"), value: state.search, onsearch: (value) => { state.search = value; load(); } });
	const show_disabled = field({ type: "check", name: "disabled", label: __("Vis deaktiverte"), onchange: (value) => { state.disabled = Boolean(value); load(); } });
	const panel = $(`<div class="enk-panel"></div>`);
	app.body.append($(`<div class="enk-toolbar enk-toolbar-plain"></div>`).append(search, show_disabled.el), panel);
	let token = 0;
	const load = () => {
		const mine = ++token;
		panel.html(skeleton_rows(5));
		call("enk_norge.products.list_products", { company, search: state.search || undefined, include_disabled: state.disabled ? 1 : 0 }).then((rows) => {
			if (mine !== token || !guard()) return;
			panel.empty();
			if (!rows.length) {
				panel.append(state.search
					? state_block({ title: __("Ingen treff"), text: __("Prøv et annet søk.") })
					: state_block({ title: __("Ingen produkter ennå"), text: __("Legg inn en tjeneste eller vare med navn og pris. Da kan du velge den når du lager tilbud, i stedet for å skrive den inn hver gang."), action_label: __("Nytt produkt"), onaction: new_product }));
				return;
			}
			panel.append(data_table({
				label: __("Produkter"),
				columns: [
					{ label: __("Navn"), role: "title", width: "minmax(0, 1.2fr)", render: (row) => `<strong>${esc(row.name)}</strong>` },
					{ label: __("Beskrivelse"), width: "minmax(0, 1.6fr)", render: (row) => `<span class="enk-muted enk-clip">${esc(row.description === row.name ? "" : row.description)}</span>` },
					{ label: __("Enhet"), width: "70px", render: (row) => `<span class="enk-muted">${esc(row.unit_label)}</span>` },
					{ label: __("Pris"), role: "amount", align: "right", width: "140px", render: (row) => esc(row.interval === "Month" ? __("{0} / mnd", [format_nok(num(row.price))]) : format_nok(num(row.price))) },
					// Statuskolonnen tas bare med når en rad faktisk er deaktivert, ellers står den tom til høyre.
					...(rows.some((row) => row.disabled) ? [{ label: "", role: "status", width: "100px", render: (row) => (row.disabled ? pill(__("Deaktivert"), "gray") : "") }] : []),
				],
				rows,
				meta: (row) => `${row.interval === "Month" ? __("hver måned") : `${__("per")} ${row.unit_label}`}${row.description && row.description !== row.name ? ` · ${row.description}` : ""}`,
				link: (row) => ({ route: ["produkter", row.item_code, "rediger"] }),
			}));
		}).catch(() => {
			if (mine === token && guard()) panel.empty().append(error_state(load));
		});
	};
	load();
}

async function render_product_form(app, code) {
	const guard = app.guard();
	const back = { label: __("Produkter"), route: ["produkter"] };
	app.body.append(page_header({ title: code ? __("Rediger produkt") : __("Nytt produkt"), back }), `<div class="enk-skeleton-page">${skeleton_rows(3)}</div>`);
	let units;
	let product = null;
	try {
		units = await call("enk_norge.products.list_units");
		if (code) {
			const rows = await call("enk_norge.products.list_products", { company: app.company(), include_disabled: 1 });
			product = rows.find((row) => row.item_code === code);
			if (!product) throw new Error("missing");
		}
	} catch (error) {
		if (!guard()) return;
		app.body.empty().append(
			page_header({ title: __("Fant ikke produktet"), back }),
			state_block({ title: __("Fant ikke produktet"), text: __("Det kan være at du mangler tilgang."), action_label: back.label, onaction: () => app.go(back.route) }),
		);
		return;
	}
	if (!guard()) return;
	const toggle = product && {
		label: product.disabled ? __("Aktiver") : __("Deaktiver"),
		onclick: () => call("enk_norge.products.set_product_active", { item_code: code, active: product.disabled ? 1 : 0 }, { post: true, freeze: true }).then(() => {
			frappe.show_alert({ message: product.disabled ? __("Produktet er aktivt igjen.") : __("Produktet er deaktivert. Det vises ikke i nye tilbud."), indicator: "green" });
			app.go(back.route);
		}).catch(() => {}),
	};
	app.body.empty().append(page_header({ title: code ? product.name : __("Nytt produkt"), subtitle: product?.disabled ? __("Deaktivert") : "", back, actions: [toggle] }));
	app.add_quick_search();
	const name = field({ type: "text", name: "name", label: __("Navn"), required: true, value: product?.name || "", placeholder: __("For eksempel Konsulenttime") });
	const price = field({ type: "amount", name: "price", label: __("Pris uten MVA"), value: product ? num(product.price) : "", help: __("Prisen som settes inn når du velger produktet. Du kan endre den på hver linje.") });
	const unit = field({ type: "select", name: "unit", label: __("Enhet"), options: units.map((item) => ({ value: item.unit, label: item.label })), value: product?.unit || "Nos" });
	const description = field({ type: "textarea", name: "description", label: __("Beskrivelse"), value: product && product.description !== product.name ? product.description : "", rows: 3, help: __("Valgfritt. Teksten som settes inn på linjen. Tom beskrivelse gir navnet.") });
	const interval = field({
		type: "select", name: "interval", label: __("Faktureres"), value: product?.interval || "",
		options: [{ value: "", label: __("Ved behov") }, { value: "Month", label: __("Hver måned, pris per måned") }],
		help: __("Hver måned: fakturaen blir en fast faktura når du velger produktet, for eksempel drift."),
	});
	const form = form_section({ title: __("Produkt") });
	form.body.append(name.el.addClass("is-wide"), price.el, unit.el, interval.el, description.el.addClass("is-wide"));
	const footer = form_footer({
		actions: [
			{ label: __("Avbryt"), onclick: () => app.go(back.route) },
			{ label: code ? __("Lagre endringer") : __("Lagre produkt"), primary: true, onclick: () => save() },
		],
	});
	app.body.append(form.el, footer.el);
	const save = async () => {
		if ([name.valid(), price.valid()].includes(false)) return;
		const amount = price.get();
		if (amount !== null && amount < 0) {
			price.set_error(__("Prisen kan ikke være negativ."));
			return;
		}
		footer.set_busy(true);
		const data = { name: name.get(), price: amount === null ? "" : amount.toFixed(2), unit: unit.get(), interval: interval.get(), description: description.get() };
		try {
			const saved = code
				? await call("enk_norge.products.update_product", { item_code: code, data }, { post: true, freeze: true })
				: await call("enk_norge.products.create_product", { data: { ...data, company: app.company() } }, { post: true, freeze: true });
			frappe.show_alert({ message: __("Produktet er lagret."), indicator: "green" });
			if (!saved?.outdated_recurring) {
				app.go(back.route);
				return;
			}
			// Prisen på faste fakturaer er det kunden har avtalt, så den endres bare når du sier ja.
			frappe.confirm(
				__("{0} faste fakturaer har en annen pris for dette produktet. Skal de få den nye prisen fra neste kladd?", [saved.outdated_recurring]),
				() => call("enk_norge.recurring.apply_product_price", { item_code: code }, { post: true, freeze: true })
					.then((result) => frappe.show_alert({ message: __("{0} faste fakturaer har fått ny pris.", [result.updated]), indicator: "green" }))
					.catch(() => {})
					.finally(() => app.go(back.route)),
				() => app.go(back.route),
			);
		} catch (error) {
			footer.set_busy(false);
		}
	};
	name.focus();
}
