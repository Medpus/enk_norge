// Handlinger som åpner skjemaer og dialoger. Alle seksjoner går gjennom denne tabellen, så de
// som bygger fulle skjemasider bare bytter ut det som skjer her (for eksempel ved å sende
// brukeren til /desk/enk-norge/salg/ny i stedet for å åpne dialogen).

// Skjemaene trenger MVA-statusen, og den er ikke hentet når siden åpnes rett på et bilag.
async function with_dashboard(app, open) {
	await app.load_dashboard();
	open();
}

export const actions = {
	new_sale: (app) => with_dashboard(app, () => app.legacy.open_sale_dialog(app.company())),
	edit_sale: (app, doc) => with_dashboard(app, () => app.legacy.open_sale_dialog(doc.company, doc.edit, doc.name)),
	new_purchase: (app) => with_dashboard(app, () => app.legacy.open_purchase_dialog(app.company())),
	edit_purchase: (app, doc) => with_dashboard(app, () => app.legacy.open_purchase_dialog(doc.company, doc.edit, doc.name)),
	new_customer: (app, on_created) => app.legacy.open_customer_dialog(on_created),
	edit_customer: (app, customer, on_saved) => app.legacy.open_customer_dialog(on_saved, customer),
	new_supplier: (app, on_created) => app.legacy.open_supplier_dialog(on_created),
	edit_supplier: (app, supplier, on_saved) => app.legacy.open_supplier_dialog(on_saved, supplier),
	log_hours: (app) => app.legacy.open_log_hours_dialog(app.company()),
	invoice_hours: (app) => app.legacy.open_invoice_hours_dialog(app.company()),
};
