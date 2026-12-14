// Hjem: hva som venter, resultatet og MVA-grensen, snarveier, graf og kostnader per type.
import { actions } from "../actions.js";
import { error_state, page_header, section, skeleton_rows, task_list } from "../components.js";
import { esc, format_nok, format_whole, num, short_nok } from "../format.js";

const MONTHS_SHORT = () => ["jan", "feb", "mar", "apr", "mai", "jun", "jul", "aug", "sep", "okt", "nov", "des"].map((m) => __(m));
const MONTHS_LONG = () => ["januar", "februar", "mars", "april", "mai", "juni", "juli", "august", "september", "oktober", "november", "desember"].map((m) => __(m));

function greeting() {
	const hour = new Date().getHours();
	if (hour >= 5 && hour < 10) return __("God morgen");
	if (hour >= 10 && hour < 17) return __("God dag");
	if (hour >= 17 && hour < 23) return __("God kveld");
	return __("God natt");
}

function today_text() {
	const text = new Date().toLocaleDateString("nb-NO", { weekday: "long", day: "numeric", month: "long" });
	return text.charAt(0).toUpperCase() + text.slice(1);
}

const SHORTCUTS = [
	{ label: __("Kvittering"), text: __("Ta bilde eller last opp"), icon: "camera", tone: "sun", run: (app) => actions.new_purchase(app) },
	{ label: __("Timer"), text: __("Før arbeid"), icon: "clock", tone: "blue", run: (app) => actions.log_hours(app) },
	{ label: __("Faktura"), text: __("Lag og send"), icon: "file-text", tone: "accent", run: (app) => actions.new_sale(app) },
];

export function render_overview(app) {
	const guard = app.guard();
	const company = app.company();
	app.body.append(page_header({ title: greeting(), subtitle: today_text() }));
	const hero = $(`<section class="enk-hero" aria-label="${esc(__("Status i år"))}">${skeleton_rows(2)}</section>`);
	const shortcuts = $(`<div class="enk-shortcuts">${SHORTCUTS.map((item, index) => `
		<button type="button" class="enk-shortcut" data-index="${index}">
			<span class="enk-shortcut-icon tone-${item.tone}">${frappe.utils.icon(item.icon, "md")}</span>
			<span class="enk-shortcut-text"><span class="enk-shortcut-title">${esc(item.label)}</span><span class="enk-shortcut-note">${esc(item.text)}</span></span>
		</button>`).join("")}</div>`);
	shortcuts.on("click", ".enk-shortcut", (event) => SHORTCUTS[Number(event.currentTarget.dataset.index)].run(app));
	const attention = $(`<div class="enk-block">${skeleton_rows(3)}</div>`);
	const charts = $(`<div class="enk-block"></div>`);
	app.body.append(
		$(`<div class="enk-home-top"></div>`).append(hero, shortcuts),
		section(__("Venter på deg"), attention),
		charts,
	);

	const call = (method, args) => new Promise((resolve, reject) => frappe.call({ method, args, callback: (response) => resolve(response.message), error: reject }));
	const dashboard = app.load_dashboard(true);
	const counts = call("enk_norge.documents.document_counts", { company });
	const hours = call("enk_norge.hours.open_hours", { company });
	const bank = call("enk_norge.bank_reconcile.bank_status", { company });

	dashboard.then((data) => {
		if (!guard()) return;
		app.shell.set_note(data.vat_registered ? __("MVA-registrert") : __("Ikke MVA-registrert"));
		hero.html(hero_card(data));
	}).catch(() => {
		if (!guard()) return;
		hero.empty().append(error_state(() => app.route(), __("Tallene kunne ikke hentes nå.")));
	});

	Promise.allSettled([dashboard, counts, hours, bank]).then(([dashboard_result, counts_result, hours_result, bank_result]) => {
		if (!guard()) return;
		attention.empty();
		if (counts_result.status === "rejected") {
			attention.append(error_state(() => app.route(), __("Oppgavene kunne ikke hentes nå.")));
			return;
		}
		const tasks = build_tasks(counts_result.value, hours_result.status === "fulfilled" ? hours_result.value : [], dashboard_result.status === "fulfilled" ? dashboard_result.value : null, bank_result.status === "fulfilled" ? bank_result.value.open : 0);
		app.body.find(".enk-subtitle").text(`${today_text()}. ${tasks.length
			? (tasks.length === 1 ? __("Én ting venter på deg.") : __("{0} ting venter på deg.", [tasks.length]))
			: __("Alt er i orden.")}`);
		attention.append(tasks.length
			? task_list(tasks)
			: `<p class="enk-all-clear">${esc(__("Ingen kladder, forfalte fakturaer eller ufakturerte timer. Her er alt i orden."))}</p>`);
	});

	call("enk_norge.documents.overview", { company }).then((data) => {
		if (!guard()) return;
		charts.append(chart_section(app, data));
		draw_chart(app, charts, data);
	}).catch(() => {
		if (guard()) charts.append(error_state(() => app.route(), __("Grafen kunne ikke hentes nå.")));
	});
}

