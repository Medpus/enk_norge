#!/usr/bin/env node
// ENK-klient for agenter: kaller bare ENK-metodene i Frappe via REST med tokenautentisering.
// Bruk: node enk.mjs call <metode> [json | @fil.json] | upload <fil> [doctype navn] | pdf <doctype> <navn> [utfil]
//       | download <file_url> [utfil] | methods
// Miljø: ENK_URL, ENK_API_KEY, ENK_API_SECRET, valgfritt ENK_HOST_HEADER og ENK_COMPANY.

import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import http from "node:http";
import https from "node:https";

// Genereres fra @frappe.whitelist i appen: [metode, parametre, HTTP-verb]
const METHODS = [
	["enk_norge.api.create_sale", "data", "POST"],
	["enk_norge.api.create_purchase", "data", "POST"],
	["enk_norge.api.pay_purchase_privately", "invoice, posting_date=None", "POST"],
	["enk_norge.api.dashboard", "company", "POST"],
	["enk_norge.api.create_credit_note", "doctype, name, posting_date, private_source_file=", "POST"],
	["enk_norge.bank_reconcile.list_lines", "company, state=open, start=0, limit=50", "POST"],
	["enk_norge.bank_reconcile.link_candidates", "company, bank_transaction", "POST"],
	["enk_norge.bank_reconcile.confirm_match", "company, bank_transaction, doctype, name, fee=0", "POST"],
	["enk_norge.bank_reconcile.link_existing", "company, bank_transaction, doctype, name", "POST"],
	["enk_norge.bank_reconcile.reconcile_owner_transfer", "company, bank_transaction, direction", "POST"],
	["enk_norge.bank_reconcile.reconcile_fee", "company, bank_transaction", "POST"],
	["enk_norge.bank_reconcile.ignore_line", "company, bank_transaction, reason", "POST"],
	["enk_norge.bank_reconcile.undo_reconciliation", "company, bank_transaction", "POST"],
	["enk_norge.bank_reconcile.bank_status", "company", "POST"],
	["enk_norge.bank_reconcile.list_bank_postings", "company, start=0, limit=50", "POST"],
	["enk_norge.banking.import_bank_csv", "company, file_url", "POST"],
	["enk_norge.banking.create_payment", "doctype, name, amount, posting_date, reference, fee=0, bank_amount_nok=None, exchange_rate_source=None, exchange_rate_date=None", "POST"],
	["enk_norge.banking.owner_transfer", "company, amount, posting_date, direction, description, reference", "POST"],
	["enk_norge.billing.create_timesheet_invoice_draft", "data", "POST"],
	["enk_norge.billing.create_subscription_invoice_draft", "data", "POST"],
	["enk_norge.documents.list_documents", "company, kind=all, search=, limit=50, from_date=None, to_date=None, account=None, status=None, party=None, project=None", "POST"],
	["enk_norge.documents.document_counts", "company", "POST"],
	["enk_norge.documents.overview", "company, year=None", "POST"],
	["enk_norge.documents.add_to_tax_pool", "name, saldo_group", "POST"],
	["enk_norge.documents.get_document", "doctype, name", "POST"],
	["enk_norge.documents.submit_document", "doctype, name, vat_pending=0", "POST"],
	["enk_norge.documents.mark_paid", "doctype, name, posting_date, amount=None, method=Bank, fee=0, reference=None", "POST"],
	["enk_norge.documents.delete_draft", "doctype, name", "POST"],
	["enk_norge.documents.create_next_period", "name", "POST"],
	["enk_norge.deferrals.create_revenue_recognition_draft", "company, invoice_name, through_date", "POST"],
	["enk_norge.settlement.create_settlement", "data", "POST"],
	["enk_norge.vat.build_vat_return", "company, period_end, report_type=Ordinary", "POST"],
	["enk_norge.vat.get_vat_return", "company, period_end, report_type=Ordinary", "GET"],
	["enk_norge.vat.create_reverse_charge_draft", "company, period_end, report_type=Ordinary", "POST"],
	["enk_norge.vat.mark_vat_return_manually_filed", "company, period_end, private_receipt_file, report_type=Ordinary", "POST"],
	["enk_norge.hours.open_hours", "company", "POST"],
	["enk_norge.hours.list_hours", "company, state=None, customer=None, from_date=None, to_date=None, project=None", "POST"],
	["enk_norge.hours.log_hours", "data", "POST"],
	["enk_norge.hours.update_hours", "data", "POST"],
	["enk_norge.hours.remove_hours", "timesheet, row", "POST"],
	["enk_norge.hours.update_hours_invoice", "invoice, data", "POST"],
	["enk_norge.hours.invoice_hours", "data", "POST"],
	["enk_norge.journal.list_accounts", "company", "POST"],
	["enk_norge.journal.create_other_entry", "data", "POST"],
	["enk_norge.journal.update_other_entry", "name, data", "POST"],
	["enk_norge.journal.other_entry_status", "name", "POST"],
	["enk_norge.mailing.mail_ready", "", "POST"],
	["enk_norge.mailing.mail_defaults", "doctype, name, kind=None", "POST"],
	["enk_norge.mailing.send_invoice", "name, recipients, subject=None, message=None", "POST"],
	["enk_norge.mailing.send_reminder", "name, recipients, subject=None, message=None", "POST"],
	["enk_norge.mailing.send_quote", "name, recipients, subject=None, message=None", "POST"],
	["enk_norge.einvoice.ehf_check", "name", "POST"],
	["enk_norge.peppol.ehf_readiness", "name", "POST"],
	["enk_norge.peppol.refresh_ehf", "name", "POST"],
	["enk_norge.peppol.set_customer_reference", "name, reference", "POST"],
	["enk_norge.parties.create_customer", "data", "POST"],
	["enk_norge.parties.create_supplier", "data", "POST"],
	["enk_norge.parties.list_parties", "", "POST"],
	["enk_norge.parties.update_customer", "customer, data", "POST"],
	["enk_norge.parties.update_supplier", "supplier, data", "POST"],
	["enk_norge.parties.billing_address", "customer", "POST"],
	["enk_norge.parties.last_reference", "customer", "POST"],
	["enk_norge.products.list_units", "", "POST"],
	["enk_norge.products.list_products", "company, search=, include_disabled=0", "POST"],
	["enk_norge.products.create_product", "data", "POST"],
	["enk_norge.products.update_product", "item_code, data", "POST"],
	["enk_norge.products.set_product_active", "item_code, active", "POST"],
	["enk_norge.projects.list_projects", "company, status=None, search=, customer=None", "POST"],
	["enk_norge.projects.project_detail", "project", "POST"],
	["enk_norge.projects.create_project", "data", "POST"],
	["enk_norge.projects.update_project", "name, data", "POST"],
	["enk_norge.projects.set_project_status", "name, status", "POST"],
	["enk_norge.projects.delete_project", "name", "POST"],
	["enk_norge.quotes.create_quote", "data", "POST"],
	["enk_norge.recurring.list_recurring", "company", "POST"],
	["enk_norge.recurring.get_recurring", "name", "POST"],
	["enk_norge.recurring.save_recurring", "data, name=None", "POST"],
	["enk_norge.recurring.generate_now", "name", "POST"],
	["enk_norge.recurring.template_from_invoice", "name", "POST"],
	["enk_norge.recurring.apply_product_price", "item_code", "POST"],
	["enk_norge.quotes.update_quote", "name, data", "POST"],
	["enk_norge.quotes.get_quote", "name", "POST"],
	["enk_norge.quotes.list_quotes", "company, status=None, search=, party=None, limit=50", "POST"],
	["enk_norge.quotes.quote_counts", "company", "POST"],
	["enk_norge.quotes.set_quote_status", "name, status", "POST"],
	["enk_norge.quotes.delete_quote", "name", "POST"],
	["enk_norge.quotes.quote_to_invoice", "name, posting_date=None, due_date=None, delivery_date=None", "POST"],
	["enk_norge.reports.income_statement", "company, from_date, to_date, compare_from=None, compare_to=None, compare_previous_year=0", "POST"],
	["enk_norge.reports.balance_sheet", "company, as_of, compare_as_of=None, compare_previous_year=0", "POST"],
	["enk_norge.reports.trial_balance", "company, from_date, to_date", "POST"],
	["enk_norge.reports.general_ledger", "company, account, from_date, to_date, limit=2000", "POST"],
	["enk_norge.reports.journal", "company, from_date, to_date, start=0, limit=100", "POST"],
	["enk_norge.reports.receivables", "company, as_of=None", "POST"],
	["enk_norge.reports.sales", "company, from_date, to_date", "POST"],
	["enk_norge.reports.payables", "company, as_of=None", "POST"],
	["enk_norge.setup.list_companies", "", "POST"],
	["enk_norge.setup.company_profile", "company", "POST"],
	["enk_norge.setup.update_company_contact", "company, data", "POST"],
	["enk_norge.setup.update_vat_registration", "company, vat_registered, vat_registration_date=None", "POST"],
	["enk_norge.year_end.build_year_report", "company, income_year=<inntektsår>, tax_adjustments=None, controls=None, personal_income_inputs=None", "POST"],
	["enk_norge.year_end.get_year_report", "company, income_year=<inntektsår>", "GET"],
	["enk_norge.year_end.mark_year_report_manually_filed", "company, income_year, private_receipt_file", "POST"],
	["enk_norge.year_end.create_depreciation_journal_entry_draft", "company, income_year", "POST"],
	["enk_norge.year_end.create_asset_disposal_journal_entry_draft", "company, posting_date, proceeds, direct_income=0, disposition=Sale, description=, private_source_file=, carrying_amount=None", "POST"],
];

