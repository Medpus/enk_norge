// Faste fakturaer: samme faktura hver måned. Appen lager kladden, du kontrollerer og sender.
import { actions } from "../actions.js";
import { error_state, page_header, skeleton_rows, stat_row, state_block } from "../components.js";
import { field, form_footer, form_section, InvoiceLines } from "../forms.js";
import { esc, format_nok, num, user_date } from "../format.js";
import { call, data_table, pill } from "../lists.js";
import { sales_nav } from "./quotes.js";

const BILLING = () => [
	{ value: "Advance", label: __("Denne måneden (forskudd)") },
	{ value: "Arrears", label: __("Forrige måned (etterskudd)") },
];

// Status for en faktura i historikken.
function invoice_pill(row) {
	if (row.docstatus === 0) return pill(__("Kladd"), "yellow");
	// Bokført, men ikke sendt: kunden har ikke fått den. Det er det som er viktig å se.
	if (!row.sent_at && row.status !== "Paid" && row.status !== "Credit Note Issued") return pill(__("Ikke sendt"), "orange");
	const map = { Paid: [__("Betalt"), "green"], Overdue: [__("Forfalt"), "red"], "Partly Paid": [__("Delvis betalt"), "orange"], "Credit Note Issued": [__("Kreditert"), "gray"] };
	const [label, color] = map[row.status] || [__("Ikke betalt"), "blue"];
	return pill(label, color);
}

// parts: ["salg", "faste"], ["salg", "faste", "ny", {fra}] eller ["salg", "faste", navn].
// En ny fast faktura lages i fakturaskjemaet. «ny» brukes bare for «Gjør til fast faktura» fra en faktura.
export function render_recurring(app, parts) {
	if (parts[2] === "ny" && !app.query().get("fra")) return app.go(["salg", "ny", { gjenta: "1" }]);
	if (parts[2]) return render_recurring_form(app, parts[2] === "ny" ? "" : parts[2]);
	return render_recurring_list(app);
}

function render_recurring_list(app) {
	const guard = app.guard();
	const add = () => app.go(["salg", "ny", { gjenta: "1" }]);
	app.body.append(page_header({
		title: __("Faste fakturaer"),
		subtitle: __("Fakturaer som går ut hver måned. Kladden lages automatisk, og du kontrollerer og sender den."),
		actions: [{ label: __("Ny fast faktura"), primary: true, icon: "add", onclick: add }],
	}), sales_nav("recurring"));
	const summary = $(`<div class="enk-summary" hidden></div>`).appendTo(app.body);
	const panel = $(`<div class="enk-panel">${skeleton_rows(3)}</div>`).appendTo(app.body);
	const load = () => call("enk_norge.recurring.list_recurring", { company: app.company() }).then((rows) => {
		if (!guard()) return;
		panel.empty();
		if (!rows.length) {
			summary.prop("hidden", true);
			panel.append(state_block({ title: __("Ingen faste fakturaer"), text: __("Lag en faktura og velg «Send denne fakturaen hver måned», for eksempel for drift. En faktura du allerede har sendt, kan gjøres om med «Gjør til fast faktura»."), action_label: __("Ny fast faktura"), onaction: add }));
			return;
		}
		const running = rows.filter((row) => row.active && !row.ended);
		summary.prop("hidden", false).empty().append(stat_row([
			{ label: __("Faste inntekter per måned"), value: format_nok(running.reduce((sum, row) => sum + num(row.amount), 0)) },
			{ label: __("Aktive"), value: String(running.length) },
		]));
		panel.append(data_table({
			label: __("Faste fakturaer"),
			columns: [
				{ label: __("Navn"), role: "title", width: "minmax(0, 1.3fr)", render: (row) => `<strong>${esc(row.title)}</strong>` },
				{ label: __("Kunde"), width: "minmax(0, 1fr)", render: (row) => `<span class="enk-clip">${esc(row.customer)}</span>` },
				{ label: __("Neste kladd"), width: "200px", render: (row) => (row.active && !row.ended ? esc(`${user_date(row.next_date)} · ${row.next_label}`) : "") },
				{ label: __("Per måned"), role: "amount", align: "right", width: "120px", render: (row) => esc(format_nok(num(row.amount))) },
				{ label: "", role: "status", width: "100px", render: (row) => (row.ended ? pill(__("Avsluttet"), "gray") : row.active ? pill(__("Aktiv"), "green") : pill(__("Pause"), "gray")) },
			],
			rows,
			meta: (row) => `${row.customer} · ${row.ended ? __("avsluttet") : row.active ? __("neste kladd {0}", [user_date(row.next_date)]) : __("på pause")}`,
			link: (row) => ({ route: ["salg", "faste", row.name] }),
		}));
	}).catch(() => {
		if (guard()) panel.empty().append(error_state(load));
	});
	load();
}

