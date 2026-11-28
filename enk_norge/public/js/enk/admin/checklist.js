// Sjekkliste for året. Rekkefølgen er anbefalt, og statusen leses fra regnskapet.
// Appen kjenner ikke fristene dine, så de står ikke her.
import { call, get_list, INCOME_YEAR, note } from "./common.js";
import { report_pill } from "./year_report.js";
import { page_header, route_href, skeleton_rows } from "../components.js";
import { esc } from "../format.js";
import { vat_periods, vat_status } from "../views/vat.js";

const pill = (label, color) => `<span class="indicator-pill ${color} enk-status">${esc(label)}</span>`;

export function render_checklist(app, nav) {
	const guard = app.guard();
	const company = app.company();
	app.body.append(page_header({
		title: __("Årsoppgjør {0}", [INCOME_YEAR]),
		subtitle: __("Hva du gjør gjennom året, i rekkefølge."),
	}), nav);
	const holder = $(`<div class="enk-gap">${skeleton_rows(5)}</div>`).appendTo(app.body);
	const safe = (promise) => promise.then((value) => ({ value })).catch(() => ({ value: null }));
	Promise.all([
		safe(call("enk_norge.documents.document_counts", { company }, { freeze: false })),
		safe(call("enk_norge.setup.company_profile", { company }, { freeze: false })),
		safe(get_list("ENK VAT Return", { filters: { company }, fields: ["period_end", "report_type", "status", "reconciliation_json", "revision"], order_by: "revision desc" })),
		safe(get_list("ENK Tax Pool", { filters: { company, income_year: INCOME_YEAR }, fields: ["name"] })),
		safe(get_list("ENK Year Report", { filters: { company, income_year: INCOME_YEAR }, fields: ["name", "status", "revision"], limit: 1 })),
	]).then(([counts, profile, vat_returns, pools, reports]) => {
		if (!guard()) return;
		holder.empty().append(note({ text: __("Rekkefølgen under er den vi anbefaler. Statusen leses fra regnskapet ditt. Appen kjenner ikke fristene dine, så sjekk dem hos Skatteetaten.") }));
		holder.append(steps(steps_data({ counts: counts.value, profile: profile.value, vat_returns: vat_returns.value, pools: pools.value, report: reports.value?.[0] })));
	});
}

function steps_data({ counts, profile, vat_returns, pools, report }) {
	const drafts = counts ? counts.sales.counts.draft + counts.purchases.counts.draft : null;
	const draft_route = counts && counts.sales.counts.draft === 0 && counts.purchases.counts.draft > 0 ? ["kjop", { fane: "kladder" }] : ["salg", { fane: "kladder" }];
	const periods = profile ? vat_periods(profile) : [];
	const filed = vat_returns ? periods.filter((period) => vat_status(vat_returns.find((row) => row.period_end === period.end && row.report_type === period.report_type)) === "filed").length : 0;
	const ordinary = profile?.vat_registered && profile?.vat_registration_date;
	const year_ready = report && report.status !== "Draft";
	return [
		{
			title: __("Før bilag gjennom året"),
			text: __("Registrer salg, kjøp og timer løpende, og bokfør kladdene. En kladd er ikke med i regnskapet før den er bokført."),
			status: drafts === null ? "" : drafts ? pill(drafts === 1 ? __("1 kladd") : __("{0} kladder", [drafts]), "orange") : pill(__("Ingen kladder"), "green"),
			action: { label: drafts ? __("Se kladder") : __("Åpne salg"), route: drafts ? draft_route : ["salg"] },
		},
		{
			title: ordinary ? __("Lever MVA-meldingene") : __("Omvendt avgiftsplikt"),
			text: ordinary
				? __("Bygg grunnlaget for hver tomånedstermin, lever i Altinn og last opp kvitteringen.")
				: __("Gjelder bare hvis du har kjøpt tjenester fra utlandet for mer enn 2 000 kr i et kvartal."),
			status: !periods.length ? pill(__("Ingen termin ennå"), "gray") : pill(__("{0} av {1} levert", [filed, periods.length]), filed === periods.length ? "green" : "orange"),
			action: { label: __("Åpne MVA"), route: ["mva"] },
		},
		{
			title: __("Legg utstyr i saldogrupper"),
			text: __("Utstyr som taper verdi skrives av i en saldogruppe. Legg inn inngående saldo, kjøp og salg for året."),
			status: pools === null ? "" : pools.length ? pill(pools.length === 1 ? __("1 saldogruppe") : __("{0} saldogrupper", [pools.length]), "green") : pill(__("Ingen ennå"), "gray"),
			action: { label: __("Åpne utstyr"), route: ["arsoppgjor", "utstyr"] },
		},
		{
			title: __("Lag årsrapport"),
			text: __("Bygg kontrollgrunnlaget for skattemeldingen fra hovedboken, og svar på kontrollspørsmålene."),
			status: report ? report_pill(report.status) : pill(__("Ikke laget"), "gray"),
			action: report ? { label: __("Åpne rapporten"), route: ["arsoppgjor", "rapport", String(INCOME_YEAR)] } : { label: __("Lag årsrapport"), route: ["arsoppgjor", "rapport", "ny"] },
		},
		{
			title: __("Lag avskrivning"),
			text: report
				? __("Lag posteringen for årets avskrivning, bokfør den og bygg årsrapporten på nytt.")
				: __("Krever at årsrapporten er laget først. Lag posteringen for årets avskrivning, bokfør den og bygg rapporten på nytt."),
			status: "",
			action: report ? { label: __("Lag avskrivning"), route: ["arsoppgjor", "avskrivning"] } : null,
		},
		{
			title: __("Lever skattemeldingen"),
			text: __("Før tallene inn hos Skatteetaten og last opp kvitteringen. Appen sender ingenting selv."),
			status: report?.status === "Manually filed" ? pill(__("Levert"), "green") : year_ready ? pill(__("Klar til levering"), "blue") : pill(__("Ikke levert"), "gray"),
			action: report ? { label: __("Åpne rapporten"), route: ["arsoppgjor", "rapport", String(INCOME_YEAR)] } : null,
		},
		{
			title: __("Eksporter SAF-T"),
			text: __("Standardfil med regnskapsdata. Lag den når noen ber om regnskapet i standardformat, eller for din egen sikkerhet."),
			status: "",
			action: { label: __("Lag SAF-T"), route: ["arsoppgjor", "saft"] },
		},
	];
}

function steps(items) {
	const list = $(`<ol class="enk-steps"></ol>`);
	for (const item of items) {
		list.append(`<li class="enk-step-item">
			<div class="enk-step-main">
				<h3>${esc(item.title)}</h3>
				<p>${esc(item.text)}</p>
			</div>
			<div class="enk-step-side">
				${item.status || ""}
				${item.action ? `<a class="btn btn-default btn-sm" href="${esc(route_href(item.action.route))}" data-enk-route="${esc(JSON.stringify(item.action.route))}">${esc(item.action.label)}</a>` : ""}
			</div>
		</li>`);
	}
	return list;
}