const EXTRA_ALLOWED = new Set(["frappe.auth.get_logged_user"]);
// Veiviser-metoder er ikke agentarbeid
const DENIED = new Set(["enk_norge.setup.create_company", "enk_norge.setup.complete_first_run"]);
const UPLOAD_DOCTYPES = new Set(["Purchase Invoice", "Sales Invoice", "Journal Entry", "Payment Entry", "ENK Bank Import"]);
const METHOD_PARAMS = new Map(METHODS.map((m) => [m[0], m[1].split(",").map((p) => p.trim().split("=")[0])]));
const GET_ONLY = new Set(METHODS.filter((m) => m[2] === "GET").map((m) => m[0]));

function fail(message, code = 1) {
	process.stderr.write(String(message).trim() + "\n");
	process.exit(code);
}

function config() {
	const { ENK_URL, ENK_API_KEY, ENK_API_SECRET, ENK_HOST_HEADER } = process.env;
	if (!ENK_URL || !ENK_API_KEY || !ENK_API_SECRET) fail("Sett ENK_URL, ENK_API_KEY og ENK_API_SECRET.");
	return { base: ENK_URL.replace(/\/+$/, ""), auth: `token ${ENK_API_KEY}:${ENK_API_SECRET}`, host: ENK_HOST_HEADER || "" };
}

