// Årsoppgjør: sjekkliste gjennom året, årsrapport, utstyr og saldogrupper, avskrivning og SAF-T.
// Ruter: arsoppgjor, /rapport, /rapport/ny, /rapport/<år>, /utstyr, /utstyr/ny, /utstyr/<navn>,
// /avskrivning, /avgang og /saft.
import { render_depreciation, render_disposal } from "../admin/asset_pages.js";
import { render_checklist } from "../admin/checklist.js";
import { render_saft } from "../admin/saft.js";
import { render_pool_detail, render_pool_form, render_pool_list } from "../admin/tax_pools.js";
import { render_report_detail, render_report_form, render_report_list } from "../admin/year_report.js";
import { sub_nav } from "../components.js";

function nav(active) {
	return sub_nav([
		{ label: __("Sjekkliste"), route: ["arsoppgjor"], active: active === "sjekkliste" },
		{ label: __("Årsrapport"), route: ["arsoppgjor", "rapport"], active: active === "rapport" },
		{ label: __("Utstyr og saldogrupper"), route: ["arsoppgjor", "utstyr"], active: active === "utstyr" },
		{ label: __("SAF-T"), route: ["arsoppgjor", "saft"], active: active === "saft" },
	], __("Årsoppgjør"));
}

export function render_year_end(app, parts) {
	const [, page, detail] = parts;
	if (page === "rapport") {
		if (detail === "ny") return render_report_form(app);
		if (detail) return render_report_detail(app, detail);
		return render_report_list(app, nav("rapport"));
	}
	if (page === "utstyr") {
		if (detail === "ny") return render_pool_form(app);
		if (detail) return render_pool_detail(app, detail);
		return render_pool_list(app, nav("utstyr"));
	}
	if (page === "avskrivning") return render_depreciation(app);
	if (page === "avgang") return render_disposal(app);
	if (page === "saft") return render_saft(app, nav("saft"));
	return render_checklist(app, nav("sjekkliste"));
}
