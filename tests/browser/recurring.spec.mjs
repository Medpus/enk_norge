import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// Første innlogging på et nytt testsite kan ta mer enn Playwrights fem sekunder.
const LOGIN_WAIT = { timeout: 20_000 };

// Frappes lenkefelt (awesomplete) peker aria-activedescendant på en liste som er lukket. Det er
// Frappes kontroll, ikke vår, så den holdes utenfor tilgjengelighetssjekken.
const axe = (page) =>
  new AxeBuilder({ page })
    .include(".enk-norge-page")
    .exclude("input[aria-owns^='awesomplete_list']")
    .analyze()
    .then(({ violations }) =>
      violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) }))
    );

// Produkt med pris per måned → fakturaen gjentas → bokført første måned med historikk →
// ny produktpris til den faste fakturaen → salgsrapport per produkt.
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
  await expect(page).toHaveURL(/\/desk\/enk-norge\/produkter\/ny$/, LOGIN_WAIT);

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

  // Den gamle lenken til «Ny fast faktura» går til fakturaskjemaet med gjentakelse på.
  await page.goto("/desk/enk-norge/salg/faste/ny");
  await expect(page).toHaveURL(/\/desk\/enk-norge\/salg\/ny\?gjenta=1$/);
  await expect(
    app.getByRole("checkbox", { name: "Send denne fakturaen hver måned" })
  ).toBeChecked();

  await page.goto("/desk/enk-norge/salg/ny");
  const repeat = app.getByRole("checkbox", {
    name: "Send denne fakturaen hver måned",
  });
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
  await expect(repeat).toBeChecked();
  await expect(
    app.getByText(
      "Denne fakturaen gjelder oktober 2026. Kladden for november 2026 lages 05.11.2026"
    )
  ).toBeVisible();
  expect.soft(await axe(page)).toEqual([]);
  await page.screenshot({ path: info.outputPath("faktura-gjentas.png") });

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
  const sheet = app.getByRole("article", { name: "Bilaget" });
  await expect(sheet.getByText(`${product} oktober 2026`)).toBeVisible();
  await expect(app.getByText(/Første måned i den faste fakturaen/)).toBeVisible();
  await app.getByRole("button", { name: "Bokfør", exact: true }).first().click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Bokfør", exact: true })
    .click();
  await expect(page.getByText("Bokført.", { exact: true })).toBeVisible();

  await page.goto("/desk/enk-norge/salg/faste");
  await expect(app.getByText("Faste inntekter per måned")).toBeVisible();
  await app.getByRole("link", { name: new RegExp(product) }).first().click();
  await expect(page).toHaveURL(
    new RegExp(`/desk/enk-norge/salg/faste/${message.recurring}$`)
  );
  await expect(
    app.getByText("Neste kladd lages 05.11.2026 for november 2026.")
  ).toBeVisible();
  await expect(app.getByText("oktober 2026").first()).toBeVisible();
  await expect(app.getByText("Ikke sendt").first()).toBeVisible();
  expect.soft(await axe(page)).toEqual([]);
  await page.screenshot({ path: info.outputPath("fast-faktura.png") });

  // Ny pris på produktet: appen spør før den faste fakturaen får den.
  await page.goto("/desk/enk-norge/produkter");
  await app.getByRole("link", { name: new RegExp(product) }).first().click();
  await app.getByRole("textbox", { name: "Pris uten MVA" }).fill("3000");
  await app.getByRole("button", { name: "Lagre endringer" }).click();
  await expect(
    page.getByText(/faste fakturaer har en annen pris for dette produktet/)
  ).toBeVisible();
  await page
    .locator(".modal:visible")
    .getByRole("button", { name: /^(Ja|Yes)$/ })
    .click();
  await expect(page.getByText(/har fått ny pris/)).toBeVisible();
  await page.goto(`/desk/enk-norge/salg/faste/${message.recurring}`);
  await expect(
    app.getByLabel("Pris per enhet", { exact: true }).first()
  ).toHaveValue(/^3\s?000/);

  await page.goto(
    "/desk/enk-norge/rapporter?fane=salg&periode=egen&fra=2026-10-01&til=2026-10-31"
  );
  await expect(
    app.getByRole("tab", { name: "Salg", selected: true })
  ).toBeVisible();
  const by_product = app.getByRole("region", { name: "Per produkt" });
  await expect(by_product.getByText(product)).toBeVisible();
  await expect(
    app.getByRole("region", { name: "Per fast faktura" }).getByText(product)
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath("salgsrapport.png") });
  expect(errors).toEqual([]);
});

