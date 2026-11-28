// Utstyr og saldogrupper: liste, opprett saldogruppe med kildebilag og detaljvisning.
import { call, data_table, file_field, form_page, get_list, INCOME_YEAR, note, reference_list } from "./common.js";
import { error_state, facts, page_header, route_href, section, skeleton_rows, state_block, task_list } from "../components.js";
import { field, form_footer, form_section } from "../forms.js";
import { esc, format_nok, num, user_date } from "../format.js";

const GROUPS = () => ({
	a: __("Gruppe a, kontormaskiner mv. (30 %)"),
	d: __("Gruppe d, maskiner og inventar mv. (20 %)"),
});

const group_label = (group) => GROUPS()[group] || group;

export function render_pool_list(app, header_nav) {
	const guard = app.guard();
	const company = app.company();
	app.body.append(page_header({
		title: __("Utstyr og saldogrupper"),
		actions: [{ label: __("Ny saldogruppe"), primary: true, icon: "add", onclick: () => app.go(["arsoppgjor", "utstyr", "ny"]) }],
	}), header_nav);
	app.body.append($(`<div class="enk-gap"></div>`).append(note({
		title: __("Hva er en saldogruppe?"),
		text: __("Utstyr som taper verdi over flere år, som PC og telefon, skrives av skattemessig i en saldogruppe. Du legger inn inngående saldo, kjøp og salg for året, så regnes avskrivningen ut. Utstyr du har kjøpt legger du i saldogruppe fra kjøpsbilaget."),
	})));
	const holder = $(`<div class="enk-panel">${skeleton_rows(3)}</div>`).appendTo(app.body);
	app.body.append(section(__("Avskrivning og avgang"), task_list([
		{ title: __("Lag avskrivning"), text: __("Lager en postering som kladd for årets avskrivning av utstyr. Krever at årsrapporten er bygget."), route: ["arsoppgjor", "avskrivning"] },
		{ title: __("Salg eller uttak av utstyr"), text: __("Når du har solgt utstyret eller tatt det ut av foretaket."), route: ["arsoppgjor", "avgang"] },
	])));
	const load = async () => {
		try {
			const rows = await get_list("ENK Tax Pool", {
				filters: { company, income_year: INCOME_YEAR },
				fields: ["name", "saldo_group", "opening_balance", "acquisitions", "disposal_proceeds", "depreciation_deduction", "closing_balance"],
				order_by: "saldo_group asc",
			});
			if (!guard()) return;
			holder.empty();
			if (!rows.length) {
				holder.append(state_block({
					title: __("Ingen saldogrupper for {0}", [INCOME_YEAR]),
					text: __("Opprett en saldogruppe når du har utstyr som skal skrives av."),
					action_label: __("Ny saldogruppe"),
					onaction: () => app.go(["arsoppgjor", "utstyr", "ny"]),
				}));
				return;
			}
			holder.append(data_table({
				caption: __("Saldogrupper"),
				columns: [
					{ label: __("Saldogruppe"), primary: true },
					{ label: __("Inngående saldo"), align: "end" },
					{ label: __("Kjøp i året"), align: "end" },
					{ label: __("Salg og uttak"), align: "end" },
					{ label: __("Avskrivning"), align: "end" },
					{ label: __("Utgående saldo"), align: "end" },
				],
				rows: rows.map((row) => [
					{ html: `<a href="${esc(route_href(["arsoppgjor", "utstyr", row.name]))}" data-enk-route="${esc(JSON.stringify(["arsoppgjor", "utstyr", row.name]))}">${esc(group_label(row.saldo_group))}</a>` },
					format_nok(row.opening_balance),
					format_nok(row.acquisitions),
					format_nok(row.disposal_proceeds),
					format_nok(row.depreciation_deduction),
					format_nok(row.closing_balance),
				]),
			}));
		} catch (error) {
			if (guard()) holder.empty().append(error_state(() => { holder.html(skeleton_rows(3)); load(); }));
		}
	};
	load();
}