// Node fetch (undici) ignorerer Host-headeren, så med ENK_HOST_HEADER går kallet via http(s)-modulen.
async function send(url, { method = "POST", headers = {}, body }) {
	const cfg = config();
	headers = { Authorization: cfg.auth, Accept: "application/json", ...headers };
	if (!cfg.host) {
		const res = await fetch(url, { method, headers, body });
		const buffer = Buffer.from(await res.arrayBuffer());
		return { status: res.status, buffer, text: buffer.toString("utf8"), headers: Object.fromEntries(res.headers) };
	}
	if (body instanceof FormData) {
		const packed = new Response(body);
		headers["Content-Type"] = packed.headers.get("content-type");
		body = Buffer.from(await packed.arrayBuffer());
	}
	headers.Host = cfg.host;
	const target = new URL(url);
	const lib = target.protocol === "https:" ? https : http;
	return new Promise((resolve, reject) => {
		const req = lib.request(target, { method, headers }, (res) => {
			const chunks = [];
			res.on("data", (c) => chunks.push(c));
			res.on("end", () => {
				const buffer = Buffer.concat(chunks);
				resolve({ status: res.statusCode, buffer, text: buffer.toString("utf8"), headers: res.headers });
			});
		});
		req.on("error", reject);
		if (body) req.write(body);
		req.end();
	});
}

