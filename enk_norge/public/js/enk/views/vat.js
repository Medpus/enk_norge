// MVA: terminer, grunnlag bygget fra regnskapet, resultat og manuell levering med kvittering.
// Appen sender ikke meldingen til Altinn. Eieren leverer selv og laster opp kvitteringen her.
import { call, data_table, get_list, INCOME_YEAR, note, upload_private } from "../admin/common.js";
import { error_state, page_header, section, skeleton_rows, state_block } from "../components.js";
import { esc, format_nok, num, user_date } from "../format.js";

const SKATTEETATEN_URL = "https://www.skatteetaten.no/bedrift-og-organisasjon/avgifter/mva/";

// Ordinær melding gjelder tomånedsterminer etter registrering. Uregistrerte rapporterer
// omvendt avgiftsplikt per kvartal. Serveren kontrollerer termin og regler uansett.
export function vat_periods(profile) {
	const today = frappe.datetime.get_today();
	const ordinary = profile.vat_registered && profile.vat_registration_date;
	const months = ordinary ? [2, 4, 6, 8, 10, 12] : [3, 6, 9, 12];
	const names = ordinary
		? [__("januar–februar"), __("mars–april"), __("mai–juni"), __("juli–august"), __("september–oktober"), __("november–desember")]
		: [__("1. kvartal"), __("2. kvartal"), __("3. kvartal"), __("4. kvartal")];
	return months.map((month, index) => {
		const end = frappe.datetime.obj_to_str(new Date(INCOME_YEAR, month, 0));
		const start = frappe.datetime.obj_to_str(new Date(INCOME_YEAR, month - (ordinary ? 2 : 3), 1));
		return { end, start, label: `${names[index]} ${INCOME_YEAR}`, report_type: ordinary ? "Ordinary" : "Reverse charge unregistered" };
	}).filter((period) => period.start <= today && (!ordinary || period.end >= profile.vat_registration_date));
}

const STATUS = () => ({
	filed: [__("Levert"), "green"],
	fix: [__("Må rettes"), "orange"],
	ready: [__("Klar til levering"), "blue"],
	none: [__("Ikke beregnet"), "gray"],
});

export function vat_status(doc) {
	if (!doc) return "none";
	if (doc.status === "Manually filed") return "filed";
	return JSON.parse(doc.reconciliation_json || "[]").length ? "fix" : "ready";
}

function pill(key) {
	const [label, color] = STATUS()[key];
	return `<span class="indicator-pill ${color} enk-status">${esc(label)}</span>`;
}

export function render_vat(app, parts) {
	const guard = app.guard();
	const company = app.company();
	const holder = $(`<div class="enk-stack"></div>`);
	app.body.append(page_header({ title: __("MVA") }), holder.html(skeleton_rows(4)));
	Promise.all([
		call("enk_norge.setup.company_profile", { company }, { freeze: false }),
		get_list("ENK VAT Return", { filters: { company }, fields: ["name", "period_end", "report_type", "status", "reconciliation_json", "revision"], order_by: "revision desc" }),
	]).then(([profile, returns]) => {
		if (!guard()) return;
		draw(app, holder, company, profile, returns, parts[1], guard);
	}).catch(() => {
		if (guard()) holder.empty().append(error_state(() => app.route()));
	});
}