export function render_pool_form(app) {
	const guard = app.guard();
	const company = app.company();
	const page = form_page(app, {
		title: __("Ny saldogruppe"),
		subtitle: __("Saldoen for utstyr du skriver av over flere år, for {0}.", [INCOME_YEAR]),
		back: { label: __("Utstyr og saldogrupper"), route: ["arsoppgjor", "utstyr"] },
	});
	page.html(skeleton_rows(4));
	// Hver saldogruppe finnes bare én gang per år, så vi tilbyr bare de som er ledige.
	get_list("ENK Tax Pool", { filters: { company, income_year: INCOME_YEAR }, fields: ["saldo_group"] }).then((rows) => {
		if (!guard()) return;
		page.empty();
		const taken = rows.map((row) => row.saldo_group);
		const free = Object.keys(GROUPS()).filter((key) => !taken.includes(key));
		if (!free.length) {
			page.append(state_block({
				title: __("Begge saldogruppene finnes allerede"),
				text: __("Det kan bare finnes én saldogruppe a og én d per år. Åpne en av dem hvis du vil se tallene."),
				action_label: __("Til saldogruppene"),
				onaction: () => app.go(["arsoppgjor", "utstyr"]),
			}));
			return;
		}
		draw_pool_form(app, page, company, free);
	}).catch(() => {
		if (guard()) page.empty().append(error_state(() => app.route()));
	});
}

function draw_pool_form(app, page, company, free_groups) {
	page.append(note({ text: __("Bruk dette for dokumenterte skattesaldoer i gruppe a eller d. Kjøp med kategorien «Utstyr med varig verdi» aktiveres først som utstyr. Fordel bare dokumenterte kildebilag i riktig saldogruppe.") }));

	const base = form_section({ title: __("Saldo") });
	const group = field({ type: "select", name: "saldo_group", label: __("Saldogruppe"), required: true, options: free_groups.map((value) => ({ value, label: GROUPS()[value] })), help: __("Gruppen avgjøres av hva slags utstyr det er.") });
	const opening = field({ type: "amount", name: "opening_balance", label: __("Inngående skattesaldo"), required: true, value: 0, help: __("Saldoen fra forrige års oppgjør. Er den ikke null, må du legge ved dokumentasjonen.") });
	const opening_file = file_field({ label: __("Privat vedlegg for inngående saldo"), accept: "image/*,application/pdf,.csv", help: __("Påkrevd når inngående saldo ikke er null.") });
	const acquisitions = field({ type: "amount", name: "acquisitions", label: __("Anskaffelser i året"), required: true, value: 0, help: __("Summen av kjøpene du skriver av i denne gruppen.") });
	base.body.append(group.el, opening.el, opening_file.el, acquisitions.el);

	const acq_refs = reference_list({
		kinds: [
			{ key: "Purchase Invoice", label: __("Kjøp"), filters: { company, docstatus: 1 } },
			{ key: "Journal Entry", label: __("Postering"), filters: { company, docstatus: 1 } },
		],
		amount_label: __("Beløp fra bilaget"),
		add_label: __("Legg til kildebilag"),
		empty: __("Ingen kildebilag lagt til."),
		with_doctype: true,
		prefill: true,
	});
	const acq_section = form_section({ title: __("Kildebilag for anskaffelser"), text: __("Bilagene du har kjøpt utstyret på. Beløpene må summere til anskaffelsene over.") });
	acq_section.body.append(acq_refs.el.addClass("is-wide"));

	const disposal = form_section({ title: __("Avgang og kildebilag"), text: __("Fyll ut hvis du har solgt eller tatt ut utstyr fra gruppen i året.") });
	const proceeds = field({ type: "amount", name: "disposal_proceeds", label: __("Realisasjonsvederlag"), required: true, value: 0, help: __("Det du fikk for utstyret, eller markedsverdien ved uttak.") });
	const direct = field({ type: "amount", name: "disposal_proceeds_taken_to_income", label: __("Vederlag tatt direkte til inntekt"), required: true, value: 0 });
	const disp_refs = reference_list({
		kinds: [{ key: "Journal Entry", label: __("Postering"), filters: { company, docstatus: 1 } }],
		amount_label: __("Beløp fra bilaget"),
		add_label: __("Legg til kildebilag"),
		empty: __("Ingen kildebilag lagt til."),
		with_doctype: true,
		prefill: true,
	});
	disposal.body.append(proceeds.el, direct.el, disp_refs.el.addClass("is-wide"));
	page.append(base.el, acq_section.el, disposal.el);

	const footer = form_footer({
		actions: [
			{ label: __("Avbryt"), onclick: () => app.go(["arsoppgjor", "utstyr"]) },
			{ label: __("Lagre saldogruppe"), primary: true, onclick: () => submit() },
		],
	});
	app.body.append(footer.el);

	const sums_match = (refs, total, label, item) => {
		if (Math.abs(refs.total() - total) <= 0.004) return true;
		item.set_error(__("Kildebilagene for {0} må summere til beløpet i saldogruppen.", [label]));
		return false;
	};

	const submit = async () => {
		const invalid = [group, opening, acquisitions, proceeds, direct].filter((item) => !item.valid());
		for (const item of [opening, acquisitions, proceeds, direct]) {
			if (Number.isFinite(item.get()) && item.get() < 0 && item !== opening) {
				item.set_error(__("Beløpet må være null eller positivt."));
				invalid.push(item);
			}
		}
		if (!opening_file.valid()) invalid.push(opening_file);
		else if (num(opening.get()) !== 0 && !opening_file.get()) {
			opening_file.set_error(__("Last opp dokumentasjonen av inngående saldo."));
			invalid.push(opening_file);
		}
		if (invalid.length) return invalid[0].focus();
		if (!sums_match(acq_refs, acquisitions.get(), __("anskaffelser"), acquisitions)
			|| !sums_match(disp_refs, proceeds.get(), __("realisasjonsvederlag"), proceeds)) {
			return;
		}
		footer.set_busy(true);
		try {
			const doc = {
				doctype: "ENK Tax Pool",
				company,
				income_year: INCOME_YEAR,
				saldo_group: group.get(),
				opening_balance: opening.get(),
				opening_source_file: opening_file.get()?.name || "",
				acquisitions: acquisitions.get(),
				acquisition_sources_json: JSON.stringify(acq_refs.rows()),
				disposal_proceeds: proceeds.get(),
				disposal_proceeds_taken_to_income: direct.get(),
				disposal_sources_json: JSON.stringify(disp_refs.rows()),
			};
			const saved = await call("frappe.client.insert", { doc }, { message: __("Lagrer saldogruppe") });
			frappe.show_alert({ message: __("Saldogruppen er lagret."), indicator: "green" });
			app.go(["arsoppgjor", "utstyr", saved.name]);
		} catch (error) {
			footer.set_busy(false);
		}
	};
}

