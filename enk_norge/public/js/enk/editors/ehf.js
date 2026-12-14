// EHF i bilagsvisningen: kontroll før bokføring, godkjenning før sending og status etterpå.
// Sendingen går gjennom Recommand (enk_norge.peppol). Status hentes av serveren hvert kvarter.
import { esc, format_money, user_date } from "../format.js";
import { download_invoice_pdf } from "./common.js";
import { open_panel } from "./panel.js";

const when = (value) => (value ? `${user_date(value.slice(0, 10))} ${value.slice(11, 16)}` : "");

function call(method, args, freeze_message) {
	return frappe.call({ method, args, freeze: Boolean(freeze_message), freeze_message }).then((response) => response.message);
}

// Gir en tom blokk som fylles når status og kontroll er hentet. on_ready(info) kalles med svaret fra
// ehf_readiness når fakturaen kan sendes, så bilagsvisningen kan gjøre «Send EHF» til hovedhandling.
export function ehf_block(doc, { reload, guard, on_ready }) {
	const el = $(`<section class="enk-side-block enk-ehf" hidden></section>`);
	if (doc.doctype !== "Sales Invoice" || doc.docstatus === 2) return el;
	const status = doc.ehf?.status;
	const show = (html) => el.html(`<h2>${esc(__("EHF"))}</h2>${html}`).prop("hidden", false);
	const action = (label, handler, primary = false) => $(`<button type="button" class="btn ${primary ? "btn-primary" : "btn-default"} btn-sm">${esc(label)}</button>`).on("click", handler);

	if (status === "Delivered") {
		show(`<p>${esc(__("Levert til {0} ({1}) {2}.", [doc.party, doc.ehf.recipient, when(doc.ehf.sent_at)]))}</p>${file_link(doc)}`);
		return el;
	}
	if (status === "Pending") {
		show(`<p>${esc(__("Sendt {0}. Venter på kvittering fra mottakerens aksesspunkt.", [when(doc.ehf.sent_at)]))}</p>${file_link(doc)}`);
		el.append(action(__("Oppdater status"), () => call("enk_norge.peppol.refresh_ehf", { name: doc.name }, __("Henter status")).then(reload)));
		return el;
	}
	if (status === "Sending" || status === "Unknown") {
		show(`<p class="enk-mail-error" role="alert">${esc(__("Det er uavklart om fakturaen kom fram."))} ${esc(doc.ehf.error || "")}</p>
			<p class="enk-help">${esc(__("«Prøv igjen» sjekker først om fakturaen er mottatt, og sender ellers samme forsendelse. Kunden kan ikke få den to ganger."))}</p>`);
		el.append(
			action(__("Prøv igjen"), () => call("enk_norge.peppol.retry_ehf", { name: doc.name }, __("Sjekker sendingen")).then(reload), true),
			" ",
			action(__("Merk som ikke levert"), () => frappe.confirm(
				__("Bruk dette bare når du har sjekket hos Recommand og med kunden at fakturaen ikke kom fram. Den kan da sendes på nytt."),
				() => call("enk_norge.peppol.give_up_ehf", { name: doc.name }).then(reload),
			)),
		);
		return el;
	}
	if (status === "Failed") show(`<p class="enk-mail-error" role="alert">${esc(__("Sendingen feilet:"))} ${esc(doc.ehf.error || "")}</p>`);

	call("enk_norge.peppol.ehf_readiness", { name: doc.name }).then((info) => {
		if (!guard() || !info.configured) return;
		const failed = status === "Failed" ? el.find(".enk-mail-error").prop("outerHTML") : "";
		if (info.reachable === false) {
			if (failed) show(`${failed}<p class="enk-help">${esc(__("Kunden står ikke lenger i Peppol-katalogen. Send på e-post."))}</p>`);
			return;
		}
		if (info.reachable === null) {
			show(`${failed}<p class="enk-help">${esc(__("Fikk ikke sjekket om kunden tar imot EHF. Prøv igjen senere."))}</p>`);
			return;
		}
		if (!info.supported) {
			show(`${failed}<p class="enk-help">${esc(__("Kunden står i Peppol, men tar ikke imot denne dokumenttypen. Send på e-post."))}</p>`);
			return;
		}
		const errors = info.errors || [];
		doc._ehf_errors = errors;
		const list = (rows) => `<ul class="enk-missing">${rows.map((text) => `<li>${esc(text)}</li>`).join("")}</ul>`;
		if (doc.docstatus === 0) {
			show(errors.length
				? `<p class="enk-mail-error" role="alert">${esc(__("{0} tar imot EHF. Rett dette før du bokfører, ellers kan fakturaen ikke sendes:", [info.name || __("Kunden")]))}</p>${list(errors)}`
				: `<p>${esc(__("{0} tar imot EHF. Fakturaen er kontrollert og kan sendes når den bokføres.", [info.name || __("Kunden")]))}</p>${playground_html(info)}`);
			if (!errors.length && doc.can_submit) on_ready?.(info);
			return;
		}
		// «Deres ref.» kan settes etter bokføring. Forslaget er forrige referanse eller kontaktpersonen.
		const fix_reference = () => {
			if (!info.missing_reference) return;
			el.append(action(__("Legg inn kundens referanse"), () => frappe.call({ method: "enk_norge.parties.last_reference", args: { customer: doc.party } }).then((response) => {
				const dialog = new frappe.ui.Dialog({
					title: __("Kundens referanse"),
					fields: [
						{ fieldname: "reference", fieldtype: "Data", label: __("Deres ref."), default: response.message || "", description: __("Navnet på kontaktpersonen din hos kunden, eller det de har bedt om, for eksempel et ordrenummer.") },
					],
					primary_action_label: __("Lagre"),
					primary_action: ({ reference }) => {
						if (!(reference || "").trim()) return frappe.msgprint(__("Skriv inn kundens referanse."));
						call("enk_norge.peppol.set_customer_reference", { name: doc.name, reference }, __("Lagrer")).then(() => {
							dialog.hide();
							reload();
						});
					},
				});
				dialog.show();
			}), true));
		};
		if (doc.status === "paid" && !doc.ehf?.status) {
			// Betalt faktura har kunden allerede. En EHF ville blitt en ny faktura i deres system.
			show(`<p>${esc(__("{0} tar imot EHF. Fakturaen er betalt, så den sendes ikke som EHF.", [info.name || __("Kunden")]))}</p>${errors.length ? `<p class="enk-mail-error" role="alert">${esc(__("Den mangler likevel dette, som må være med på neste faktura:"))}</p>${list(errors)}` : ""}`);
			fix_reference();
			return;
		}
		if (errors.length) {
			show(`${failed}<p class="enk-mail-error" role="alert">${esc(__("EHF-en har feil og kan ikke sendes:"))}</p>${list(errors)}`);
			fix_reference();
			return;
		}
		show(`${failed}<p>${esc(__("{0} tar imot EHF.", [info.name || __("Kunden")]))}</p>${playground_html(info)}`);
		on_ready?.(info);
	}).catch(() => {});
	return el;
}

