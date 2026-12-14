// Selve siden er tynn. Koden ligger i bundelen enk_norge.bundle.js (moduler under public/js/enk/).
frappe.pages["enk-norge"].on_page_load = function (wrapper) {
	frappe.ui.make_app_page({
		parent: wrapper,
		title: __("Hjem"),
		single_column: true,
	});

	frappe.require(["enk_base.bundle.css", "enk_views.bundle.css", "enk_forms.bundle.css", "enk_admin.bundle.css", "enk_reports.bundle.css", "enk_theme.bundle.css", "enk_norge.bundle.js"], () => {
		wrapper.enk_norge = new enk_norge.EnkApp(wrapper);
	});
};

frappe.pages["enk-norge"].on_page_show = function (wrapper) {
	wrapper.enk_norge?.route();
};