// Toppkortet: resultat hittil i år, inn og ut, bank og MVA-grensen for et uregistrert foretak.
function hero_card(data) {
	const link = (route, label, value) => `<a href="/desk/enk-norge/${route}" data-enk-route='${JSON.stringify([route])}'>${esc(label)} ${esc(format_whole(value))}</a>`;
	return `
		<span class="enk-hero-label">${esc(__("Resultat hittil i år"))}</span>
		<span class="enk-hero-figure${num(data.result) < 0 ? " is-negative" : ""}">${esc(format_whole(data.result))}</span>
		<span class="enk-hero-sub">${link("salg", __("Inn"), data.income)}, ${link("kjop", __("ut"), data.expenses)}, ${link("bank", __("bank"), data.bank_balance)}</span>
		${vat_progress(data)}`;
}

function build_tasks(counts, hour_groups, dashboard, bank_open = 0) {
	const sales = counts.sales.counts;
	const purchases = counts.purchases.counts;
	const plural = (n, one, many) => (n === 1 ? one : __(many, [n]));
	const tasks = [];
	if (sales.overdue) {
		tasks.push({ title: plural(sales.overdue, __("1 faktura har forfalt"), "{0} fakturaer har forfalt"), text: __("{0} er forfalt. Send en påminnelse til kunden.", [format_nok(counts.sales.overdue)]), route: ["salg", { fane: "forfalt" }], tone: "danger", action: __("Se over") });
	}
	const ehf = counts.sales.ehf_problems || [];
	if (ehf.length) {
		tasks.push({ title: plural(ehf.length, __("1 EHF-sending må følges opp"), "{0} EHF-sendinger må følges opp"), text: __("Sendingen feilet eller er uavklart. Åpne fakturaen for å se hva som skjedde."), route: ehf.length === 1 ? ["bilag", "Sales Invoice", ehf[0]] : ["salg"], tone: "danger", action: __("Åpne") });
	}
	if (sales.draft) {
		tasks.push({ title: plural(sales.draft, __("1 fakturakladd venter på bokføring"), "{0} fakturakladder venter på bokføring"), text: __("Kontroller dem og bokfør."), route: ["salg", { fane: "kladder" }], tone: "accent", action: __("Bokfør") });
	}
	if (purchases.draft) {
		tasks.push({ title: plural(purchases.draft, __("1 kjøpskladd venter på bokføring"), "{0} kjøpskladder venter på bokføring"), text: __("Kontroller dem og bokfør."), route: ["kjop", { fane: "kladder" }], tone: "accent", action: __("Bokfør") });
	}
	if (purchases.missing_receipt) {
		tasks.push({ title: plural(purchases.missing_receipt, __("1 kjøp mangler kvittering"), "{0} kjøp mangler kvittering"), text: __("Legg ved bilde eller PDF, så er bilaget komplett."), route: ["kjop", { fane: "mangler-kvittering" }], tone: "sun", action: __("Legg ved") });
	}
	const waiting = sales.unpaid - sales.overdue;
	if (waiting > 0) {
		tasks.push({ title: plural(waiting, __("1 faktura venter på betaling"), "{0} fakturaer venter på betaling"), text: __("{0} står til gode og er ikke forfalt ennå.", [format_nok(num(counts.sales.outstanding) - num(counts.sales.overdue))]), route: ["salg", { fane: "ubetalt" }], action: __("Se") });
	}
	const hours = hour_groups.reduce((sum, group) => sum + num(group.hours), 0);
	if (hours > 0) {
		tasks.push({ title: __("{0} timer er ikke fakturert", [hours.toLocaleString("nb-NO", { maximumFractionDigits: 2 })]), text: __("Lag faktura fra timene."), route: ["timer"], action: __("Fakturer") });
	}
	if (bank_open) {
		tasks.push({ title: plural(bank_open, __("1 banklinje venter på avstemming"), "{0} banklinjer venter på avstemming"), text: __("Bekreft forslagene i Bank."), route: ["bank"], action: __("Avstem") });
	}
	const crossing = dashboard?.vat_first_crossing;
	if (dashboard && !dashboard.vat_registered && crossing?.date) {
		tasks.push({ title: __("Du har passert MVA-grensen"), text: __("Meld foretaket inn i Merverdiavgiftsregisteret og legg inn datoen under Foretak."), route: ["foretak"], tone: "danger", action: __("Meld inn") });
	}
	const followup = dashboard?.vat_followup?.length || 0;
	if (followup) {
		tasks.push({ title: plural(followup, __("1 faktura må følges opp ved MVA-registrering"), "{0} fakturaer må følges opp ved MVA-registrering"), text: __("Salget er bokført uten MVA etter at grensen ble passert. Korriger det når registreringen gjelder."), route: ["salg"], action: __("Følg opp") });
	}
	return tasks;
}