// Første kladd styrer første måned: flyttes datoen, følger måneden i teksten med. Slettes kladden
// før neste måned er laget, slettes den faste fakturaen også.
test("første kladd kan flyttes og slettes sammen med den faste fakturaen", async ({
  page,
  context,
}) => {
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

  await page.goto("/login?redirect-to=%2Fdesk%2Fenk-norge%2Fsalg%2Fny%3Fgjenta%3D1");
  await page.locator("#login_email").fill("eier@example.invalid");
  await page.locator("#login_password").fill(process.env.ENK_TEST_PASSWORD);
  await page.locator("button.btn-login[type=submit]:visible").click();
  await expect(page).toHaveURL(/\/desk\/enk-norge\/salg\/ny\?gjenta=1$/, LOGIN_WAIT);

  const app = page.locator(".enk-norge-page");
  const title = `Fiktiv lisens ${Date.now().toString(36)}`;
  await app.getByLabel(/^Kunde(?:\s*\*)?$/).fill("Fiktiv nettleserkunde");
  await app.getByRole("option", { name: /Fiktiv nettleserkunde/ }).click();
  await expect(app.getByText(/Fiktiv kundegate 1/)).toBeVisible();
  const dates = async (day) => {
    await app.getByRole("textbox", { name: "Fakturadato", exact: true }).fill(day);
    await app.getByRole("textbox", { name: "Leveringsdato", exact: true }).fill(day);
    await app
      .getByRole("textbox", { name: "Forfallsdato", exact: true })
      .fill(day.replace(/^02/, "16"));
  };
  await dates("02.11.2026");
  await app.getByLabel("Beskrivelse", { exact: true }).fill(`${title} november 2026`);
  await app.getByLabel("Pris per enhet", { exact: true }).fill("400");
  await expect(
    app.getByRole("checkbox", { name: "Send denne fakturaen hver måned" })
  ).toBeChecked();
  const [saved] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/method/enk_norge.api.create_sale"
    ),
    app.getByRole("button", { name: "Lagre kladd" }).click(),
  ]);
  expect((await saved.json()).message.recurring).toBeTruthy();
  const sheet = app.getByRole("article", { name: "Bilaget" });
  await expect(sheet.getByText(`${title} november 2026`)).toBeVisible();

  await app.getByRole("button", { name: "Rediger kladd" }).click();
  await expect(
    app.getByText(/Kladden er første måned, november 2026, i den faste fakturaen/)
  ).toBeVisible();
  await dates("02.12.2026");
  await app.getByRole("button", { name: "Lagre kladd" }).click();
  await expect(sheet.getByText(`${title} desember 2026`)).toBeVisible();

  await app.getByRole("button", { name: "Slett kladden" }).click();
  await expect(
    page.getByText(/den faste fakturaen slettes også hvis ingen andre måneder er laget/)
  ).toBeVisible();
  await page
    .locator(".modal:visible")
    .getByRole("button", { name: /^(Ja|Yes)$/ })
    .click();
  await expect(
    page.getByText("Kladden og den faste fakturaen er slettet.")
  ).toBeVisible();
  await page.goto("/desk/enk-norge/salg/faste");
  // Den første testen har laget en fast faktura, så listen er lastet når summen vises.
  await expect(app.getByText("Faste inntekter per måned")).toBeVisible();
  await expect(app.getByText(title)).toHaveCount(0);
  expect(errors).toEqual([]);
});
