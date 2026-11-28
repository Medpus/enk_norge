// Dagens MVA-visning. Flyttet med små tilpasninger: den tegnes i en beholder i MVA-seksjonen.
import { format_nok } from "../format.js";

export const vat = {
	vat_periods(profile) {
		// Ordinær melding gjelder tomånedsterminer etter registrering. Uregistrerte rapporterer
		// omvendt avgiftsplikt per kvartal. Serveren kontrollerer termin og regler uansett.
		const today = frappe.datetime.get_today();
		const ordinary = profile.vat_registered && profile.vat_registration_date;
		const months = ordinary ? [2, 4, 6, 8, 10, 12] : [3, 6, 9, 12];
		const names = ordinary
			? [__("januar–februar"), __("mars–april"), __("mai–juni"), __("juli–august"), __("september–oktober"), __("november–desember")]
			: [__("1. kvartal"), __("2. kvartal"), __("3. kvartal"), __("4. kvartal")];
		return months.map((month, index) => {
			const end = frappe.datetime.obj_to_str(new Date(2026, month, 0));
			const start = frappe.datetime.obj_to_str(new Date(2026, month - (ordinary ? 2 : 3), 1));
			return { end, start, label: `${names[index]} 2026`, report_type: ordinary ? "Ordinary" : "Reverse charge unregistered" };
		}).filter((period) => period.start <= today && (!ordinary || period.end >= profile.vat_registration_date));
	},

	async render_vat(root, period_end) {
		this.vat_root = root;
		const company = this.selected_company().company;
		const escape = frappe.utils.escape_html;
		const profile = (await frappe.call({ method: "enk_norge.setup.company_profile", args: { company } })).message;
		const periods = this.vat_periods(profile);
		const ordinary = periods[0]?.report_type === "Ordinary";
		const selected = periods.find((period) => period.end === period_end) || periods[periods.length - 1];
		this.vat_root.html(`
			<section class="enk-vat" aria-labelledby="enk-vat-title">
				<header class="enk-vat-header"><div>
					<h2 id="enk-vat-title">${ordinary ? __("MVA-melding") : __("Omvendt avgiftsplikt for kjøp fra utlandet")}</h2>
					<p>${ordinary
						? __("Melding for hver tomånedstermin etter at foretaket ble MVA-registrert.")
						: __("Foretaket er ikke MVA-registrert. Kjøper du tjenester fra utlandet for mer enn 2 000 kr i et kvartal, skal du likevel levere melding og betale MVA av dem.")}</p>
				</div></header>
				${periods.length ? `
					<div class="enk-vat-period">
						<label for="enk-vat-period">${ordinary ? __("Termin") : __("Kvartal")}</label>
						<select id="enk-vat-period" class="form-control">${periods.map((period) => `<option value="${period.end}" ${period.end === selected.end ? "selected" : ""}>${escape(period.label)}</option>`).join("")}</select>
						<button class="btn btn-primary btn-sm" type="button" data-action="build-vat">${__("Beregn")}</button>
					</div>
					<div class="enk-vat-result" aria-live="polite"></div>
				` : `<p class="enk-guidance">${__("Ingen termin i 2026 er startet ennå.")}</p>`}
			</section>
		`);
		this.vat_root.find("#enk-vat-period").on("change", (event) => frappe.set_route("enk-norge", "mva", event.target.value));
		this.vat_root.find('[data-action="build-vat"]').on("click", () => this.build_vat(company, selected));
		if (selected) this.show_existing_vat(company, selected);
	},

	async show_existing_vat(company, period) {
		const existing = await frappe.call({
			method: "frappe.client.get_list",
			args: { doctype: "ENK VAT Return", filters: { company, period_end: period.end, report_type: period.report_type }, fields: ["name"], order_by: "revision desc", limit_page_length: 1 },
		});
		const name = existing.message?.[0]?.name;
		if (name) this.render_vat_result(company, period, name);
	},

	build_vat(company, period) {
		frappe.call({
			method: "enk_norge.vat.build_vat_return",
			args: { company, period_end: period.end, report_type: period.report_type },
			freeze: true,
			freeze_message: __("Beregner"),
			callback: (response) => this.render_vat_result(company, period, response.message.name),
		});
	},

	async render_vat_result(company, period, name) {
		const escape = frappe.utils.escape_html;
		const doc = (await frappe.db.get_doc("ENK VAT Return", name));
		const checks = JSON.parse(doc.reconciliation_json || "[]");
		const ordinary = period.report_type === "Ordinary";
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
				[__("Fradrag for inngående MVA"), Number(doc.purchase_input_vat) + Number(doc.reverse_charge_input_vat)],
			]
			: [
				[__("Kjøp av tjenester fra utlandet, grunnlag"), doc.reverse_charge_basis],
				[__("MVA å betale (25 %)"), doc.reverse_charge_output_vat],
			];
		const missing_reverse = checks.some((check) => check.includes("Omvendt MVA"));
		const filed = doc.status === "Manually filed";
		const nothing = !ordinary && !Number(doc.reverse_charge_basis);
		const status = filed
			? `<span class="indicator-pill green">${__("Levert")}</span>`
			: checks.length ? `<span class="indicator-pill orange">${__("Må rettes")}</span>` : `<span class="indicator-pill blue">${__("Klar til levering")}</span>`;
		this.vat_root.find(".enk-vat-result").html(`
			<div class="enk-vat-status">${status}<span class="text-muted small">${__("Beregnet {0}", [frappe.datetime.str_to_user(doc.prepared_at)])}</span></div>
			${nothing ? `<p class="enk-guidance">${__("Kjøpene fra utlandet i kvartalet er ikke over 2 000 kr. Du trenger ikke levere melding for dette kvartalet.")}</p>` : ""}
			<dl class="enk-totals enk-vat-totals">${rows.map(([label, value]) => `<div><dt>${label}</dt><dd>${escape(format_nok(value))}</dd></div>`).join("")}
				<div><dt>${ordinary ? __("Å betale (negativt er til gode)") : __("Å betale")}</dt><dd>${escape(format_nok(doc.net_vat_payable))}</dd></div></dl>
			${checks.length ? `<div class="enk-vat-threshold-notice"><h4>${__("Dette må rettes før levering")}</h4><ul>${checks.map((check) => `<li>${escape(check)}</li>`).join("")}</ul>
				${missing_reverse ? `<p>${__("Lag posteringen for MVA av kjøp fra utlandet, bokfør den og beregn på nytt.")}</p><button class="btn btn-primary btn-sm" type="button" data-action="reverse-draft">${__("Lag postering")}</button>` : ""}</div>` : ""}
			${!checks.length && !filed && !nothing ? `<section class="enk-attachments">
				<h3>${__("Lever meldingen")}</h3>
				<p class="enk-guidance">${__("Logg inn hos Skatteetaten og fyll inn beløpene over i MVA-meldingen. Appen sender ikke meldingen selv. Last deretter opp kvitteringen du får, så markeres meldingen som levert her.")}</p>
				<a class="btn btn-default btn-sm" href="https://www.skatteetaten.no/bedrift-og-organisasjon/avgifter/mva/" target="_blank" rel="noopener">${__("Til Skatteetaten")}</a>
				<label class="btn btn-primary btn-sm enk-upload">${__("Last opp kvittering og marker levert")}<input type="file" accept="image/*,application/pdf" class="enk-vat-receipt"></label>
				<p class="enk-upload-status text-muted small" role="status"></p>
			</section>` : ""}
			${filed ? `<p class="enk-guidance">${__("Levert {0}. Kvitteringen ligger ved rapporten.", [frappe.datetime.str_to_user(doc.manually_filed_at)])}</p>` : ""}
		`);
		this.vat_root.find('[data-action="reverse-draft"]').on("click", () => this.open_created_draft(null, "enk_norge.vat.create_reverse_charge_draft", { company, period_end: period.end, report_type: period.report_type }));
		this.vat_root.find(".enk-vat-receipt").on("change", async (event) => {
			const file = event.target.files?.[0];
			if (!file) return;
			const status = this.vat_root.find(".enk-upload-status");
			status.text(__("Laster opp {0}", [file.name]));
			const form = new FormData();
			form.append("file", file, file.name);
			form.append("is_private", "1");
			form.append("doctype", "ENK VAT Return");
			form.append("docname", doc.name);
			try {
				const response = await fetch("/api/method/upload_file", { method: "POST", headers: { "X-Frappe-CSRF-Token": frappe.csrf_token, Accept: "application/json" }, body: form });
				if (!response.ok) throw new Error(response.statusText);
				const uploaded = (await response.json()).message;
				frappe.call({
					method: "enk_norge.vat.mark_vat_return_manually_filed",
					args: { company, period_end: period.end, report_type: period.report_type, private_receipt_file: uploaded.name },
					freeze: true,
					callback: () => {
						frappe.show_alert({ message: __("Meldingen er markert som levert."), indicator: "green" });
						this.render_vat_result(company, period, doc.name);
					},
				});
			} catch (error) {
				status.text(__("Opplastingen feilet. Prøv igjen."));
			}
		});
	},
};