const stripHtml = (s) => String(s).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

// Frappes feilmelding som ren tekst, uten stacktrace
function errorText(status, text) {
	let json;
	try {
		json = JSON.parse(text);
	} catch {
		return `HTTP ${status}: ${text.slice(0, 300).trim() || "tomt svar"}`;
	}
	const messages = [];
	if (json._server_messages) {
		try {
			for (const raw of JSON.parse(json._server_messages)) {
				let item = raw;
				try {
					item = JSON.parse(raw);
				} catch {}
				const msg = typeof item === "object" && item ? item.message : item;
				if (msg) messages.push(stripHtml(msg));
			}
		} catch {}
	}
	if (messages.length) return messages.join("\n");
	if (status === 401 || status === 403) {
		const detail = json.exception ? ` (${String(json.exception).split(".").pop()})` : "";
		return `HTTP ${status}: ikke autorisert${detail}. Sjekk nøkkel, hemmelighet og brukerens roller.`;
	}
	if (json.exception) return stripHtml(String(json.exception).replace(/^[\w.]+:\s*/, ""));
	if (json.message && typeof json.message === "string") return stripHtml(json.message);
	return `HTTP ${status}: ${text.slice(0, 300)}`;
}

async function call(method, rawArgs) {
	if (!method) fail("Mangler metode. Bruk: node enk.mjs call <metode> [json | @fil.json]");
	const allowed = (method.startsWith("enk_norge.") && !DENIED.has(method)) || EXTRA_ALLOWED.has(method);
	if (!allowed || !/^[\w.]+$/.test(method)) {
		fail(`Avvist: «${method}» er ikke en tillatt metode. Bare enk_norge.* og frappe.auth.get_logged_user kan kalles. Se «node enk.mjs methods».`);
	}
	let args = {};
	if (rawArgs) {
		try {
			args = JSON.parse(rawArgs.startsWith("@") ? readFileSync(rawArgs.slice(1), "utf8") : rawArgs);
		} catch (e) {
			fail(`Ugyldig JSON i argumentene: ${e.message}`);
		}
		if (!args || typeof args !== "object" || Array.isArray(args)) fail("Argumentene må være et JSON-objekt med parameternavn som nøkler.");
	}
	const cfg = config();
	// ENK_COMPANY er standard foretak når kallet ikke oppgir et
	const company = process.env.ENK_COMPANY;
	if (company && METHOD_PARAMS.has(method)) {
		const params = METHOD_PARAMS.get(method);
		if (params.includes("company") && args.company === undefined) args.company = company;
		else if (params.includes("data") && args.data && typeof args.data === "object" && args.data.company === undefined && !/^enk_norge\.(parties|setup)\./.test(method)) {
			args.data = { company, ...args.data };
		}
	}
	let url = `${cfg.base}/api/method/${method}`;
	let res;
	if (GET_ONLY.has(method)) {
		const q = new URLSearchParams(Object.entries(args).map(([k, v]) => [k, typeof v === "object" ? JSON.stringify(v) : String(v)]));
		res = await send(`${url}?${q}`, { method: "GET" });
	} else {
		res = await send(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(args) });
	}
	if (res.status >= 400) fail(errorText(res.status, res.text));
	let json;
	try {
		json = JSON.parse(res.text);
	} catch {
		fail(`Uventet svar (HTTP ${res.status}): ${res.text.slice(0, 300)}`);
	}
	process.stdout.write(JSON.stringify(json.message ?? null, null, 2) + "\n");
}

