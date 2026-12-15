// Bilagsvisning: dokumentet til venstre (opplysninger, linjer, summer), status og handlinger til høyre.
// På mobil kommer høyrekolonnen først, med neste steg øverst.
import { actions } from "../actions.js";
import { page_header, skeleton_rows, state_block } from "../components.js";
import { download_invoice_pdf } from "../editors/common.js";
import { journal_route } from "../editors/journal.js";
import { ehf_block, open_ehf_panel } from "../editors/ehf.js";
import { open_mail_panel } from "../editors/mail.js";
import { display_number, doctype_label, document_href, esc, format_hours, format_money, status_label, user_date } from "../format.js";

export function render_document(app, [doctype, name]) {
	const guard = app.guard();
	const section = app.resolve(["bilag", doctype]);
	const back = { label: section.label, route: section.slug ? [section.slug] : [] };
	app.body.append(page_header({ title: __("Bilag"), back }), `<div class="enk-skeleton-page">${skeleton_rows(4)}</div>`);
	frappe.call({
		method: "enk_norge.documents.get_document",
		args: { doctype, name },
		callback: (response) => {
			if (!guard()) return;
			draw(app, response.message, back);
		},
		error: () => {
			if (!guard()) return;
			app.body.empty().append(
				page_header({ title: __("Fant ikke bilaget"), back }),
				state_block({ title: __("Fant ikke bilaget"), text: __("Det kan være slettet, eller du mangler tilgang."), action_label: back.label, onaction: () => app.go(back.route) }),
			);
		},
	});
}

function draw(app, doc, back) {
	const guard = app.guard();
	const is_invoice = ["Sales Invoice", "Purchase Invoice"].includes(doc.doctype);
	const needs_receipt = doc.doctype === "Purchase Invoice" && doc.docstatus === 0 && !doc.attachments.some((file) => file.is_private);
	const label = doctype_label(doc.doctype, doc);
	app.page.set_title(`${label} ${doc.name}`);
	app.body.empty().append(page_header({ title: doc.party || doc.description || label, subtitle: `${label} ${display_number(doc.name, doc.bill_no)}`, back }));
	const sheet = $(`<article class="enk-surface enk-sheet" aria-label="${esc(__("Bilaget"))}">${facts_html(doc)}${lines_html(doc, is_invoice)}${totals_html(doc, is_invoice)}</article>`);
	const side = $(`<aside class="enk-side" aria-label="${esc(__("Status og handlinger"))}"></aside>`);
	app.body.append($(`<div class="enk-doc-grid"></div>`).append(sheet, side));
	const reload = () => app.route();
	const open_created = (created) => {
		if (created?.doctype && created?.name) {
			frappe.show_alert({ message: __("Kladden er laget. Kontroller og bokfør den."), indicator: "blue" });
			app.open_document(created.doctype, created.name);
		} else {
			reload();
		}
	};
	side.append(
		`<div class="enk-side-status">${status_label(doc.status, doc.payment_method)}</div>`,
		guidance(doc, needs_receipt),
		`<div class="enk-journal-missing"></div>`,
		step_buttons(app, doc, next_steps(doc, needs_receipt), { reload, open_created }),
		ehf_block(doc, {
			reload,
			guard,
			// Kunden tar imot EHF: «Send EHF» blir hovedhandlingen, e-post blir et alternativ.
			on_ready: (info) => {
				const next = side.find(".enk-next");
				if (doc.docstatus === 0) {
					// Kladd som er klar: kontroller, bokfør og send i ett. «Bokfør» alene står igjen ved siden av.
					next.children(".btn-primary[data-step=submit]").removeClass("btn-primary").addClass("btn-default");
					next.prepend($(`<button type="button" class="btn btn-primary">${esc(__("Bokfør og send EHF"))}</button>`).on("click", () => open_ehf_panel(doc, info, reload)));
					return;
				}
				// Er hovedhandlingen å sende eller laste ned fakturaen, tar EHF over den plassen.
				const sending = next.children(".btn-primary[data-step=send], .btn-primary[data-step=pdf]");
				// Er fakturaen alt sendt på e-post, er EHF bare et alternativ, ikke hovedhandlingen.
				const main = sending.length || (!next.children(".btn-primary").length && !doc.sent_at);
				sending.removeClass("btn-primary").addClass("btn-default");
				next.children("[data-step=send]").text(__("Send på e-post i stedet"));
				if (main && doc.docstatus === 1 && ["unpaid", "overdue"].includes(doc.status)) side.find(".enk-guidance").first().text(__("Fakturaen er bokført. Send den som EHF; den går rett inn i kundens regnskapssystem. Trykk «Merk som betalt» når pengene kommer inn."));
				next.prepend($(`<button type="button" class="btn ${main ? "btn-primary" : "btn-default"}">${esc(__("Send EHF"))}</button>`).on("click", () => open_ehf_panel(doc, info, reload)));
			},
		}),
		payments_html(doc),
		mail_log_html(doc),
		attachments_html(doc, needs_receipt),
		footer_html(doc),
	);
	if (doc.doctype === "Journal Entry" && doc.docstatus === 0 && doc.edit) {
		frappe.call({
			method: "enk_norge.journal.other_entry_status",
			args: { name: doc.name },
			callback: (response) => {
				if (!guard()) return;
				const missing = response.message?.missing || [];
				if (missing.length) {
					side.find(".enk-journal-missing").html(`<p class="enk-guidance">${esc(__("Dette mangler før bilaget kan bokføres:"))}</p><ul class="enk-missing">${missing.map((text) => `<li>${esc(text)}</li>`).join("")}</ul>`);
				}
			},
		});
	}
	side.find(".enk-upload-input").on("change", (event) => upload(doc, event.target, side, reload));
	side.find("[data-delete]").on("click", () => frappe.confirm(
		doc.recurring?.first
			? __("Vil du slette kladden? Den er første måned i den faste fakturaen «{0}», og den faste fakturaen slettes også hvis ingen andre måneder er laget.", [esc(doc.recurring.title)])
			: __("Vil du slette kladden? Den er ikke bokført, så ingenting i regnskapet endres."),
		() => frappe.call({
			method: "enk_norge.documents.delete_draft",
			args: { doctype: doc.doctype, name: doc.name },
			freeze: true,
			callback: (response) => {
				frappe.show_alert({
					message: response.message?.recurring_deleted ? __("Kladden og den faste fakturaen er slettet.") : __("Kladden er slettet."),
					indicator: "green",
				});
				app.go(back.route);
			},
		}),
	));
}