function playground_html(info) {
	return info.playground ? `<p class="enk-mail-error enk-ehf-warning" role="alert">${esc(__("Testmodus: Recommand-nøkkelen hører til et testteam. Fakturaen når ikke kunden."))}</p>` : "";
}

function file_link(doc) {
	return doc.ehf?.file ? `<p><a href="${esc(doc.ehf.file)}" download>${esc(__("Last ned sendt EHF (XML)"))}</a></p>` : "";
}

// Godkjenning før sending. Viser mottaker og beløp, med PDF-en som følger med EHF-en.
// En kladd bokføres først og sendes deretter, i samme klikk.
export function open_ehf_panel(doc, info, on_sent) {
	const kind = doc.is_return ? __("kreditnota") : __("faktura");
	const draft = doc.docstatus === 0;
	open_panel({
		title: draft
			? __("Bokfør og send {0} som EHF", [doc.name])
			: doc.is_return ? __("Send kreditnota {0} som EHF", [doc.name]) : __("Send faktura {0} som EHF", [doc.name]),
		submit_label: draft ? __("Bokfør og send EHF") : __("Send EHF"),
		build(body) {
			const rows = [
				[__("Mottaker"), info.name || doc.party],
				[__("Peppol-adresse"), info.address],
				[__("Beløp"), format_money(doc.grand_total, doc.currency)],
				[__("Forfall"), doc.due_date && user_date(doc.due_date)],
			].filter(([, value]) => value);
			const preview = $(`<button type="button" class="btn btn-default btn-sm">${esc(__("Forhåndsvis PDF"))}</button>`).on("click", () => download_invoice_pdf(doc));
			body.append(
				playground_html(info),
				`<dl class="enk-facts">${rows.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl>`,
				`<p class="enk-help">${esc(draft
					? __("Fakturaen bokføres og går rett inn i kundens regnskapssystem, med PDF-en som vedlegg. Etterpå kan den ikke endres eller trekkes tilbake; feil rettes med kreditnota.")
					: __("Denne {0}en går rett inn i kundens regnskapssystem, med PDF-en som vedlegg. Den kan ikke trekkes tilbake; feil rettes med kreditnota.", [kind]))}</p>`,
				(info.warnings || []).length ? `<ul class="enk-missing">${info.warnings.map((text) => `<li>${esc(text)}</li>`).join("")}</ul>` : "",
				preview,
			);
			return {
				check: () => true,
				async submit(ctx) {
					if (draft) {
						try {
							await frappe.call({ method: "enk_norge.documents.submit_document", args: { doctype: doc.doctype, name: doc.name, vat_pending: 0 }, freeze: true, freeze_message: __("Bokfører") });
						} catch (error) {
							// Feilmeldingen fra bokføringen er allerede vist. Ingenting er sendt.
							ctx.close();
							on_sent?.();
							return;
						}
					}
					let result;
					try {
						result = await call("enk_norge.peppol.send_ehf", { name: doc.name }, __("Sender EHF"));
					} catch (error) {
						// Kladden er bokført selv om sendingen ble stoppet. Vis bilaget slik det er nå.
						if (!draft) throw error;
						ctx.close();
						on_sent?.();
						return;
					}
					ctx.close();
					if (result.status === "Failed") {
						frappe.msgprint({ title: __("EHF ble ikke sendt"), message: esc(result.error || ""), indicator: "red" });
					} else if (result.status === "Unknown" || result.status === "Sending") {
						frappe.msgprint({ title: __("Uavklart sending"), message: esc(__("Fikk ikke bekreftet at fakturaen kom fram. Bruk «Prøv igjen» på fakturaen.")), indicator: "orange" });
					} else {
						frappe.show_alert({ message: __("Sendt som EHF."), indicator: "green" });
					}
					on_sent?.(result);
				},
			};
		},
	});
}