export function render_pool_detail(app, name) {
	const guard = app.guard();
	app.body.append(page_header({ title: __("Saldogruppe"), back: { label: __("Utstyr og saldogrupper"), route: ["arsoppgjor", "utstyr"] } }));
	const holder = $(`<div>${skeleton_rows(4)}</div>`).appendTo(app.body);
	frappe.db.get_doc("ENK Tax Pool", name).then((pool) => {
		if (!guard()) return;
		holder.empty();
		app.body.find(".enk-header h1").text(group_label(pool.saldo_group));
		holder.append($(`<section class="enk-surface enk-pad">${facts([
			[__("Inntektsår"), String(pool.income_year)],
			[__("Inngående saldo"), format_nok(pool.opening_balance)],
			[__("Kjøp i året"), format_nok(pool.acquisitions)],
			[__("Salg og uttak"), format_nok(pool.disposal_proceeds)],
			[__("Vederlag tatt til inntekt"), format_nok(pool.disposal_proceeds_taken_to_income)],
			[__("Saldo før årsavslutning"), format_nok(pool.balance_before_year_end_adjustments)],
			[__("Avskrivning"), format_nok(pool.depreciation_deduction)],
			[__("Negativ saldo inntektsført"), format_nok(pool.negative_balance_income)],
			[__("Utgående saldo"), format_nok(pool.closing_balance)],
			pool.calculated_at ? [__("Beregnet"), user_date(String(pool.calculated_at).slice(0, 10))] : null,
		])}</section>`));
		for (const [title, json] of [[__("Kildebilag for anskaffelser"), pool.acquisition_sources_json], [__("Kildebilag for avgang"), pool.disposal_sources_json]]) {
			let rows = [];
			try {
				rows = JSON.parse(json || "[]");
			} catch (error) {
				rows = [];
			}
			if (!rows.length) continue;
			holder.append(section(title, data_table({
				caption: title,
				pair: true,
				columns: [{ label: __("Bilag"), primary: true }, { label: __("Beløp"), align: "end" }],
				rows: rows.map((row) => [`${row.doctype === "Journal Entry" ? __("Postering") : __("Kjøp")} ${row.name}`, format_nok(row.amount)]),
			})));
		}
		holder.append($(`<p class="enk-muted enk-gap-top"><a href="/desk/enk-tax-pool/${encodeURIComponent(name)}">${esc(__("Åpne i ERPNext"))}</a></p>`));
	}).catch(() => {
		if (guard()) holder.empty().append(error_state(() => app.route()));
	});
}