function facts_html(doc) {
	const rows = [
		doc.party && [doc.doctype === "Purchase Invoice" ? __("Leverandør") : doc.doctype === "Sales Invoice" ? __("Kunde") : __("Motpart"), doc.party],
		doc.bill_no && [__("Leverandørens bilagsnr."), doc.bill_no],
		doc.posting_date && [__("Dato"), user_date(doc.posting_date)],
		doc.due_date && doc.doctype === "Sales Invoice" && [__("Forfall"), user_date(doc.due_date)],
		doc.return_against && [__("Korrigerer"), doc.return_against],
		doc.reference_no && [__("Bankreferanse"), doc.reference_no],
		doc.description && [__("Forklaring"), doc.description],
	].filter(Boolean);
	return `<dl class="enk-facts">${rows.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl>`;
}

function lines_html(doc, is_invoice) {
	const money = (value) => esc(format_money(value, doc.currency));
	if (doc.doctype === "Journal Entry") {
		return `<table class="enk-lines"><thead><tr><th>${__("Konto")}</th><th class="is-amount">${__("Debet")}</th><th class="is-amount">${__("Kredit")}</th></tr></thead>
			<tbody>${doc.lines.map((line) => `<tr><td>${esc(line.description)}</td><td class="is-amount" data-label="${__("Debet")}">${Number(line.debit) ? money(line.debit) : ""}</td><td class="is-amount" data-label="${__("Kredit")}">${Number(line.credit) ? money(line.credit) : ""}</td></tr>`).join("")}</tbody></table>`;
	}
	if (!doc.lines.length) return "";
	return `<table class="enk-lines"><thead><tr><th>${__("Beskrivelse")}</th>${is_invoice ? `<th class="is-amount">${__("Antall")}</th><th class="is-amount">${__("Pris")}</th>` : ""}<th class="is-amount">${__("Beløp")}</th></tr></thead>
		<tbody>${doc.lines.map((line) => `<tr><td>${esc(line.description || "")}</td>${is_invoice ? `<td class="is-amount" data-label="${__("Antall")}">${esc(format_hours(line.qty))}</td><td class="is-amount" data-label="${__("Pris")}">${money(line.rate)}</td>` : ""}<td class="is-amount" data-label="${__("Beløp")}">${line.currency ? esc(format_money(line.amount, line.currency)) : money(line.amount)}</td></tr>`).join("")}</tbody></table>`;
}

