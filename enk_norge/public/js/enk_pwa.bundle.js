// Hjemskjerm-appen på mobil. Desks viewport mangler viewport-fit=cover, og uten den er
// env(safe-area-inset-*) 0 på iPhone. Da havner bunnmenyen under hjemlinjen. Statuslinjen
// farges av theme-color, som Frappe setter til sin egen blå. Her får den sidens bakgrunn, og den
// dempes når et ark eller en dialog legger seg over.
(() => {
	const viewport = document.querySelector('meta[name="viewport"]');
	if (viewport && !viewport.content.includes("viewport-fit")) {
		viewport.content = `${viewport.content.replace(/\s+/g, " ").trim()}, viewport-fit=cover`;
		// Med cover går siden under kameraet når telefonen ligger. Desk-sider utenfor ENK-skallet
		// holdes innenfor her, så de ikke trenger ENK-stilene; skallet ordner sine egne kanter.
		const style = document.createElement("style");
		style.textContent = "body:not(.enk-shell) { padding-right: env(safe-area-inset-right, 0px); padding-left: env(safe-area-inset-left, 0px); }";
		document.head.append(style);
	}

	let theme_color = document.querySelector('meta[name="theme-color"]');
	if (!theme_color) {
		theme_color = Object.assign(document.createElement("meta"), { name: "theme-color" });
		document.head.append(theme_color);
	}

	// «rgb(1, 2, 3)», «rgba(1, 2, 3, 0.4)» eller «color(srgb 0.1 0.2 0.3 / 0.4)» fra getComputedStyle.
	const parse = (value) => {
		const srgb = value.startsWith("color(srgb");
		const parts = (value.match(/\(([^)]*)\)/)?.[1] || "").replace("srgb", "").split(/[\s,/]+/).filter(Boolean).map(Number);
		if (parts.length < 3 || parts.some(Number.isNaN)) return null;
		const [r, g, b, a = 1] = parts;
		return srgb ? { r: r * 255, g: g * 255, b: b * 255, a } : { r, g, b, a };
	};
	const opacity = (el) => {
		let value = 1;
		for (let node = el; node instanceof Element; node = node.parentElement) value *= Number(getComputedStyle(node).opacity);
		return value;
	};
	// Står fast i vinduet, som ark, bakteppe, dialog og klebrig meny.
	const pinned = (el) => {
		for (let node = el; node instanceof Element; node = node.parentElement) {
			if (["fixed", "sticky"].includes(getComputedStyle(node).position)) return true;
		}
		return false;
	};
	const page_color = () =>
		[document.body, document.documentElement].map((el) => parse(getComputedStyle(el).backgroundColor)).find((color) => color?.a)
		|| { r: 255, g: 255, b: 255 };
	// Grunnen er sidens bakgrunn. Lag som står fast øverst på midten legges oppå, forfra og med
	// gjennomsiktighet. Innhold som er rullet opp under statuslinjen, skal ikke farge den.
	const top_color = () => {
		let r = 0, g = 0, b = 0, a = 0;
		for (const el of document.elementsFromPoint(window.innerWidth / 2, 1)) {
			if (el === document.body || el === document.documentElement) break;
			const color = parse(getComputedStyle(el).backgroundColor);
			if (!color?.a || !pinned(el)) continue;
			const share = (1 - a) * color.a * opacity(el);
			r += share * color.r;
			g += share * color.g;
			b += share * color.b;
			a += share;
			if (a > 0.995) break;
		}
		const base = page_color();
		const rest = 1 - a;
		return `rgb(${Math.round(r + rest * base.r)}, ${Math.round(g + rest * base.g)}, ${Math.round(b + rest * base.b)})`;
	};

	let queued = false;
	const paint = () => {
		queued = false;
		const color = top_color();
		if (theme_color.content !== color) theme_color.content = color;
	};
	const queue = () => {
		if (queued) return;
		queued = true;
		requestAnimationFrame(paint);
	};
	// Bakteppene toner inn og ut, så fargen leses også når overgangen er ferdig.
	const queue_twice = () => {
		queue();
		setTimeout(queue, 320);
	};

	const start = () => {
		const observer = new MutationObserver(queue_twice);
		observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
		observer.observe(document.body, { attributes: true, attributeFilter: ["class"] });
		document.addEventListener("enk-sheet", queue_twice);
		window.jQuery?.(document).on("shown.bs.modal hidden.bs.modal", queue_twice);
		queue();
	};
	if (document.body) start();
	else document.addEventListener("DOMContentLoaded", start, { once: true });
})();