async function upload(file, doctype, name) {
	if (!file) fail("Bruk: node enk.mjs upload <fil> [<doctype> <navn>]");
	// Uten doctype lastes filen opp privat og uten tilknytning. Det kreves for bankfil til import_bank_csv.
	if (doctype && !UPLOAD_DOCTYPES.has(doctype)) {
		fail(`Avvist: opplasting til «${doctype}» er ikke tillatt. Tillatt: ${[...UPLOAD_DOCTYPES].join(", ")}.`);
	}
	if (doctype && !name) fail("Oppgi navnet på dokumentet filen skal knyttes til.");
	let data;
	try {
		data = readFileSync(file);
	} catch (e) {
		fail(`Kan ikke lese filen: ${e.message}`);
	}
	const form = new FormData();
	form.append("file", new Blob([data]), basename(file));
	form.append("is_private", "1");
	if (doctype) {
		form.append("folder", "Home/Attachments");
		form.append("doctype", doctype);
		form.append("docname", name);
	}
	const res = await send(`${config().base}/api/method/upload_file`, { method: "POST", body: form });
	if (res.status >= 400) fail(errorText(res.status, res.text));
	process.stdout.write(JSON.stringify(JSON.parse(res.text).message ?? null, null, 2) + "\n");
}

// Binære nedlastinger skrives til fil. Utdata er JSON med sti og størrelse.
async function save(url, out, fallback) {
	const res = await send(url, { method: "GET" });
	if (res.status >= 400) fail(errorText(res.status, res.text));
	const type = res.headers?.["content-type"] || "";
	if (/json|html/.test(type) || (!type && /^\s*[{<]/.test(res.text.slice(0, 20)) && !res.text.startsWith("%PDF"))) {
		fail(`Uventet svar i stedet for fil (HTTP ${res.status}): ${errorText(res.status, res.text).slice(0, 300)}`);
	}
	const path = out || fallback;
	writeFileSync(path, res.buffer);
	process.stdout.write(JSON.stringify({ path, bytes: res.buffer.length }) + "\n");
}

const PRINT_FORMATS = { "Sales Invoice": "ENK Faktura", Quotation: "ENK Tilbud" };
const safeName = (name) => String(name).replace(/[^\w.-]+/g, "-");

async function pdf(doctype, name, out) {
	if (!PRINT_FORMATS[doctype] || !name) fail(`Bruk: node enk.mjs pdf <${Object.keys(PRINT_FORMATS).join("|")}> <navn> [utfil]`);
	const q = new URLSearchParams({ doctype, name, format: PRINT_FORMATS[doctype], no_letterhead: "1" });
	await save(`${config().base}/api/method/frappe.utils.print_format.download_pdf?${q}`, out, `${safeName(name)}.pdf`);
}

// Henter et vedlegg (file_url fra get_document eller upload). Bare filstier på sitet.
async function download(fileUrl, out) {
	let path = "";
	try {
		path = decodeURIComponent(fileUrl || "");
	} catch {}
	// Dekod først og sjekk etterpå, så kodede ../ ikke slipper gjennom.
	if (!/^\/(private\/)?files\/[^?#\\%]+$/.test(path) || path.split("/").includes("..")) {
		fail("Bruk: node enk.mjs download </private/files/...|/files/...> [utfil]");
	}
	const url = new URL(encodeURI(path), config().base);
	if (!/^\/(private\/)?files\//.test(url.pathname)) fail("Avvist: filstien peker utenfor filområdet.");
	await save(url.href, out, safeName(path.split("/").pop()));
}

function methods() {
	for (const [name, params, verb] of METHODS) console.log(`${name}(${params})${verb === "GET" ? "  [bare GET]" : ""}`);
}

const [cmd, ...rest] = process.argv.slice(2);
try {
	if (cmd === "call") await call(rest[0], rest[1]);
	else if (cmd === "upload") await upload(rest[0], rest[1], rest[2]);
	else if (cmd === "pdf") await pdf(rest[0], rest[1], rest[2]);
	else if (cmd === "download") await download(rest[0], rest[1]);
	else if (cmd === "methods") methods();
	else fail("Bruk: node enk.mjs call <metode> [json | @fil.json] | upload <fil> [<doctype> <navn>] | pdf <doctype> <navn> [utfil] | download <file_url> [utfil] | methods");
} catch (e) {
	fail(`Nettverksfeil: ${e.cause?.code || e.cause?.errors?.[0]?.code || e.message}`);
}