function vat_progress(data) {
	const rolling = data.vat_rolling;
	if (data.vat_registered || !rolling || data.vat_first_crossing) return "";
	const basis = Math.max(0, num(rolling.basis));
	const threshold = num(rolling.threshold);
	const share = Math.min(100, (basis / threshold) * 100);
	const left = Math.max(0, threshold - basis);
	return `<div class="enk-hero-vat">
		<div class="enk-hero-vat-head"><span>${__("MVA-grensen")}</span><span>${esc(format_whole(basis))} ${__("av")} ${esc(format_whole(threshold))}</span></div>
		<div class="enk-hero-track" role="progressbar" aria-valuemin="0" aria-valuemax="${threshold}" aria-valuenow="${basis}" aria-label="${__("Omsetning siste 12 måneder mot MVA-grensen")}"><span style="width: ${share}%"></span></div>
		<p>${__("{0} igjen før du må registrere deg.", [esc(format_whole(left))])}</p>
	</div>`;
}

function chart_section(app, data) {
	const names = MONTHS_SHORT();
	const total = data.categories.reduce((sum, c) => sum + c.amount, 0);
	const biggest = Math.max(1, ...data.categories.map((c) => c.amount));
	const categories = data.categories.length
		? `<ul class="enk-categories">${data.categories.map((c) => `<li>
			<a href="/desk/enk-norge/kjop" data-account="${esc(c.account)}" data-label="${esc(c.label)}">
				<span class="enk-cat-label">${esc(c.label)}</span>
				<span class="enk-cat-value">${esc(format_nok(c.amount))}</span>
				<span class="enk-cat-track"><span class="enk-cat-bar" style="width: ${Math.max(2, (c.amount / biggest) * 100)}%"></span></span>
			</a></li>`).join("")}</ul>
			<p class="enk-cat-total"><span>${__("Sum kostnader")}</span><strong>${esc(format_nok(total))}</strong></p>`
		: `<p class="enk-muted">${__("Ingen kostnader i år ennå.")}</p>`;
	const table = `<details class="enk-chart-table"><summary>${__("Vis som tabell")}</summary>
		<table class="enk-table"><thead><tr><th>${__("Måned")}</th><th class="is-amount">${__("Inntekter")}</th><th class="is-amount">${__("Kostnader")}</th><th class="is-amount">${__("Resultat")}</th></tr></thead>
		<tbody>${data.months.map((m, i) => `<tr><td>${names[i]}</td><td class="is-amount">${esc(format_nok(m.income))}</td><td class="is-amount">${esc(format_nok(m.expense))}</td><td class="is-amount">${esc(format_nok(m.income - m.expense))}</td></tr>`).join("")}</tbody></table></details>`;
	const el = $(`<div class="enk-insight-grid">
		<section class="enk-surface enk-chart-card" aria-label="${__("Inntekter og kostnader {0}", [data.year])}">
			<header class="enk-chart-head">
				<h2>${__("Inntekter og kostnader {0}", [data.year])}</h2>
				<ul class="enk-legend"><li><span class="enk-swatch income"></span>${__("Inntekter")}</li><li><span class="enk-swatch expense"></span>${__("Kostnader")}</li></ul>
			</header>
			<p class="enk-hint">${__("Trykk på en søyle for å se fakturaene eller kjøpene i måneden.")}</p>
			<div class="enk-chart-wrap"><div class="enk-chart-svg"></div><div class="enk-tooltip" role="status" hidden></div></div>
			${table}
		</section>
		<section class="enk-surface enk-chart-card" aria-label="${__("Kostnader per type")}">
			<h2>${__("Kostnader per type")}</h2>
			<p class="enk-hint">${__("Trykk på en type for å se kjøpene.")}</p>
			${categories}
		</section>
	</div>`);
	el.find(".enk-categories a").on("click", (event) => {
		event.preventDefault();
		const link = $(event.currentTarget);
		app.go(["kjop", { konto: link.attr("data-account"), etikett: link.attr("data-label") }]);
	});
	return el;
}

