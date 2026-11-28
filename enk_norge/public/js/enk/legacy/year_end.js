// Dagens dialoger for årsoppgjør: saldogruppe, utstyrsavgang, årsrapport og SAF-T. Flyttet uendret.
import { format_nok } from "../format.js";

export const year_end = {
	open_tax_pool_dialog(company) {
		const acquisitions = [];
		const disposals = [];
		const dialog = new frappe.ui.Dialog({
			title: __("Saldogruppe for driftsmidler"),
			fields: [
				{ fieldtype: "HTML", options: `<p class="text-muted small">${__("Bruk dette for dokumenterte skattesaldoer i gruppe a eller d. Kjøp med kategorien «Utstyr med varig verdi» aktiveres først som utstyr; fordel bare dokumenterte kildebilag i riktig saldogruppe.")}</p>` },
				{ fieldname: "saldo_group", label: __("Saldogruppe"), fieldtype: "Select", options: "a\nd", reqd: 1 },
				{ fieldname: "opening_balance", label: __("Inngående skattesaldo"), fieldtype: "Currency", options: "NOK", default: 0, reqd: 1, description: __("Ikke-null saldo krever privat vedlegg fra tidligere saldooppgjør.") },
				{ fieldname: "opening_source_file", label: __("Privat vedlegg for inngående saldo"), fieldtype: "Attach", options: { make_attachments_public: false } },
				{ fieldname: "acquisitions", label: __("Anskaffelser i året"), fieldtype: "Currency", options: "NOK", default: 0, reqd: 1 },
				{ fieldtype: "Section Break", label: __("Kildebilag for anskaffelser") },
				{ fieldname: "acquisition_doctype", label: __("Dokumenttype"), fieldtype: "Select", options: "Purchase Invoice\nJournal Entry" },
				{ fieldname: "acquisition_name", label: __("Bilagsnummer"), fieldtype: "Data" },
				{ fieldname: "acquisition_amount", label: __("Beløp fra bilaget"), fieldtype: "Currency", options: "NOK" },
				{ fieldname: "add_acquisition", label: __("Legg til kildebilag"), fieldtype: "Button", click: () => this.add_pool_reference(dialog, acquisitions, "acquisition") },
				{ fieldname: "acquisition_list", fieldtype: "HTML" },
				{ fieldtype: "Section Break", label: __("Avgang og kildebilag") },
				{ fieldname: "disposal_proceeds", label: __("Realisasjonsvederlag"), fieldtype: "Currency", options: "NOK", default: 0, reqd: 1 },
				{ fieldname: "disposal_proceeds_taken_to_income", label: __("Vederlag tatt direkte til inntekt"), fieldtype: "Currency", options: "NOK", default: 0, reqd: 1 },
				{ fieldname: "disposal_doctype", label: __("Dokumenttype"), fieldtype: "Select", options: "Journal Entry" },
				{ fieldname: "disposal_name", label: __("Bilagsnummer"), fieldtype: "Data" },
				{ fieldname: "disposal_amount", label: __("Beløp fra bilaget"), fieldtype: "Currency", options: "NOK" },
				{ fieldname: "add_disposal", label: __("Legg til kildebilag"), fieldtype: "Button", click: () => this.add_pool_reference(dialog, disposals, "disposal") },
				{ fieldname: "disposal_list", fieldtype: "HTML" },
			],
			primary_action_label: __("Lagre saldogruppe"),
			primary_action: async (values) => {
				const opening = Number(values.opening_balance || 0);
				if (!Number.isFinite(opening)) { frappe.msgprint(__("Inngående saldo må være et gyldig beløp.")); return; }
				let opening_source_file = "";
				if (opening !== 0) {
					opening_source_file = await this.private_file_name(values.opening_source_file, __("dokumentasjonen av inngående saldo"));
					if (!opening_source_file) return;
				}
				if (!this.validate_pool_reference_total(acquisitions, values.acquisitions, __("anskaffelser")) || !this.validate_pool_reference_total(disposals, values.disposal_proceeds, __("realisasjonsvederlag"))) return;
				const doc = { doctype: "ENK Tax Pool", company, income_year: 2026, ...values, opening_source_file, acquisition_sources_json: JSON.stringify(acquisitions), disposal_sources_json: JSON.stringify(disposals) };
				delete doc.acquisition_doctype; delete doc.acquisition_name; delete doc.acquisition_amount; delete doc.add_acquisition; delete doc.acquisition_list;
				delete doc.disposal_doctype; delete doc.disposal_name; delete doc.disposal_amount; delete doc.add_disposal; delete doc.disposal_list;
				delete doc.opening_source_file; doc.opening_source_file = opening_source_file;
				const response = await frappe.call({ method: "frappe.client.insert", args: { doc }, btn: dialog.get_primary_btn(), freeze: true, freeze_message: __("Lagrer saldogruppe") });
				dialog.hide();
				frappe.set_route("Form", "ENK Tax Pool", response.message.name);
			},
		});
		dialog.show();
		dialog.enk_acquisitions = acquisitions; dialog.enk_disposals = disposals;
		this.render_pool_references(dialog, acquisitions, disposals);
	},

	add_pool_reference(dialog, rows, prefix) {
		const doctype = dialog.get_value(`${prefix}_doctype`);
		const name = (dialog.get_value(`${prefix}_name`) || "").trim();
		const amount = Number(dialog.get_value(`${prefix}_amount`));
		if (!doctype || !name || !Number.isFinite(amount) || amount <= 0) { frappe.msgprint(__("Velg dokumenttype, bilagsnummer og positivt beløp.")); return; }
		if (rows.some((row) => row.doctype === doctype && row.name === name)) { frappe.msgprint(__("Kildebilaget er allerede lagt til.")); return; }
		rows.push({ doctype, name, amount: amount.toFixed(2) });
		for (const suffix of ["doctype", "name", "amount"]) dialog.set_value(`${prefix}_${suffix}`, "");
		this.render_pool_references(dialog, dialog.enk_acquisitions, dialog.enk_disposals);
	},

	render_pool_references(dialog, acquisitions, disposals) {
		const render = (rows, empty) => rows.length ? `<ul class="enk-settlement-reference-list">${rows.map((row) => `<li><span>${frappe.utils.escape_html(`${row.doctype} ${row.name}`)}</span><strong>${frappe.utils.escape_html(format_nok(row.amount))}</strong></li>`).join("")}</ul>` : `<p class="text-muted small mb-0">${empty}</p>`;
		dialog.get_field("acquisition_list").$wrapper.html(render(acquisitions, __("Ingen kildebilag lagt til.")));
		dialog.get_field("disposal_list").$wrapper.html(render(disposals, __("Ingen kildebilag lagt til.")));
	},

	validate_pool_reference_total(rows, total, label) {
		const expected = Number(total || 0); const sum = rows.reduce((value, row) => value + Number(row.amount), 0);
		if (!Number.isFinite(expected) || expected < 0 || Math.abs(sum - expected) > 0.004) { frappe.msgprint(__("Kildebilagene for {0} må summere til beløpet i saldogruppen.", [label])); return false; }
		return true;
	},

	open_asset_disposal_dialog(company) {
		const dialog = new frappe.ui.Dialog({
			title: __("Driftsmiddelavgang"),
			fields: [
				{ fieldtype: "HTML", options: `<p class="text-muted small">${__("Avgrenset til allerede betalt, dokumentert salg eller uttak før MVA-registrering. Dette er ikke fakturering eller utsendelse. Salg krever komplett eksternt salgsbilag; uttak krever dokumentert markedsverdi.")}</p>` },
				{ fieldname: "disposition", label: __("Type"), fieldtype: "Select", options: "Sale\nWithdrawal", default: "Sale", reqd: 1 },
				{ fieldname: "posting_date", label: __("Dato"), fieldtype: "Date", default: frappe.datetime.get_today(), reqd: 1 },
				{ fieldname: "proceeds", label: __("Vederlag eller markedsverdi (NOK)"), fieldtype: "Currency", options: "NOK", reqd: 1 },
				{ fieldname: "carrying_amount", label: __("Dokumentert bokført verdi (NOK)"), fieldtype: "Currency", options: "NOK", reqd: 1 },
				{ fieldname: "direct_income", label: __("Vederlag tatt direkte til inntekt (NOK)"), fieldtype: "Currency", options: "NOK", default: 0, reqd: 1 },
				{ fieldname: "description", label: __("Beskrivelse"), fieldtype: "Small Text", reqd: 1 },
				{ fieldname: "private_source_file", label: __("Privat kildebilag"), fieldtype: "Attach", options: { make_attachments_public: false }, reqd: 1 },
			],
			primary_action_label: __("Lag journalutkast"),
			primary_action: async (values) => {
				const file = await this.private_file_name(values.private_source_file, __("kildebilaget")); if (!file) return;
				const proceeds = Number(values.proceeds), carrying = Number(values.carrying_amount), direct = Number(values.direct_income || 0);
				if (!Number.isFinite(proceeds) || proceeds <= 0 || !Number.isFinite(carrying) || carrying < 0 || !Number.isFinite(direct) || direct < 0 || direct > proceeds) { frappe.msgprint(__("Kontroller vederlag, bokført verdi og direkte inntekt.")); return; }
				this.open_created_draft(dialog, "enk_norge.year_end.create_asset_disposal_journal_entry_draft", { company, ...values, private_source_file: file });
			},
		});
		dialog.show();
	},

	open_year_report_dialog(company) {
		const money_fields = [
			["capital_return_base", __("Kapitalavkastningsgrunnlag"), __("Oppgi dokumentert grunnlag. Null er tillatt når dokumentasjonen viser null.")],
			["documented_shielding", __("Dokumentert skjermingsbeløp"), __("La stå tomt hvis du i stedet oppgir dokumentert skjermingsrente.")],
			["capital_income", __("Kapitalinntekt"), ""],
			["financial_gains", __("Finansgevinst"), ""],
			["capital_costs", __("Kapitalkostnader"), ""],
			["financial_losses", __("Finanstap"), ""],
			["private_debt_interest", __("Privat gjeldsrente"), ""],
			["qualifying_business_debt", __("Kvalifiserende foretaks­gjeld"), ""],
			["qualifying_business_debt_interest", __("Rente på kvalifiserende foretaks­gjeld"), ""],
			["special_deductions", __("Særskilt fradrag"), ""],
			["carried_forward_negative", __("Fremførbar negativ personinntekt"), ""],
		];
		const fields = [
			{ fieldtype: "HTML", fieldname: "year_intro", options: `<p class="text-muted small">${__("Bygger et kontrollgrunnlag fra hovedbok og dokumenterte opplysninger. Det er ikke en direkte innsending til Skatteetaten.")}</p>` },
			{ fieldname: "income_year", label: __("Inntektsår"), fieldtype: "Int", default: 2026, read_only: 1 },
			{ fieldtype: "Section Break", label: __("Personinntekt og skjerming") },
			...money_fields.slice(0, 2).map(([fieldname, label, description]) => ({ fieldname, label, fieldtype: "Currency", options: "NOK", default: fieldname === "capital_return_base" ? 0 : undefined, description })),
			{ fieldname: "shielding_rate", label: __("Dokumentert skjermingsrente"), fieldtype: "Float", precision: 6, description: __("Oppgi som desimaltall, for eksempel 0,015. Appen antar aldri en rente.") },
			{ fieldtype: "Section Break", label: __("Kapitalposter og korreksjoner") },
			...money_fields.slice(2).map(([fieldname, label, description]) => ({ fieldname, label, fieldtype: "Currency", options: "NOK", default: 0, description })),
			{ fieldtype: "Section Break", label: __("Kontroller") },
			{ fieldname: "person_income_reviewed", label: __("Jeg har vurdert personinntekt på grunnlag av dokumenterte opplysninger"), fieldtype: "Check", reqd: 1 },
			{ fieldname: "shielding_reviewed", label: __("Jeg har vurdert skjerming og eventuelt dokumentert beløp eller rente"), fieldtype: "Check", reqd: 1 },
			{ fieldname: "private_corrections_reviewed", label: __("Jeg har kontrollert private uttak og skattemessige korreksjoner"), fieldtype: "Check", reqd: 1 },
		];
		const dialog = new frappe.ui.Dialog({
			title: __("Bygg årsrapport 2026"),
			fields,
			primary_action_label: __("Bygg kontrollgrunnlag"),
			primary_action: async (values) => {
				const personal_income_inputs = this.year_income_inputs(values, money_fields);
				if (!personal_income_inputs) return;
				if (!values.person_income_reviewed || !values.shielding_reviewed || !values.private_corrections_reviewed) {
					frappe.msgprint(__("Bekreft kontrollpunktene etter at du har gjort de faktiske vurderingene."));
					return;
				}
				const response = await frappe.call({
					method: "enk_norge.year_end.build_year_report",
					args: {
						company,
						income_year: values.income_year,
						personal_income_inputs,
						controls: {
							person_income_reviewed: true,
							shielding_reviewed: true,
							private_corrections_reviewed: true,
						},
					},
					btn: dialog?.get_primary_btn(),
					freeze: true,
					freeze_message: __("Bygger årsrapport"),
				});
				this.render_year_report_result(dialog, response.message);
			},
		});
		dialog.show();
	},

	year_income_inputs(values, money_fields) {
		const result = {};
		for (const [fieldname, label] of money_fields) {
			const amount = Number(values[fieldname] || 0);
			if (!Number.isFinite(amount) || amount < 0) {
				frappe.msgprint(__("{0} må være null eller et positivt beløp.", [label]));
				return null;
			}
			result[fieldname] = amount.toFixed(2);
		}
		const rate = values.shielding_rate;
		if (rate !== undefined && rate !== null && rate !== "") {
			const parsed = Number(rate);
			if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
				frappe.msgprint(__("Skjermingsrente må være mellom 0 og 1."));
				return null;
			}
			if (Number(values.documented_shielding || 0) > 0) {
				frappe.msgprint(__("Oppgi enten dokumentert skjermingsbeløp eller skjermingsrente, ikke begge."));
				return null;
			}
			result.shielding_rate = parsed.toFixed(6);
		}
		return result;
	},

	render_year_report_result(dialog, report) {
		const safe = (value) => frappe.utils.escape_html(value === undefined || value === null ? "" : String(value));
		const amount = (value) => frappe.utils.escape_html(format_nok(value));
		const return_rows = (report.return_basis || []).map((row) => `<tr><td>${safe(row.category)}</td><td>${safe(row.code)}</td><td class="text-right">${amount(row.amount)}</td><td>${safe((row.accounts || []).join(", "))}</td></tr>`).join("") || `<tr><td colspan="4" class="text-muted">${__("Ingen hovedboksummer er tilgjengelige ennå.")}</td></tr>`;
		const bridge_labels = [
			["accounting_profit", __("Regnskapsmessig resultat")],
			["book_depreciation", __("Bokført avskrivning")],
			["tax_depreciation", __("Skattemessig avskrivning")],
			["book_disposal_result", __("Bokført gevinst eller tap ved avgang")],
			["direct_disposal_income", __("Direkte skattemessig inntekt ved avgang")],
			["negative_balance_income", __("Inntektsføring av negativ saldo")],
			["manual_tax_adjustments", __("Manuelle skattekorrigeringer")],
			["taxable_business_profit", __("Skattemessig næringsresultat")],
		];
		const bridge_rows = bridge_labels.map(([fieldname, label]) => `<tr><td>${label}</td><td class="text-right">${amount(report.tax_bridge?.[fieldname])}</td></tr>`).join("");
		const clarifications = (report.open_clarifications || []).length
			? `<ul class="enk-year-clarifications">${report.open_clarifications.map((item) => `<li>${safe(item)}</li>`).join("")}</ul>`
			: `<p class="text-muted mb-0">${__("Ingen åpne avklaringer i dette kontrollgrunnlaget.")}</p>`;
		const personal = report.personal_income
			? `<p><strong>${__("Beregnet personinntekt")}</strong><span class="enk-year-result-value">${amount(report.personal_income.person_income)}</span></p>`
			: `<p class="text-muted">${__("Personinntekt er ikke beregnet.")}</p>`;
		const pools = (report.tax_pools || []).length
			? `<details><summary>${__("Saldogrupper")}</summary><div class="enk-year-table-wrap"><table class="table table-bordered"><thead><tr><th>${__("Saldogruppe")}</th><th class="text-right">${__("Skattemessig avskrivning")}</th><th class="text-right">${__("Negativ saldo")}</th><th class="text-right">${__("Vederlag ved avgang")}</th></tr></thead><tbody>${report.tax_pools.map((pool) => `<tr><td>${safe(pool.name)}</td><td class="text-right">${amount(pool.depreciation_deduction)}</td><td class="text-right">${amount(pool.negative_balance_income)}</td><td class="text-right">${amount(pool.disposal_proceeds)}</td></tr>`).join("")}</tbody></table></div></details>`
			: "";
		dialog.$wrapper.addClass("enk-year-report-dialog");
		dialog.$body.html(`<div class="enk-year-report-result">
			<p class="text-muted">${__("Hovedbok er fordelt på rapportkoder. Skattemessige korreksjoner vises separat. Kontroller grunnlaget før eventuell manuell levering; det kan ikke sendes blindt til Skatteetaten.")}</p>
			<div class="enk-year-status"><span>${__("Status")}</span><strong>${safe({ "Draft": __("Utkast"), "Ready for review": __("Klar til levering"), "Manually filed": __("Levert") }[report.status] || report.status)}</strong><span>${__("Revisjon")}</span><strong>${safe(report.revision)}</strong></div>
			<h4>${__("Hovedbok fordelt på rapportkoder")}</h4>
			<div class="enk-year-table-wrap"><table class="table table-bordered"><thead><tr><th>${__("Kategori")}</th><th>${__("Rapportkode")}</th><th class="text-right">${__("Beløp")}</th><th>${__("Kontoer")}</th></tr></thead><tbody>${return_rows}</tbody></table></div>
			<h4>${__("Skatteavstemming")}</h4>
			<div class="enk-year-table-wrap"><table class="table table-bordered"><tbody>${bridge_rows}</tbody></table></div>
			<h4>${__("Personinntekt og avklaringer")}</h4>${personal}${clarifications}${pools}
		</div>`);
		const ready = report.status === "Ready for review";
		dialog.$body.find(".enk-year-report-result").append(ready
			? `<section class="enk-attachments">
				<h4>${__("Lever skattemeldingen")}</h4>
				<p class="text-muted">${__("Før tallene inn i skattemeldingen og næringsspesifikasjonen hos Skatteetaten. Last deretter opp kvitteringen, så markeres årsoppgjøret som levert.")}</p>
				<label class="btn btn-default btn-sm enk-upload">${__("Last opp kvittering og marker levert")}<input type="file" accept="image/*,application/pdf" class="enk-year-receipt"></label>
				<p class="enk-upload-status text-muted small" role="status"></p>
			</section>`
			: report.status === "Manually filed" ? `<p class="text-muted">${__("Årsoppgjøret er markert som levert.")}</p>` : "");
		dialog.$body.find(".enk-year-receipt").on("change", async (event) => {
			const file = event.target.files?.[0];
			if (!file) return;
			const status = dialog.$body.find(".enk-upload-status");
			status.text(__("Laster opp {0}", [file.name]));
			const form = new FormData();
			form.append("file", file, file.name);
			form.append("is_private", "1");
			form.append("doctype", "ENK Year Report");
			form.append("docname", report.name);
			try {
				const response = await fetch("/api/method/upload_file", { method: "POST", headers: { "X-Frappe-CSRF-Token": frappe.csrf_token, Accept: "application/json" }, body: form });
				if (!response.ok) throw new Error(response.statusText);
				const uploaded = (await response.json()).message;
				const filed = await frappe.call({
					method: "enk_norge.year_end.mark_year_report_manually_filed",
					args: { company: report.company, income_year: report.income_year, private_receipt_file: uploaded.name },
					freeze: true,
				});
				frappe.show_alert({ message: __("Årsoppgjøret er markert som levert."), indicator: "green" });
				this.render_year_report_result(dialog, { ...report, ...filed.message });
			} catch (error) {
				status.text(__("Opplastingen feilet. Prøv igjen."));
			}
		});
		dialog.get_primary_btn().html(__("Lukk")).off("click").on("click", () => dialog.hide());
	},

	open_saft_dialog(company) {
		const dialog = new frappe.ui.Dialog({
			title: __("Eksporter SAF-T"),
			fields: [
				{ fieldname: "from_date", label: __("Fra dato"), fieldtype: "Date", reqd: 1, default: "2026-01-01" },
				{ fieldname: "to_date", label: __("Til dato"), fieldtype: "Date", reqd: 1, default: "2026-12-31" },
			],
			primary_action_label: __("Last ned SAF-T"),
			primary_action: (values) => {
				const query = new URLSearchParams({ company, from_date: values.from_date, to_date: values.to_date });
				window.open(`/api/method/enk_norge.saft.export_saf_t?${query.toString()}`, "_blank", "noopener");
				dialog.hide();
			},
		});
		dialog.show();
	},
};
