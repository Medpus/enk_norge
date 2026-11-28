// Annet bilag: fri postering for det som ikke passer faktura, kjøp eller betaling.
// Lagres som kladd. Vedlegg og bokføring skjer fra bilaget (bilag/Journal Entry/<navn>).
import { page_header, skeleton_rows } from "../components.js";
import { field, form_footer, form_section, parse_amount } from "../forms.js";
import { esc, format_nok, format_plain, num } from "../format.js";
import { call, iso_date } from "../lists.js";

const ROOT_LABELS = () => ({
	Asset: __("Eiendeler"),
	Liability: __("Gjeld"),
	Equity: __("Egenkapital"),
	Income: __("Inntekter"),
	Expense: __("Kostnader"),
});

// Rute til skjemaet for et annet bilag. Brukes av «Ny»-menyen og av bilagsvisningen.
export function journal_route(name = "") {
	return name ? ["bilag-annet", name, "rediger"] : ["bilag-annet", "ny"];
}

// Menypunkt til «Ny»-menyen: { label, onclick }.
export function journal_menu_item(app) {
	return { label: __("Annet bilag"), onclick: () => app.go(journal_route()) };
}

// parts: ["bilag-annet", "ny"] eller ["bilag-annet", navn, "rediger"].
export async function render_journal_editor(app, parts) {
	const guard = app.guard();
	const name = parts[1] === "ny" ? "" : parts[1] || "";
	const back = name
		? { label: __("Bilaget"), route: ["bilag", "Journal Entry", name] }
		: { label: __("Bank"), route: ["bank"] };
	// Rutene under «bilag» tar to deler etter doctype, så tilbakeruten bygges slik at den virker i go().
	const go_back = () => (name ? app.open_document("Journal Entry", name) : app.go(back.route));
	app.body.append(page_header({ title: name ? __("Rediger annet bilag") : __("Annet bilag"), back: { label: back.label, route: back.route } }), `<div class="enk-skeleton-page">${skeleton_rows(4)}</div>`);
	let accounts;
	let edit = null;
	try {
		accounts = await call("enk_norge.journal.list_accounts", { company: app.company() });
		if (name) {
			const doc = await call("enk_norge.documents.get_document", { doctype: "Journal Entry", name });
			edit = doc.edit;
		}
	} catch (error) {
		if (guard()) app.go(["bank"]);
		return;
	}
	if (!guard()) return;
	if (name && !edit) {
		frappe.show_alert({ message: __("Dette bilaget kan ikke endres her."), indicator: "orange" });
		app.open_document("Journal Entry", name);
		return;
	}
	app.body.empty().append(page_header({
		title: name ? __("Rediger annet bilag") : __("Annet bilag"),
		subtitle: __("Fri postering for det som ikke passer som faktura, kjøp eller betaling."),
		back: { label: back.label, route: back.route },
	}));
	app.add_quick_search();
	app.body.append(`<div class="enk-info" role="note">
		<p><strong>${__("Når bruker du dette?")}</strong> ${__("Når en føring ikke hører hjemme under salg, kjøp eller bank. Det kan være å rette en feil i regnskapet, eller å flytte et beløp mellom to kontoer.")}</p>
		<p>${__("Beløpene du fører på debet og kredit må være like store. Du må oppgi en begrunnelse, og du må legge ved dokumentasjon, for eksempel et notat eller en kvittering, før du kan bokføre. Det gjør du på bilaget etter at du har lagret.")}</p>
	</div>`);

	const date = field({ type: "date", name: "date", label: __("Bilagsdato"), required: true, value: edit?.posting_date || iso_date(new Date()) });
	const description = field({ type: "text", name: "description", label: __("Beskrivelse"), required: true, value: edit?.description || "", placeholder: __("For eksempel Korrigering av feilført bankgebyr"), help: __("Kort tekst som vises i bilagslisten.") });
	const reason = field({ type: "textarea", name: "reason", label: __("Begrunnelse"), required: true, value: edit?.reason || "", rows: 3, help: __("Hvorfor må du føre dette selv? Kreves for bokføring og for at regnskapet skal kunne kontrolleres senere.") });
	const top = form_section({ title: __("Bilaget") });
	top.body.append(date.el, description.el, reason.el.addClass("is-wide"));

	const lines = new JournalLines(accounts);
	lines.fill(edit?.lines || [{}, {}]);
	const lines_section = form_section({ title: __("Posteringer"), text: __("Velg konto og skriv beløpet på debet eller kredit. Bruk minst to linjer.") });
	lines_section.body.append(lines.el.addClass("is-wide"));

	const footer = form_footer({
		actions: [
			{ label: __("Avbryt"), onclick: go_back },
			{ label: __("Lagre kladd"), primary: true, onclick: () => save() },
		],
		note: __("Bokføring skjer fra bilaget."),
	});
	app.body.append(top.el, lines_section.el, footer.el);

	const save = async () => {
		if ([date.valid(), description.valid(), reason.valid()].includes(false)) return;
		const values = lines.values();
		if (!values) return;
		const { debit, credit } = lines.totals();
		if (Math.abs(debit - credit) >= 0.005) {
			frappe.msgprint(__("Debet og kredit må være like. Differansen er {0}.", [format_nok(Math.abs(debit - credit))]));
			return;
		}
		footer.set_busy(true);
		const data = { company: app.company(), posting_date: date.get(), description: description.get(), reason: reason.get(), lines: values };
		try {
			const saved = name
				? await call("enk_norge.journal.update_other_entry", { name, data }, { post: true, freeze: true })
				: await call("enk_norge.journal.create_other_entry", { data }, { post: true, freeze: true });
			frappe.show_alert({ message: __("Kladden er lagret. Legg ved dokumentasjon og bokfør den."), indicator: "green" });
			app.open_document(saved.doctype, saved.name);
		} catch (error) {
			footer.set_busy(false);
		}
	};
	if (!name) description.focus();
}