function nice_step(max) {
	// Tre rette gridlinjer med runde tall.
	const raw = max / 3;
	const power = 10 ** Math.floor(Math.log10(raw));
	return [1, 2, 2.5, 5, 10].map((n) => n * power).find((n) => n >= raw);
}

function bar_path(x, y, width, height) {
	// Avrundet topp, rett mot grunnlinjen.
	const r = Math.min(4, width / 2, height);
	return `M${x},${y + height}V${y + r}Q${x},${y} ${x + r},${y}H${x + width - r}Q${x + width},${y} ${x + width},${y + r}V${y + height}Z`;
}

function chart_svg(data, W) {
	// Tegnes i faktisk bredde, så tekst og søyler har riktig størrelse også på mobil.
	const names = MONTHS_SHORT();
	const months = data.months;
	const max = Math.max(1, ...months.map((m) => Math.max(m.income, m.expense)));
	const step = nice_step(max);
	const top = Math.ceil(max / step) * step;
	const H = 220, left = 44, right = 4, plot_top = 10, bottom = 26;
	const plot_h = H - plot_top - bottom;
	const band = (W - left - right) / 12;
	const bar = Math.max(3, Math.min(18, (band - 8) / 2));
	const y = (v) => plot_top + plot_h - (Math.max(0, v) / top) * plot_h;
	const grid = [0, 1, 2, 3].map((i) => {
		const value = (top / 3) * i;
		return `<line x1="${left}" x2="${W - right}" y1="${y(value)}" y2="${y(value)}" class="enk-grid${i === 0 ? " base" : ""}"/>
			<text x="${left - 6}" y="${y(value) + 4}" class="enk-axis" text-anchor="end">${esc(short_nok(value))}</text>`;
	}).join("");
	const column = (m, i) => {
		const x0 = left + band * i + (band - (bar * 2 + 2)) / 2;
		const half = band / 2;
		// Hver søyle er sin egen lenke: inntekter til Salg, kostnader til Kjøp.
		const hit = (kind, hit_x, bar_x, value) => `<g class="enk-month" data-month="${m.month}" data-kind="${kind}" tabindex="0" role="link"
				aria-label="${esc(`${names[i]}: ${kind === "income" ? __("inntekter") : __("kostnader")} ${format_nok(value)}. ${kind === "income" ? __("Vis fakturaene") : __("Vis kjøpene")}`)}">
			<rect class="enk-hit" x="${hit_x}" y="${plot_top}" width="${half}" height="${plot_h + bottom}"/>
			${value > 0 ? `<path class="enk-bar ${kind}" d="${bar_path(bar_x, y(value), bar, y(0) - y(value))}"/>` : ""}
		</g>`;
		return `${hit("income", left + band * i, x0, m.income)}${hit("expense", left + band * i + half, x0 + bar + 2, m.expense)}
			<text x="${left + band * i + band / 2}" y="${H - 8}" class="enk-axis" text-anchor="middle">${band < 26 ? names[i].charAt(0) : names[i]}</text>`;
	};
	return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" class="enk-chart" role="group" aria-label="${__("Inntekter og kostnader per måned")}">${grid}${months.map(column).join("")}</svg>`;
}