function draw(app, holder, company, profile, returns, selected_end, guard) {
	const periods = vat_periods(profile);
	const ordinary = Boolean(profile.vat_registered && profile.vat_registration_date);
	const latest = (period) => returns.find((row) => row.period_end === period.end && row.report_type === period.report_type);
	holder.empty();
	app.body.find(".enk-header").replaceWith(page_header({
		title: ordinary ? __("MVA-melding") : __("Omvendt avgiftsplikt"),
		subtitle: ordinary
			? __("Melding for hver tomånedstermin etter at foretaket ble MVA-registrert.")
			: __("Foretaket er ikke MVA-registrert. Kjøper du tjenester fra utlandet for mer enn 2 000 kr i et kvartal, skal du likevel levere melding og betale MVA av dem."),
	}));
	app.add_quick_search();
	holder.append(note({
		title: __("Du leverer meldingen selv"),
		text: __("Appen regner ut tallene fra regnskapet, men sender ingenting til Skatteetaten eller Altinn. Du fyller inn tallene i Altinn og laster opp kvitteringen her, så markeres terminen som levert."),
	}));
	if (!periods.length) {
		holder.append(state_block({ title: __("Ingen termin å levere ennå"), text: __("Ingen termin i {0} er startet.", [INCOME_YEAR]) }));
		return;
	}
	const selected = periods.find((period) => period.end === selected_end) || periods[periods.length - 1];
	const toolbar = $(`<div class="enk-vat-toolbar">
		<label for="enk-vat-period">${esc(ordinary ? __("Termin") : __("Kvartal"))}</label>
		<select id="enk-vat-period" class="form-control">${periods.map((period) => `<option value="${esc(period.end)}" ${period.end === selected.end ? "selected" : ""}>${esc(`${period.label} · ${STATUS()[vat_status(latest(period))][0].toLowerCase()}`)}</option>`).join("")}</select>
		<span class="enk-muted">${esc(`${user_date(selected.start)} – ${user_date(selected.end)}`)}</span>
	</div>`);
	toolbar.find("select").on("change", (event) => app.go(["mva", event.target.value]));
	const result = $(`<div class="enk-vat-result" aria-live="polite"></div>`);
	holder.append(toolbar, result);

	const existing = latest(selected);
	if (!existing) {
		result.append(state_block({
			title: __("Ikke beregnet ennå"),
			text: __("Bygg grunnlaget fra bokførte bilag i terminen. Du kan bygge det på nytt så lenge meldingen ikke er levert."),
			action_label: __("Bygg grunnlag"),
			onaction: () => build(app, company, selected),
		}));
		return;
	}
	result.html(skeleton_rows(4));
	frappe.db.get_doc("ENK VAT Return", existing.name).then((doc) => {
		if (guard()) show_result(app, result, company, selected, doc);
	}).catch(() => {
		if (guard()) result.empty().append(error_state(() => app.route()));
	});
}

async function build(app, company, period) {
	try {
		await call("enk_norge.vat.build_vat_return", { company, period_end: period.end, report_type: period.report_type }, { message: __("Beregner") });
		app.route();
	} catch (error) {
		// Serverens melding er allerede vist.
	}
}

