import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// Første innlogging på et nytt testsite kan ta mer enn Playwrights fem sekunder.
const LOGIN_WAIT = { timeout: 20_000 };

// Etikett og adresse for hver seksjon. Hjem har ingen egen del i adressen.
const SECTIONS = [
  ["Hjem", ""],
  ["Salg", "salg"],
  ["Kjøp", "kjop"],
  ["Timer", "timer"],
  ["Bank", "bank"],
  ["Rapporter", "rapporter"],
  ["Produkter", "produkter"],
  ["Prosjekter", "prosjekter"],
  ["Kontakter", "kontakter"],
  ["MVA", "mva"],
  ["Årsoppgjør", "arsoppgjor"],
  ["Foretak", "foretak"],
];
const TABS = ["Hjem", "Salg", "Kjøp"];

async function open_app(page, context) {
  const errors = [];
  await context.route(/^https?:/, (route) => {
    const { hostname } = new URL(route.request().url());
    return hostname === "test.localhost" ? route.continue() : route.abort();
  });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("response", (response) => {
    if (response.status() >= 400)
      errors.push(`${response.status()} ${response.url()}`);
  });
  await page.goto("/login?redirect-to=%2Fdesk%2Fenk-norge");
  await page.locator("#login_email").fill("eier@example.invalid");
  await page.locator("#login_password").fill(process.env.ENK_TEST_PASSWORD);
  await page.locator("button.btn-login[type=submit]:visible").click();
  await expect(page).toHaveURL(/\/desk\/enk-norge$/, LOGIN_WAIT);
  await expect(page.locator("body")).toHaveClass(/\benk-shell\b/);
  return errors;
}

// Lenken til en seksjon: i sidemenyen på PC, i fanelinjen eller under «Mer» på mobil.
async function section_link(page, label, isMobile) {
  if (!isMobile) return page.locator(".enk-rail").getByRole("link", { name: label, exact: true });
  if (TABS.includes(label)) return page.locator(".enk-tabbar").getByRole("link", { name: label, exact: true });
  await page.locator(".enk-tabbar").getByRole("button", { name: "Mer" }).click();
  return page.getByRole("dialog", { name: "Mer" }).getByRole("link", { name: label, exact: true });
}

async function theme_picker(page, isMobile) {
  if (!isMobile) return page.locator(".enk-rail").getByRole("group", { name: "Tema" });
  await page.locator(".enk-tabbar").getByRole("button", { name: "Mer" }).click();
  return page.getByRole("dialog", { name: "Mer" }).getByRole("group", { name: "Tema" });
}

test("menyen åpner hver seksjon i ENK-skallet", async ({ page, context, isMobile }) => {
  const errors = await open_app(page, context);
  for (const [label, slug] of SECTIONS) {
    await (await section_link(page, label, isMobile)).click();
    await expect(page).toHaveURL(new RegExp(`/desk/enk-norge${slug ? `/${slug}` : ""}$`));
    await expect(page.locator("body")).toHaveClass(/\benk-shell\b/);
    await expect(page.locator("#page-enk-norge .enk-header h1")).toBeVisible();
    const marked = isMobile && !TABS.includes(label)
      ? page.locator(".enk-tabbar .enk-bar-more.is-active")
      : page.locator(isMobile ? ".enk-tabbar" : ".enk-rail").locator(`a[aria-current="page"]`, { hasText: label });
    await expect(marked).toBeVisible();
  }
  expect(errors).toEqual([]);
});