function month_text(iso) {
	const [year, month] = iso.split("-").map(Number);
	return new Date(year, month - 1, 1).toLocaleDateString("nb-NO", { month: "long", year: "numeric" });
}

// Fakturaene avtalen har laget, med status. Viser om hver måned faktisk er sendt og betalt.
function history_section(app, rows) {
	const section = form_section({ title: __("Fakturaer"), text: rows.length ? "" : __("Ingen fakturaer er laget ennå.") });
	if (!rows.length) return section.el;
	const holder = $(`<div class="is-wide"></div>`).appendTo(section.body);
	holder.append(data_table({
		label: __("Fakturaer fra den faste fakturaen"),
		columns: [
			{ label: __("Måned"), role: "title", width: "minmax(0, 1fr)", render: (row) => `<strong>${esc(row.label)}</strong>` },
			{ label: __("Faktura"), width: "120px", render: (row) => esc(row.docstatus === 0 ? __("Kladd") : row.name) },
			{ label: __("Dato"), width: "110px", render: (row) => esc(user_date(row.posting_date)) },
			{ label: __("Beløp"), role: "amount", align: "right", width: "120px", render: (row) => esc(format_nok(num(row.grand_total))) },
			{ label: "", role: "status", width: "110px", render: (row) => invoice_pill(row) },
		],
		rows,
		meta: (row) => `${user_date(row.posting_date)} · ${format_nok(num(row.grand_total))}`,
		link: (row) => ({ route: ["bilag", "Sales Invoice", row.name] }),
	}));
	return section.el;
}

