// Et lite, fokusert panel for korte oppgaver midt i en annen flyt: ny kunde, send e-post, fakturer timer.
// build(body, ctx) tegner feltene og gir { check(): boolean, submit(ctx): Promise | void }.
// ctx: { close(), dialog }. Panelet lukkes av submit via ctx.close().
export function open_panel({ title, submit_label, build, secondary_label = __("Avbryt"), size = "" }) {
	const dialog = new frappe.ui.Dialog({
		title,
		size,
		fields: [{ fieldtype: "HTML", fieldname: "body" }],
		primary_action_label: submit_label,
		primary_action: async () => {
			if (!form.check()) return;
			const button = dialog.get_primary_btn();
			button.prop("disabled", true);
			try {
				await form.submit(ctx);
			} finally {
				button.prop("disabled", false);
			}
		},
		secondary_action_label: secondary_label,
		secondary_action: () => dialog.hide(),
	});
	dialog.$wrapper.addClass("enk-panel-dialog");
	const body = $(`<div class="enk-panel-body"></div>`).appendTo(dialog.get_field("body").$wrapper);
	const ctx = { dialog, close: () => dialog.hide() };
	const form = build(body, ctx);
	// Enter i et enlinjefelt sender skjemaet, som i et vanlig skjema.
	body.on("keydown", "input:not([type=file]):not([role=combobox])", (event) => {
		if (event.key === "Enter") {
			event.preventDefault();
			dialog.get_primary_btn().trigger("click");
		}
	});
	dialog.show();
	// På berøringsskjerm åpner autofokus tastaturet over skjemaet.
	if (!window.matchMedia("(pointer: coarse)").matches) dialog.$wrapper.one("shown.bs.modal", () => body.find("input, textarea, select").filter(":visible").first().trigger("focus"));
	return dialog;
}