// Blokkene i sidekolonnen følger én rytme (se Layout i DESIGN.md). Tekst og felt er ikke sperret;
// bare sidetitler og store tall har negativ sperring.
function measure_page() {
  const root = document.querySelector("#page-enk-norge .enk-norge-page");
  const shown = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
  // Bunnlinjen i skjemaer klistrer seg og står utenfor rytmen.
  const blocks = [...root.children].filter((el) => shown(el) && ["static", "relative"].includes(getComputedStyle(el).position));
  const problems = [];
  for (let i = 1; i < blocks.length; i++) {
    const gap = Math.round(blocks[i].getBoundingClientRect().top - blocks[i - 1].getBoundingClientRect().bottom);
    if (![16, 24, 32].includes(gap)) problems.push(`${gap}px før ${blocks[i].className}`);
  }
  for (const el of root.querySelectorAll("*")) {
    if (!shown(el)) continue;
    const field = el.matches("input, textarea, select");
    const text = [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim());
    if (!field && !text) continue;
    const style = getComputedStyle(el);
    const spacing = [style.letterSpacing, field ? getComputedStyle(el, "::placeholder").letterSpacing : "normal"];
    const big = parseFloat(style.fontSize) >= 26;
    for (const value of spacing) {
      if (value !== "normal" && value !== "0px" && !(big && parseFloat(value) < 0)) problems.push(`${value} sperring i ${el.tagName} ${el.className}`);
    }
  }
  return [...new Set(problems)];
}

test("seksjonene har fast avstand mellom blokkene og ingen sperret tekst", async ({ page, context }) => {
  const errors = await open_app(page, context);
  for (const [label, slug] of SECTIONS) {
    await page.evaluate((route) => frappe.set_route("enk-norge", ...(route ? [route] : [])), slug);
    await expect(page).toHaveURL(new RegExp(`/desk/enk-norge${slug ? `/${slug}` : ""}$`));
    await page.waitForLoadState("networkidle");
    await expect.poll(() => page.evaluate(measure_page), { message: label }).toEqual([]);
  }
  expect(errors).toEqual([]);
});