function month_start(date = new Date()) {
	return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-01`;
}

async function render_recurring_form(app, name) {
	const guard = app.guard();
	const back = { label: __("Faste fakturaer"), route: ["salg", "faste"] };
	app.body.append(page_header({ title: name ? __("Fast faktura") : __("Ny fast faktura"), back }), `<div class="enk-skeleton-page">${skeleton_rows(4)}</div>`);
	const from = app.query().get("fra");
	let config = null;
	let dashboard;
	try {
		[dashboard, config] = await Promise.all([
			app.load_dashboard(),
			name ? call("enk_norge.recurring.get_recurring", { name }) : from ? call("enk_norge.recurring.template_from_invoice", { name: from }) : null,
		]);
	} catch (error) {
		if (guard()) app.go(back.route);
		return;
	}
	if (!guard()) return;
	const saved = Boolean(name);
	const header_actions = saved && !config.ended ? [
		{ label: __("Lag kladd nå"), onclick: () => generate() },
		{ label: config.active ? __("Sett på pause") : __("Start igjen"), onclick: () => toggle() },
	] : [];
	const status_text = () => {
		if (config.ended) return __("Avsluttet. Alle måneder til og med {0} er laget.", [month_text(config.end_period)]);
		if (!config.active) return __("På pause. Ingen kladder lages.");
		return __("Neste kladd lages {0} for {1}.", [user_date(config.next_date), config.next_label]);
	};
	app.body.empty().append(page_header({
		title: saved ? config.title : __("Ny fast faktura"),
		subtitle: saved ? status_text() : "",
		back,
		actions: header_actions,
	}));
	app.add_quick_search();

	const title = field({ name: "title", label: __("Navn"), required: true, value: config?.title || "", placeholder: __("For eksempel Drift for appen"), help: __("Står på fakturaen sammen med måneden, for eksempel «Drift for appen, januar 2027».") });
	const customer = field({ type: "link", name: "customer", label: __("Kunde"), doctype: "Customer", required: true, on_new: (_text, done) => actions.new_customer(app, (created) => done(created.customer)) });
	const address_note = $(`<p class="enk-address enk-muted" aria-live="polite"></p>`);
	let address = config?.customer_address || "";
	const reference = field({ name: "customer_reference", label: __("Kundens referanse"), value: config?.customer_reference || "", help: __("«Deres ref.» Påkrevd når fakturaen sendes som EHF.") });
	const show_address = async () => {
		const selected = customer.get();
		address_note.removeClass("text-danger").text("");
		if (!selected) return;
		const [found, last] = await Promise.all([
			call("enk_norge.parties.billing_address", { customer: selected }),
			reference.get() ? null : call("enk_norge.parties.last_reference", { customer: selected }),
		]);
		if (customer.get() !== selected) return;
		if (last && !reference.get()) reference.set(last);
		if (!found) {
			address = "";
			address_note.addClass("text-danger").text(__("Kunden mangler fakturaadresse. Åpne kunden under Kontakter og legg den inn."));
			return;
		}
		if (!(saved && selected === config.customer && address)) address = found.name;
		address_note.text([found.address_line1, [found.pincode, found.city].filter(Boolean).join(" ")].filter(Boolean).join(", "));
	};
	const top = form_section({ title: __("Faktura") });
	top.body.append(title.el.addClass("is-wide"), customer.el.addClass("is-wide"), address_note.addClass("is-wide"), reference.el);

	const billing = field({ type: "select", name: "billing", label: __("Fakturerer for"), options: BILLING(), value: config?.billing || "Advance" });
	billing.set(config?.billing || "Advance");
	const day = field({ name: "day_of_month", label: __("Kladden lages dag"), required: true, value: String(config?.day_of_month || 1), help: __("Dag i måneden, 1 til 28. Fakturadatoen blir samme dag.") });
	const due_days = field({ name: "due_days", label: __("Betalingsfrist i dager"), required: true, value: String(config?.due_days ?? 14) });
	const first = field({ type: "date", name: "first_period", label: __("Første måned"), required: true, value: config?.first_period || month_start(), help: __("Første måned som faktureres. Velg en dato i måneden.") });
	const last = field({ type: "date", name: "end_period", label: __("Siste måned"), value: config?.end_period || "", help: __("Valgfritt. Tom betyr at den løper til du avslutter den.") });
	const timing = form_section({ title: __("Når") });
	timing.body.append(billing.el, day.el, due_days.el, first.el, last.el);

	const lines_holder = $(`<div class="is-wide"></div>`);
	const lines_section = form_section({ title: __("Linjer"), text: __("Prisene er uten MVA. Skriv {periode} i en linje for å få med måneden, for eksempel «Drift {periode}».") });
	lines_section.body.append(lines_holder);
	const lines = new InvoiceLines(lines_holder, () => Boolean(dashboard.vat_registered), null, {
		products: () => call("enk_norge.products.list_products", { company: app.company() }),
	});
	if (config?.items) lines.fill(config.items);

	const footer = form_footer({
		actions: [
			{ label: __("Avbryt"), onclick: () => app.go(back.route) },
			{ label: saved ? __("Lagre endringer") : __("Lagre fast faktura"), primary: true, onclick: () => save() },
		],
		note: saved ? __("Endringer gjelder kladder som lages etterpå.") : "",
	});
	app.body.append(top.el, timing.el, lines_section.el);
	if (saved) app.body.append(history_section(app, config.history || []));
	app.body.append(footer.el);

	const save = async () => {
		const checks = [title.valid(), customer.valid(), day.valid(), due_days.valid(), first.valid(), last.valid()];
		if (checks.includes(false)) return;
		const day_value = Number(day.get());
		if (!Number.isInteger(day_value) || day_value < 1 || day_value > 28) {
			day.set_error(__("Velg en dag mellom 1 og 28."));
			return;
		}
		const due_value = Number(due_days.get());
		if (!Number.isInteger(due_value) || due_value < 0 || due_value > 120) {
			due_days.set_error(__("Betalingsfristen må være mellom 0 og 120 dager."));
			return;
		}
		if (!address) {
			frappe.msgprint(__("Kunden mangler fakturaadresse. Åpne kunden under Kontakter og legg den inn."));
			return;
		}
		const items = lines.values();
		if (!items) return;
		footer.set_busy(true);
		const data = {
			company: app.company(),
			title: title.get(),
			customer: customer.get(),
			customer_address: address,
			customer_reference: reference.get(),
			billing: billing.get(),
			day_of_month: day_value,
			due_days: due_value,
			first_period: first.get(),
			end_period: last.get() || null,
			items,
		};
		try {
			const result = await call("enk_norge.recurring.save_recurring", saved ? { name, data } : { data }, { post: true, freeze: true });
			frappe.show_alert({ message: result.ended ? __("Lagret. Den faste fakturaen er avsluttet.") : __("Lagret. Neste kladd lages {0} for {1}.", [user_date(result.next_date), result.next_label]), indicator: "green" });
			app.go(back.route);
		} catch (error) {
			footer.set_busy(false);
		}
	};
	const generate = () => frappe.confirm(
		__("Lager kladden for {0} nå. Du kontrollerer og sender den fra kladden.", [esc(config.next_label)]),
		() => call("enk_norge.recurring.generate_now", { name }, { post: true, freeze: true }).then((created) => app.open_document(created.doctype, created.name)).catch(() => {}),
	);
	const toggle = () => call("enk_norge.recurring.save_recurring", { name, data: { active: config.active ? 0 : 1 } }, { post: true, freeze: true })
		.then(() => app.route()).catch(() => {});

	customer.onchange(() => show_address());
	if (config?.customer) customer.set(config.customer);
	else title.focus();
}