// Linjene i et annet bilag: konto, debet og kredit, med levende differanse.
class JournalLines {
	constructor(accounts) {
		this.accounts = accounts;
		this.el = $(`<div class="enk-journal-lines">
			<div class="enk-jl-head" aria-hidden="true"><span>${__("Konto")}</span><span>${__("Debet")}</span><span>${__("Kredit")}</span><span></span></div>
			<div class="enk-jl-rows"></div>
			<button type="button" class="btn btn-default btn-sm enk-jl-add">${__("Legg til linje")}</button>
			<div class="enk-jl-total" aria-live="polite"></div>
		</div>`);
		this.rows = this.el.find(".enk-jl-rows");
		this.el.find(".enk-jl-add").on("click", () => this.add({}, true));
	}

	options_html() {
		const labels = ROOT_LABELS();
		const groups = {};
		for (const account of this.accounts) (groups[account.root_type] ||= []).push(account);
		return `<option value="">${esc(__("Velg konto"))}</option>${Object.keys(labels).filter((root) => groups[root]).map((root) => `<optgroup label="${esc(labels[root])}">${groups[root].map((account) => `<option value="${esc(account.account)}">${esc([account.number, account.name].filter(Boolean).join(" "))}</option>`).join("")}</optgroup>`).join("")}`;
	}