function totals_html(doc, is_invoice) {
	const rows = is_invoice
		? [[__("Ekskl. MVA"), doc.net_total], [__("MVA"), doc.tax_total], [__("Totalt"), doc.grand_total], ...(doc.docstatus === 1 && !doc.is_return ? [[__("Gjenstår å betale"), doc.outstanding_amount]] : [])]
		: [[__("Beløp"), doc.grand_total]];
	return `<dl class="enk-totals">${rows.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(format_money(value, doc.currency))}</dd></div>`).join("")}</dl>`;
}

function guidance(doc, needs_receipt) {
	let text = "";
	const future = doc.doctype === "Sales Invoice" && doc.docstatus === 0 && doc.posting_date > frappe.datetime.get_today();
	if (doc.docstatus === 0 && doc.recurring?.first) {
		text = __("Første måned i den faste fakturaen «{0}». Neste måned lages som kladd du kontrollerer.", [doc.recurring.title]);
	} else if (doc.docstatus === 0 && doc.recurring) {
		text = __("Laget automatisk fra den faste fakturaen «{0}». Kontroller den, og bokfør og send når alt stemmer.", [doc.recurring.title]);
	} else if (doc.docstatus === 0) {
		text = needs_receipt
			? __("Legg ved bilde eller PDF av kvitteringen. Deretter kan du bokføre.")
			: __("Dette er en kladd. Kontroller opplysningene og bokfør når alt stemmer.");
		if (doc.doctype === "Sales Invoice") {
			text += " " + __("Etter bokføring kan du sende fakturaen på e-post eller laste ned PDF-en.");
			if (["Bank", "Card", "Vipps"].includes(doc.payment_method)) {
				const way = { Bank: __("bank"), Card: __("kort"), Vipps: "Vipps" }[doc.payment_method];
				text += " " + __("Salget er betalt med {0}. Betalingen registreres sammen med fakturaen når du bokfører.", [way]);
			}
		} else if (doc.doctype === "Purchase Invoice" && doc.payment_method === "Private") {
			text += " " + __("Når du bokfører, registreres betalingen med egne penger på kvitteringsdatoen.");
		} else if (doc.doctype === "Purchase Invoice" && doc.payment_method === "Bank") {
			text += " " + __("Når du bokfører, registreres betalingen fra foretakskontoen på kvitteringsdatoen.");
		}
	} else if (["unpaid", "overdue"].includes(doc.status)) {
		text = doc.doctype === "Sales Invoice" && ["Pending", "Delivered"].includes(doc.ehf?.status)
			? __("Fakturaen er sendt som EHF. Trykk «Merk som betalt» når pengene kommer inn.")
			: doc.doctype === "Sales Invoice"
			? __("Fakturaen er bokført. Send den til kunden på e-post, eller last ned PDF-en. Trykk «Merk som betalt» når pengene kommer inn.")
			: __("Kjøpet er bokført. Trykk «Merk som betalt» når det er betalt.");
	}
	if (future) text += " " + __("Fakturadatoen er {0}. Du kan bokføre og sende den fra den dagen.", [user_date(doc.posting_date)]);
	return text ? `<p class="enk-guidance">${esc(text)}</p>` : "";
}

// Ett tydelig neste steg (primær) og de øvrige handlingene.
function next_steps(doc, needs_receipt) {
	const primary = [];
	const other = [];
	const open = doc.docstatus === 1 && ["unpaid", "overdue"].includes(doc.status);
	if (needs_receipt) primary.push({ key: "receipt" });
	else if (doc.docstatus === 0 && doc.can_submit) primary.push({ key: "submit" });
	const posted_sale = doc.doctype === "Sales Invoice" && doc.docstatus === 1;
	if (open && posted_sale && !doc.is_return && !doc.sent_at) primary.push({ key: doc.can_send === false ? "pdf" : "send" });
	if (open) primary.push({ key: (doc.currency || "NOK") === "NOK" ? "mark-paid" : "bank-payment" });
	if (doc.docstatus === 1 && Number(doc.tax_pool_remaining) > 0 && doc.tax_pool_year_open !== false) (primary.length ? other : primary).push({ key: "tax-pool" });
	if (doc.edit || doc.hours_edit) other.push({ key: "edit" });
	if (doc.doctype === "Sales Invoice" && !(primary.length && primary[0].key === "pdf")) other.push({ key: "pdf" });
	if (posted_sale && !(primary.length && primary[0].key === "send")) other.push({ key: "send" });
	if (posted_sale && doc.status === "overdue" && !doc.is_return) other.push({ key: "remind" });
	if (doc.docstatus === 1 && ["Sales Invoice", "Purchase Invoice"].includes(doc.doctype) && !doc.is_return) {
		if (doc.deferred && doc.doctype === "Sales Invoice") other.push({ key: "next-period" }, { key: "recognize" });
		if (doc.doctype === "Sales Invoice" && !doc.recurring) other.push({ key: "recurring" });
		other.push({ key: "credit-note" });
	}
	return { primary: primary.slice(0, 1), other: [...primary.slice(1), ...other] };
}

const LABELS = () => ({
	"receipt": __("Legg ved kvittering"),
	"submit": __("Bokfør"),
	"mark-paid": __("Merk som betalt"),
	"bank-payment": __("Registrer betaling i valuta"),
	"tax-pool": __("Legg i saldogruppe"),
	"edit": __("Rediger kladd"),
	"pdf": __("Last ned PDF"),
	"send": __("Send på e-post"),
	"remind": __("Send purring"),
	"next-period": __("Lag faktura for neste periode"),
	"recognize": __("Registrer opptjent inntekt"),
	"credit-note": __("Lag kreditnota"),
	"recurring": __("Gjør til fast faktura"),
});

// Kort forklaring under handlinger som er vanskelige å forstå ut fra navnet alene.
const HINTS = () => ({
	"next-period": __("Kopierer fakturaen til en ny kladd for neste periode."),
	"recurring": __("Lager en faktura som går ut hver måned, med samme kunde og linjer."),
	"recognize": __("Forskuddet regnes som inntekt etter hvert som du leverer. Dette lager et bilag for det som er levert så langt."),
});

// Bekreftelse med handlingsnavn på primærknappen i stedet for Frappes «Ja/Nei».
function confirm_dialog({ title, html, primary, onconfirm }) {
	const dialog = new frappe.ui.Dialog({
		title,
		fields: [{ fieldtype: "HTML", fieldname: "body", options: `<p>${html}</p>` }],
		primary_action_label: primary,
		primary_action: () => {
			dialog.hide();
			onconfirm();
		},
		secondary_action_label: __("Avbryt"),
		secondary_action: () => dialog.hide(),
	});
	dialog.show();
}

function step_buttons(app, doc, steps, { reload, open_created }) {
	const labels = LABELS();
	if (doc.doctype === "Sales Invoice" && doc.docstatus === 0) labels.pdf = __("Forhåndsvis PDF");
	if (doc.is_return) labels.send = __("Send kreditnota");
	else if ((doc.mail_log || []).some((entry) => entry.kind !== "reminder")) labels.send = __("Send på nytt");
	const hints = HINTS();
	const legacy = app.legacy;
	// Bokføring. Passerer salget 50 000-grensen, nekter serveren til brukeren bekrefter at registreringen følges opp.
	const submit = (vat_pending) => frappe.call({
		method: "enk_norge.documents.submit_document",
		args: { doctype: doc.doctype, name: doc.name, vat_pending: vat_pending ? 1 : 0 },
		freeze: true,
		freeze_message: __("Bokfører"),
		silent: true,
		callback: () => {
			frappe.show_alert({ message: __("Bokført."), indicator: "green" });
			reload();
		},
		error: (response) => {
			let messages = [];
			try {
				messages = JSON.parse((response?.responseJSON || response)?._server_messages || "[]").map((item) => JSON.parse(item).message);
			} catch (error) {
				messages = [];
			}
			const text = messages.join("<br>") || __("Bokføringen feilet. Prøv igjen.");
			if (doc.doctype === "Sales Invoice" && !vat_pending && text.includes("MVA-registrering følges opp")) {
				confirm_dialog({
					title: __("Bokfør uten MVA"),
					html: `${text}<br><br>${__("Vil du bokføre salget uten MVA og følge opp registreringen?")}`,
					primary: __("Bokfør uten MVA"),
					onconfirm: () => submit(true),
				});
			} else {
				frappe.msgprint({ title: __("Kan ikke bokføre"), message: text, indicator: "red" });
			}
		},
	});
	const handlers = {
		"submit": () => confirm_dialog({
			title: __("Bokfør"),
			html: esc(__("Bokfører {0} for {1}. Når bilaget er bokført, kan det ikke endres eller slettes. Feil rettes med kreditnota.", [format_money(doc.grand_total, doc.currency), doc.party || display_number(doc.name, doc.bill_no)]))
				+ ((doc._ehf_errors || []).length ? `<br><br><strong>${esc(__("EHF-kontrollen har feil. Bokføres fakturaen nå, kan den ikke sendes som EHF."))}</strong>` : ""),
			primary: __("Bokfør"),
			onconfirm: () => submit(false),
		}),
		"pdf": () => download_invoice_pdf(doc),
		"send": () => open_mail_panel(doc, "invoice", reload),
		"remind": () => open_mail_panel(doc, "reminder", reload),
		"bank-payment": () => window.enk_norge_actions.bank_payment(doc, open_created),
		"mark-paid": () => legacy.open_mark_paid_dialog(doc, reload),
		"credit-note": () => window.enk_norge_actions.credit_note(doc, open_created),
		"recurring": () => app.go(["salg", "faste", "ny", { fra: doc.name }]),
		"recognize": () => window.enk_norge_actions.recognize_revenue(doc, open_created),
		"tax-pool": () => legacy.open_add_to_tax_pool_dialog(doc, reload),
		"edit": () => {
			if (doc.doctype === "Sales Invoice") actions.edit_sale(app, doc);
			else if (doc.doctype === "Purchase Invoice") actions.edit_purchase(app, doc);
			else app.go(journal_route(doc.name));
		},
		"next-period": () => frappe.call({
			method: "enk_norge.documents.create_next_period",
			args: { name: doc.name },
			freeze: true,
			callback: (response) => open_created(response.message),
		}),
	};
	const button = ({ key }, primary) => (key === "receipt"
		? `<label class="btn ${primary ? "btn-primary" : "btn-default"} enk-upload">${esc(labels[key])}
			<input type="file" accept="image/*,application/pdf" class="enk-upload-input" aria-label="${esc(__("Velg bilde eller PDF av kvitteringen"))}"></label>`
		: primary
			? `<button type="button" class="btn btn-primary" data-step="${key}">${esc(labels[key])}</button>`
			: `<button type="button" class="enk-action" data-step="${key}"><span class="enk-action-text"><span>${esc(labels[key])}</span>${hints[key] ? `<small>${esc(hints[key])}</small>` : ""}</span>${frappe.utils.icon("right", "sm")}</button>`);
	const el = $(`<div class="enk-next">
		${steps.primary.map((step) => button(step, true)).join("")}
		${steps.other.length ? `<ul class="enk-actionlist" aria-label="${esc(__("Flere handlinger"))}">${steps.other.map((step) => `<li>${button(step, false)}</li>`).join("")}</ul>` : ""}
	</div>`);
	el.find("[data-step]").on("click", (event) => handlers[$(event.currentTarget).attr("data-step")]());
	return el;
}

function payments_html(doc) {
	if (!(doc.payments || []).length) return "";
	return `<section class="enk-side-block"><h2>${__("Betalinger")}</h2><ul>${doc.payments.map((payment) => `<li>
		<a href="${esc(document_href(payment.doctype, payment.name))}" data-enk-document="${esc(JSON.stringify([payment.doctype, payment.name]))}">${payment.doctype === "Journal Entry" ? __("Med egne penger") : doc.doctype === "Sales Invoice" ? __("Innbetalt") : __("Fra bankkontoen")} ${esc(user_date(payment.posting_date))}</a>
		<span class="enk-muted">${esc(payment.name)}</span></li>`).join("")}</ul></section>`;
}

function mail_log_html(doc) {
	if (!(doc.mail_log || []).length) return "";
	const when = (value) => `${user_date(value.slice(0, 10))} ${value.slice(11, 16)}`;
	return `<section class="enk-side-block"><h2>${__("Sendt på e-post")}</h2><ul>${doc.mail_log.map((entry) => `<li>
		${esc(entry.kind === "reminder" ? __("Purring") : doc.is_return ? __("Kreditnota") : __("Faktura"))} ${esc(when(entry.sent_at))}
		<span class="enk-muted">${esc(entry.recipients || "")}</span></li>`).join("")}</ul></section>`;
}

function attachments_html(doc, needs_receipt) {
	// Vedleggene er nedlastingsrader i samme stil som handlingene.
	const row = (href, name, hint) => `<li><a class="enk-action enk-file" href="${esc(href)}" download="${esc(name)}">
		<span class="enk-action-text"><span>${esc(name)}</span>${hint ? `<small>${esc(hint)}</small>` : ""}</span>
		<span class="enk-file-get">${frappe.utils.icon("download", "sm")}<span class="sr-only">${__("Last ned")}</span></span></a></li>`;
	const rows = [
		...doc.attachments.map((file) => row(encodeURI(file.file_url), file.file_name || file.file_url.split("/").pop(), file.is_private ? "" : __("Offentlig fil"))),
	];
	return `<section class="enk-side-block"><h2>${__("Vedlegg")}</h2>
		${rows.length
			? `<ul class="enk-actionlist enk-filelist" aria-label="${esc(__("Vedlegg"))}">${rows.join("")}</ul>`
			: `<p class="enk-muted">${doc.doctype === "Purchase Invoice" ? __("Legg ved kvitteringen eller fakturaen fra leverandøren.") : __("Ingen vedlegg.")}</p>`}
		${needs_receipt ? "" : `<label class="btn btn-default btn-sm enk-upload">${doc.doctype === "Purchase Invoice" ? __("Legg ved flere filer") : __("Legg ved fil")}
			<input type="file" accept="image/*,application/pdf" class="enk-upload-input" aria-label="${esc(__("Velg fil"))}"></label>`}
		<p class="enk-upload-status enk-muted" role="status"></p>
	</section>`;
}

function footer_html(doc) {
	return `<footer class="enk-side-footer">
		${doc.can_delete ? `<button class="btn btn-default btn-sm text-danger" type="button" data-delete>${__("Slett kladden")}</button>` : ""}
		<a class="enk-erpnext-link" href="/desk/${frappe.router.slug(doc.doctype)}/${encodeURIComponent(doc.name)}">${__("Åpne i ERPNext")}</a>
	</footer>`;
}

async function upload(doc, input, side, done) {
	const file = input.files?.[0];
	if (!file) return;
	const status = side.find(".enk-upload-status");
	if (file.size > 10 * 1024 * 1024) {
		status.text(__("Filen er større enn 10 MB. Ta et nytt bilde eller lagre som mindre PDF."));
		return;
	}
	status.text(__("Laster opp {0}", [file.name]));
	const form = new FormData();
	form.append("file", file, file.name);
	form.append("is_private", "1");
	form.append("doctype", doc.doctype);
	form.append("docname", doc.name);
	form.append("folder", "Home/Attachments");
	try {
		const response = await fetch("/api/method/upload_file", {
			method: "POST",
			headers: { "X-Frappe-CSRF-Token": frappe.csrf_token, Accept: "application/json" },
			body: form,
		});
		if (!response.ok) throw new Error(response.statusText);
		frappe.show_alert({ message: __("Vedlegget er lagret."), indicator: "green" });
		done();
	} catch (error) {
		status.text(__("Opplastingen feilet. Prøv igjen, eller velg en annen fil."));
	}
}
