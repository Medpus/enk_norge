import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// Produkt med pris per måned → fakturaen gjentas → fast faktura med historikk → salgsrapport.
test("et månedsprodukt gjør fakturaen til en fast faktura", async ({
  page,
  context,
}, info) => {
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

  await page.goto("/login?redirect-to=%2Fdesk%2Fenk-norge%2Fprodukter%2Fny");
  await page.locator("#login_email").fill("eier@example.invalid");
  await page.locator("#login_password").fill(process.env.ENK_TEST_PASSWORD);
  await page.locator("button.btn-login[type=submit]:visible").click();
  await expect(page).toHaveURL(/\/desk\/enk-norge\/produkter\/ny$/);

  const app = page.locator(".enk-norge-page");
  const product = `Fiktiv drift ${Date.now().toString(36)}`;
  await app.getByRole("textbox", { name: /^Navn/ }).fill(product);
  await app.getByRole("textbox", { name: "Pris uten MVA" }).fill("2500");
  await app
    .getByRole("combobox", { name: "Faktureres" })
    .selectOption("Month");
  await app.getByRole("button", { name: "Lagre produkt" }).click();
  await expect(page).toHaveURL(/\/desk\/enk-norge\/produkter$/);
  await expect(app.getByText(product)).toBeVisible();

  await page.goto("/desk/enk-norge/salg/ny");
  const customer = app.getByLabel(/^Kunde(?:\s*\*)?$/);
  await customer.fill("Fiktiv nettleserkunde");
  await app.getByRole("option", { name: /Fiktiv nettleserkunde/ }).click();
  await expect(app.getByText(/Fiktiv kundegate 1/)).toBeVisible();
  await app
    .getByRole("textbox", { name: "Fakturadato", exact: true })
    .fill("05.10.2026");
  await app
    .getByRole("textbox", { name: "Leveringsdato", exact: true })
    .fill("05.10.2026");
  await app
    .getByRole("textbox", { name: "Forfallsdato", exact: true })
    .fill("19.10.2026");

  await app.getByRole("button", { name: /Legg til fra produkter/ }).click();
  await app.getByRole("menuitem", { name: new RegExp(product) }).click();
  const repeat = app.getByRole("checkbox", {
    name: "Send denne fakturaen hver måned",
  });
  await expect(repeat).toBeChecked();
  await expect(
    app.getByText(
      "Denne fakturaen gjelder oktober 2026. Kladden for november 2026 lages 05.11.2026"
    )
  ).toBeVisible();
  expect(
    (await new AxeBuilder({ page }).include(".enk-norge-page").analyze())
      .violations
  ).toEqual([]);
  await page.screenshot({
    path: info.outputPath("faktura-gjentas.png"),
    fullPage: true,
  });

  const [saved] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
        "/api/method/enk_norge.api.create_sale"
    ),
    app.getByRole("button", { name: "Lagre kladd" }).click(),
  ]);
  expect(saved.status()).toBe(200);
  const { message } = await saved.json();
  expect(message.recurring).toBeTruthy();
  await expect(page).toHaveURL(/\/desk\/enk-norge\/bilag\//);

  await page.goto("/desk/enk-norge/salg/faste");
  await expect(app.getByText("Faste inntekter per måned")).toBeVisible();
  await app.getByRole("link", { name: new RegExp(product) }).first().click();
  await expect(page).toHaveURL(
    new RegExp(`/desk/enk-norge/salg/faste/${message.recurring}$`)
  );
  await expect(app.getByText("Neste kladd lages 05.11.2026 for november 2026.")).toBeVisible();
  await expect(app.getByText("oktober 2026")).toBeVisible();
  await expect(app.getByText("Kladd").first()).toBeVisible();
  expect(
    (await new AxeBuilder({ page }).include(".enk-norge-page").analyze())
      .violations
  ).toEqual([]);
  await page.screenshot({
    path: info.outputPath("fast-faktura.png"),
    fullPage: true,
  });

  await page.goto("/desk/enk-norge/rapporter?fane=salg");
  await expect(
    app.getByRole("tab", { name: "Salg", selected: true })
  ).toBeVisible();
  await expect(
    app
      .getByText("Ingen bokført salg i perioden")
      .or(app.getByText("Salg uten MVA"))
  ).toBeVisible();
  expect(errors).toEqual([]);
});
