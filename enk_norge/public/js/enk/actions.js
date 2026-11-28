// Handlinger som åpner skjemaer. Alle seksjoner går gjennom denne tabellen.
// Faktura, kjøp og timer er egne sider. Kunde og leverandør åpnes som et lite panel.
import { open_customer_panel, open_supplier_panel } from "./editors/party.js";

export const actions = {
	new_sale: (app) => app.go(["salg", "ny"]),
	edit_sale: (app, doc) => app.go(["salg", doc.name, "rediger"]),
	new_purchase: (app) => app.go(["kjop", "ny"]),
	edit_purchase: (app, doc) => app.go(["kjop", doc.name, "rediger"]),
	new_customer: (app, on_created) => open_customer_panel(on_created),
	edit_customer: (app, customer, on_saved) => open_customer_panel(on_saved, customer),
	new_supplier: (app, on_created) => open_supplier_panel(on_created),
	edit_supplier: (app, supplier, on_saved) => open_supplier_panel(on_saved, supplier),
	log_hours: (app) => app.go(["timer"]),
	invoice_hours: (app) => app.go(["timer"]),
};