	add(line = {}, focus = false) {
		const row = $(`<div class="enk-jl-row">
			<select class="form-control enk-jl-account" aria-label="${esc(__("Konto"))}">${this.options_html()}</select>
			<input class="form-control enk-jl-debit is-amount" inputmode="decimal" placeholder="0" aria-label="${esc(__("Debet"))}">
			<input class="form-control enk-jl-credit is-amount" inputmode="decimal" placeholder="0" aria-label="${esc(__("Kredit"))}">
			<button type="button" class="btn btn-xs btn-default enk-jl-remove" aria-label="${esc(__("Fjern linjen"))}">${frappe.utils.icon("close", "xs")}</button>
		</div>`);
		if (line.account) row.find(".enk-jl-account").val(line.account);
		if (num(line.debit)) row.find(".enk-jl-debit").val(format_plain(num(line.debit)));
		if (num(line.credit)) row.find(".enk-jl-credit").val(format_plain(num(line.credit)));
		// Debet og kredit på samme linje er ikke tillatt, så den ene tømmes når den andre fylles.
		row.find(".enk-jl-debit").on("input", (event) => event.target.value.trim() && row.find(".enk-jl-credit").val(""));
		row.find(".enk-jl-credit").on("input", (event) => event.target.value.trim() && row.find(".enk-jl-debit").val(""));
		row.on("input change", () => this.update());
		row.find(".enk-jl-remove").on("click", () => {
			if (this.rows.children().length > 2) row.remove();
			else row.find("input").val("").end().find("select").val("");
			this.update();
		});
		this.rows.append(row);
		this.update();
		if (focus) row.find("select").trigger("focus");
	}

	fill(lines) {
		this.rows.empty();
		lines.forEach((line) => this.add(line));
		while (this.rows.children().length < 2) this.add({});
	}

	totals() {
		let debit = 0;
		let credit = 0;
		this.rows.children().each((_, el) => {
			const row = $(el);
			const d = parse_amount(row.find(".enk-jl-debit").val());
			const c = parse_amount(row.find(".enk-jl-credit").val());
			if (Number.isFinite(d)) debit += d;
			if (Number.isFinite(c)) credit += c;
		});
		return { debit, credit };
	}

	update() {
		const { debit, credit } = this.totals();
		const diff = Math.round((debit - credit) * 100) / 100;
		const balanced = diff === 0 && debit > 0;
		this.el.find(".enk-jl-total").html(`
			<span>${__("Sum debet")}</span><strong>${esc(format_nok(debit))}</strong>
			<span>${__("Sum kredit")}</span><strong>${esc(format_nok(credit))}</strong>
			<span>${__("Differanse")}</span><strong class="${balanced ? "is-ok" : diff ? "is-off" : ""}">${esc(format_nok(Math.abs(diff)))}</strong>
			<span class="enk-jl-state ${balanced ? "is-ok" : ""}">${balanced ? __("Bilaget går i balanse.") : diff ? (diff > 0 ? __("Kredit mangler {0}.", [format_nok(diff)]) : __("Debet mangler {0}.", [format_nok(-diff)])) : __("Fyll ut beløp på debet og kredit.")}</span>`);
	}

	// Gir [{ account, debit, credit }] eller null (og viser hva som er galt).
	values() {
		const result = [];
		let error = "";
		this.rows.children().each((index, el) => {
			const row = $(el);
			const account = row.find(".enk-jl-account").val();
			const debit_text = row.find(".enk-jl-debit").val().trim();
			const credit_text = row.find(".enk-jl-credit").val().trim();
			if (!account && !debit_text && !credit_text) return;
			const amount = parse_amount(debit_text || credit_text);
			if (!account) error ||= __("Velg konto på linje {0}.", [index + 1]);
			else if (!(amount > 0)) error ||= __("Skriv et beløp større enn null på linje {0}.", [index + 1]);
			else if (Math.abs(Math.round(amount * 100) - amount * 100) > 1e-6) error ||= __("Beløpet på linje {0} kan ha høyst to desimaler.", [index + 1]);
			else result.push({ account, debit: debit_text ? amount.toFixed(2) : "", credit: debit_text ? "" : amount.toFixed(2) });
		});
		if (!error && result.length < 2) error = __("Bilaget må ha minst to linjer.");
		if (error) {
			frappe.msgprint(error);
			return null;
		}
		return result;
	}
}