function draw_chart(app, root, data) {
	const holder = root.find(".enk-chart-svg");
	if (!holder.length) return;
	holder.html(chart_svg(data, Math.max(260, Math.floor(holder[0].clientWidth))));
	bind_months(app, root, data);
	let timer;
	$(window).off("resize.enkview").on("resize.enkview", () => {
		clearTimeout(timer);
		timer = setTimeout(() => holder.length && holder[0].isConnected && draw_chart(app, root, data), 150);
	});
}

function bind_months(app, root, data) {
	const names = MONTHS_LONG();
	const wrap = root.find(".enk-chart-wrap");
	const tip = wrap.find(".enk-tooltip");
	const show = (el) => {
		const month = data.months[Number($(el).attr("data-month")) - 1];
		const box = el.getBoundingClientRect();
		const outer = wrap[0].getBoundingClientRect();
		tip.html(`<strong>${names[month.month - 1]} ${data.year}</strong>
			<span><i class="enk-swatch income"></i>${__("Inntekter")}</span><b>${esc(format_nok(month.income))}</b>
			<span><i class="enk-swatch expense"></i>${__("Kostnader")}</span><b>${esc(format_nok(month.expense))}</b>
			<span>${__("Resultat")}</span><b>${esc(format_nok(month.income - month.expense))}</b>`);
		tip.prop("hidden", false);
		const left = Math.min(Math.max(0, box.left - outer.left + box.width / 2 - tip.outerWidth() / 2), outer.width - tip.outerWidth());
		tip.css({ left: `${left}px`, top: "0px" });
	};
	const open = (el) => {
		const month = Number($(el).attr("data-month"));
		const last = new Date(data.year, month, 0).getDate();
		const pad = (n) => String(n).padStart(2, "0");
		app.go([$(el).attr("data-kind") === "income" ? "salg" : "kjop", {
			fra: `${data.year}-${pad(month)}-01`,
			til: `${data.year}-${pad(month)}-${pad(last)}`,
			etikett: `${names[month - 1]} ${data.year}`,
		}]);
	};
	root.find(".enk-month")
		.on("mouseenter focus", (event) => show(event.currentTarget))
		.on("mouseleave blur", () => tip.prop("hidden", true))
		.on("click", (event) => open(event.currentTarget))
		.on("keydown", (event) => {
			if (event.key === "Enter" || event.key === " ") {
				event.preventDefault();
				open(event.currentTarget);
			}
		});
}