// Desk-sider lastes etter ruteendringen. Skallet må slippe dem, ellers står brukeren uten meny.
test("Desk-sider utenfor ENK får Desks egen ramme", async ({ page, context, isMobile }) => {
  const errors = await open_app(page, context);
  await page.evaluate(async () => frappe.set_route("Form", "ENK Settings", (await frappe.db.get_list("ENK Settings", { limit: 1 }))[0].name));
  await expect(page).toHaveURL(/\/desk\/enk-settings\//);
  await expect(page.locator(".page-container:visible .form-layout")).toBeVisible();
  await expect(page.locator("body")).not.toHaveClass(/\benk-shell\b/);
  if (!isMobile) await expect(page.locator(".body-sidebar-container")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/desk\/enk-norge$/);
  await expect(page.locator("body")).toHaveClass(/\benk-shell\b/);
  expect(errors).toEqual([]);
});

test("Ny-menyen åpnes og lukkes med tastatur", async ({ page, context, isMobile }) => {
  const errors = await open_app(page, context);
  const opener = isMobile
    ? page.locator(".enk-tabbar").getByRole("button", { name: "Ny" })
    : page.locator(".enk-rail").getByRole("button", { name: "Ny" });
  await opener.click();
  const sheet = page.getByRole("dialog", { name: "Hva vil du lage?" });
  await expect(sheet.getByRole("button", { name: /Faktura/ })).toBeVisible();
  await expect(sheet.getByRole("button", { name: /Kvittering/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(opener).toBeFocused();
  expect(errors).toEqual([]);
});

// Hjemskjerm-appen på iPhone: viewport-fit=cover gir sikker sone nederst. Testen later som om
// hjemlinjen tar 34px og sjekker at faner, Ny-knapp, dialogknapper og skjemafot står over den.
test("bunnmenyen og knappene holder seg over hjemlinjen på mobil", async ({ page, context, isMobile }) => {
  test.skip(!isMobile, "Gjelder fanelinjen på mobil.");
  const errors = await open_app(page, context);
  expect(await page.locator('meta[name="viewport"]').getAttribute("content")).toContain("viewport-fit=cover");
  const status_matches_page = () => page.evaluate(() =>
    document.querySelector('meta[name="theme-color"]').content === getComputedStyle(document.body).backgroundColor);
  await expect.poll(status_matches_page, { message: "statuslinjen har sidens farge" }).toBe(true);

  await page.evaluate(() => document.body.style.setProperty("--enk-safe-bottom", "34px"));
  // Avstanden fra bunnen av skjermen til det laveste av elementene.
  const lift = (selector) => page.evaluate((selector) => Math.min(...[...document.querySelectorAll(selector)]
    .filter((el) => el.getClientRects().length)
    .map((el) => window.innerHeight - el.getBoundingClientRect().bottom)), selector);
  // iOS' egne faner slutter 8px ned i hjemlinjens sone.
  await expect.poll(() => lift(".enk-bar-item > span:last-child")).toBeGreaterThanOrEqual(26);
  expect(await lift(".enk-bar-new")).toBeGreaterThanOrEqual(26);

  // Heltekortet rulles opp under statuslinjen. Det skal ikke farge den når den leses på nytt.
  await expect(page.locator(".enk-hero-figure")).toBeVisible();
  await page.evaluate(() => {
    const hero = document.querySelector(".enk-hero");
    hero.closest(".main-section").scrollTop += hero.getBoundingClientRect().top + 20;
  });
  const hero_on_top = () => page.evaluate(() =>
    document.elementsFromPoint(innerWidth / 2, 1).some((el) => el.classList.contains("enk-hero")));
  await page.locator(".enk-tabbar").getByRole("button", { name: "Ny" }).click();
  const sheet = page.getByRole("dialog", { name: "Hva vil du lage?" });
  await expect.poll(status_matches_page, { message: "statuslinjen dempes med arket" }).toBe(false);
  await sheet.getByRole("button", { name: "Kunde", exact: true }).click();
  const create = page.locator(".modal.show .modal-footer .btn-primary");
  await expect(create).toBeVisible();
  // Dialogen glir opp når den åpnes, så målingen venter til den står stille.
  await expect.poll(() => lift(".modal.show .modal-footer .btn-primary")).toBeGreaterThanOrEqual(34);
  await page.locator(".modal.show .btn-modal-close").click();
  await expect(create).toBeHidden();
  await expect.poll(hero_on_top, { message: "heltekortet ligger under statuslinjen" }).toBe(true);
  await expect.poll(status_matches_page, { message: "statuslinjen har sidens farge etter dialogen" }).toBe(true);

  await page.evaluate(() => frappe.set_route("enk-norge", "salg", "ny"));
  await expect(page.locator(".enk-form-footer")).toBeVisible();
  const clearance = await page.evaluate(() =>
    document.querySelector(".enk-bar-new").getBoundingClientRect().top - document.querySelector(".enk-form-footer").getBoundingClientRect().bottom);
  expect(clearance, "skjemafoten står over Ny-knappen").toBeGreaterThanOrEqual(4);
  expect(errors).toEqual([]);
});

test("temavalget huskes og Hjem består tilgjengelighetssjekken i begge tema", async ({ page, context, isMobile }, info) => {
  const errors = await open_app(page, context);
  const switch_theme = (response) => new URL(response.url()).pathname.endsWith("switch_theme");
  const axe = async () => {
    const { violations } = await new AxeBuilder({ page }).include("#page-enk-norge").analyze();
    return violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) }));
  };
  expect.soft(await axe()).toEqual([]);

  let picker = await theme_picker(page, isMobile);
  await Promise.all([page.waitForResponse(switch_theme), picker.getByRole("button", { name: "Mørkt" }).click()]);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(page.locator("body")).toHaveClass(/\benk-shell\b/);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  picker = await theme_picker(page, isMobile);
  await expect(picker.getByRole("button", { name: "Mørkt" })).toHaveAttribute("aria-pressed", "true");
  if (isMobile) await page.keyboard.press("Escape");
  await page.screenshot({ path: info.outputPath("hjem-morkt.png") });
  expect.soft(await axe()).toEqual([]);

  // Tilbake til lyst, så de andre testene starter likt.
  picker = await theme_picker(page, isMobile);
  await Promise.all([page.waitForResponse(switch_theme), picker.getByRole("button", { name: "Lyst" }).click()]);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  expect(errors).toEqual([]);
});