function show_result(app, result, company, period, doc) {
	const checks = JSON.parse(doc.reconciliation_json || "[]");
	const ordinary = period.report_type === "Ordinary";
	const filed = doc.status === "Manually filed";
	const nothing = !ordinary && !num(doc.reverse_charge_basis);
	const missing_reverse = checks.some((check) => check.includes("Omvendt MVA"));
	const rows = ordinary
		? [
			[__("Omsetning med 25 % MVA"), doc.sales_25_basis],
			[__("Omsetning med 15 % MVA"), doc.sales_15_basis],
			[__("Omsetning med 12 % MVA"), doc.sales_12_basis],
			[__("Utgående MVA"), doc.output_vat],
			[__("Tjenester solgt til utlandet"), doc.export_turnover],
			[__("Omsetning unntatt MVA"), doc.exempt_turnover],
			[__("Kjøp fra utlandet, grunnlag"), doc.reverse_charge_basis],
			[__("MVA av kjøp fra utlandet"), doc.reverse_charge_output_vat],
			[__("Fradrag for inngående MVA"), num(doc.purchase_input_vat) + num(doc.reverse_charge_input_vat)],
		]
		: [
			[__("Kjøp av tjenester fra utlandet, grunnlag"), doc.reverse_charge_basis],
			[__("MVA å betale (25 %)"), doc.reverse_charge_output_vat],
		];
	result.empty();
	const status_row = $(`<div class="enk-vat-status">${pill(vat_status(doc))}<span class="enk-muted">${esc(__("Beregnet {0}", [user_date(String(doc.prepared_at).slice(0, 10))]))}</span></div>`);
	if (!filed) {
		status_row.append($(`<button type="button" class="btn btn-default btn-sm">${esc(__("Bygg på nytt"))}</button>`).on("click", () => build(app, company, period)));
	}
	result.append(status_row);
	if (nothing) {
		result.append(note({ text: __("Kjøpene fra utlandet i kvartalet er ikke over 2 000 kr. Du trenger ikke levere melding for dette kvartalet.") }));
	}
	result.append(data_table({
		caption: __("Grunnlag for meldingen"),
		pair: true,
		columns: [{ label: __("Opplysning"), primary: true }, { label: __("Beløp"), align: "end" }],
		rows: [
			...rows.map(([label, value]) => [label, format_nok(value)]),
			{ cells: [ordinary ? __("Å betale (negativt er til gode)") : __("Å betale"), format_nok(doc.net_vat_payable)], class: "is-total" },
		],
	}));
	if (checks.length) {
		const warn = note({ title: __("Dette må rettes før levering"), tone: "warn" });
		warn.append($(`<ul>${checks.map((check) => `<li>${esc(check)}</li>`).join("")}</ul>`));
		if (missing_reverse) {
			warn.append($(`<p>${esc(__("Lag posteringen for MVA av kjøp fra utlandet, bokfør den og beregn på nytt."))}</p>`));
			warn.append($(`<button type="button" class="btn btn-primary btn-sm">${esc(__("Lag postering"))}</button>`).on("click", async () => {
				try {
					const draft = await call("enk_norge.vat.create_reverse_charge_draft", { company, period_end: period.end, report_type: period.report_type }, { message: __("Lager postering") });
					app.open_document(draft.doctype, draft.name);
				} catch (error) {
					// Serverens melding er allerede vist.
				}
			}));
		}
		result.append(warn);
	}
	if (!checks.length && !filed && !nothing) result.append(delivery(app, company, period, doc));
	if (filed) result.append(filed_block(doc));
}

function delivery(app, company, period, doc) {
	const block = section(__("Lever meldingen"));
	block.append($(`<ol class="enk-steps-plain">
		<li>${esc(__("Logg inn hos Skatteetaten og åpne MVA-meldingen i Altinn."))}</li>
		<li>${esc(__("Fyll inn beløpene fra tabellen over."))}</li>
		<li>${esc(__("Last opp kvitteringen du får. Da markeres meldingen som levert her."))}</li>
	</ol>`));
	const status = $(`<p class="enk-upload-status enk-muted" role="status"></p>`);
	const actions = $(`<div class="enk-inline-actions">
		<a class="btn btn-default btn-sm" href="${SKATTEETATEN_URL}" target="_blank" rel="noopener">${esc(__("Til Skatteetaten"))}</a>
		<label class="btn btn-primary btn-sm enk-upload">${esc(__("Last opp kvittering og merk levert"))}<input type="file" accept="image/*,application/pdf" class="enk-vat-receipt"></label>
	</div>`);
	actions.find("input").on("change", async (event) => {
		const file = event.target.files?.[0];
		if (!file) return;
		status.text(__("Laster opp {0}", [file.name]));
		try {
			const uploaded = await upload_private(file, { doctype: "ENK VAT Return", docname: doc.name });
			await call("enk_norge.vat.mark_vat_return_manually_filed", { company, period_end: period.end, report_type: period.report_type, private_receipt_file: uploaded.name });
			frappe.show_alert({ message: __("Meldingen er markert som levert."), indicator: "green" });
			app.route();
		} catch (error) {
			status.text(__("Opplastingen feilet. Prøv igjen."));
			$(event.target).val("");
		}
	});
	return block.append(actions, status);
}

function filed_block(doc) {
	const block = $(`<p class="enk-guidance">${esc(__("Levert {0}. Kvitteringen ligger ved rapporten.", [user_date(String(doc.manually_filed_at).slice(0, 10))]))}</p>`);
	if (doc.private_receipt_file) {
		frappe.db.get_value("File", doc.private_receipt_file, "file_url").then((response) => {
			const url = response.message?.file_url;
			if (url) block.append(` <a href="${esc(url)}" target="_blank" rel="noopener">${esc(__("Se kvittering"))}</a>`);
		});
	}
	return block;
}
