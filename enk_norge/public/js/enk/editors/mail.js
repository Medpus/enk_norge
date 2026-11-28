// Panel for e-post fra bilaget: faktura, kreditnota og purring. Teksten er forhåndsutfylt fra serveren.
import { check_fields, field, form_section } from "../forms.js";
import { esc } from "../format.js";
import { download_invoice_pdf } from "./common.js";
import { open_panel } from "./panel.js";

// kind: "invoice" | "reminder". on_sent kalles etter at e-posten er sendt.
export async function open_mail_panel(doc, kind, on_sent) {
	const response = await frappe.call({
		method: "enk_norge.mailing.mail_defaults",
		args: { doctype: doc.doctype, name: doc.name, kind },
	});
	const defaults = response.message;
	const reminder = kind === "reminder";
	const title = reminder ? __("Send purring på {0}", [doc.name]) : doc.is_return ? __("Send kreditnota {0}", [doc.name]) : __("Send faktura {0}", [doc.name]);
	if (!defaults.can_send) {
		open_panel({
			title,
			submit_label: __("Last ned PDF"),
			build(body) {
				body.append(`<p class="enk-mail-error" role="alert">${esc(defaults.error || __("E-post kan ikke sendes herfra."))}</p>`);
				return {
					check: () => true,
					submit(ctx) {
						download_invoice_pdf(doc);
						ctx.close();
					},
				};
			},
		});
		return;
	}
	open_panel({
		title,
		submit_label: __("Send e-post"),
		build(body) {
			const to = field({ name: "recipients", label: __("Til"), required: true, value: (defaults.recipients || []).join(", "), help: __("Skill flere adresser med komma.") });
			const subject = field({ name: "subject", label: __("Emne"), required: true, value: defaults.subject });
			const message = field({ type: "textarea", name: "message", label: __("Melding"), required: true, rows: 9, value: defaults.message });
			const grid = form_section();
			to.el.addClass("is-wide");
			subject.el.addClass("is-wide");
			message.el.addClass("is-wide");
			grid.body.append(to.el, subject.el, message.el);
			body.append(grid.el, `<p class="enk-help">${esc(__("{0} sendes som vedlegg. Avsender er {1}.", [defaults.filename, defaults.sender]))}</p>`);
			return {
				check: () => check_fields([to, subject, message]),
				async submit(ctx) {
					const sent = await frappe.call({
						method: reminder ? "enk_norge.mailing.send_reminder" : "enk_norge.mailing.send_invoice",
						args: { name: doc.name, recipients: to.get(), subject: subject.get(), message: message.get() },
						freeze: true,
						freeze_message: __("Sender e-post"),
					});
					ctx.close();
					frappe.show_alert({ message: __("Sendt til {0}.", [frappe.utils.escape_html(sent.message.recipients.join(", "))]), indicator: "green" });
					on_sent?.(sent.message);
				},
			};
		},
	});
}
