import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// Første innlogging på et nytt testsite kan ta mer enn Playwrights fem sekunder.
const LOGIN_WAIT = { timeout: 20_000 };

test("retter forfallsdatoen og lagrer en fakturakladd", async ({
  page,
  context,
}, info) => {
  const errors = [];
  const saleEndpoint = "/api/method/enk_norge.api.create_sale";
  let saveRequests = 0;
  await context.route(/^https?:/, (route) => {
    const { hostname } = new URL(route.request().url());
    return hostname === "test.localhost" ? route.continue() : route.abort();
  });
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === saleEndpoint) saveRequests++;
  });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("requestfailed", (request) => {
    errors.push(`${request.failure().errorText} ${request.url()}`);
  });
  page.on("response", (response) => {
    if (response.status() >= 400)
      errors.push(`${response.status()} ${response.url()}`);
  });

  await page.goto("/login?redirect-to=%2Fdesk%2Fenk-norge%2Fsalg");
  await page.locator("#login_email").fill("eier@example.invalid");
  await page.locator("#login_password").fill(process.env.ENK_TEST_PASSWORD);
  await page.locator("button.btn-login[type=submit]:visible").click();
  await expect(page).toHaveURL(/\/desk\/enk-norge\/salg$/, LOGIN_WAIT);
  await expect
    .poll(() => page.evaluate(() => window.frappe?.boot?.sitename))
    .toBe("test.localhost");

  const app = page.locator(".enk-norge-page");
  await app
    .getByRole("banner")
    .getByRole("button", { name: "Ny faktura", exact: true })
    .click();
  const customer = app.getByLabel(/^Kunde(?:\s*\*)?$/);
  await customer.fill("Fiktiv nettleserkunde");
  await app.getByRole("option", { name: /Fiktiv nettleserkunde/ }).click();
  await expect(app.getByText(/Fiktiv kundegate 1/)).toBeVisible();

  await app
    .getByRole("textbox", { name: "Fakturadato", exact: true })
    .fill("17.09.2026");
  await app
    .getByRole("textbox", { name: "Leveringsdato", exact: true })
    .fill("17.09.2026");
  const due = app.getByRole("textbox", { name: "Forfallsdato", exact: true });
  await due.fill("16.09.2026");
  await app
    .getByLabel("Beskrivelse", { exact: true })
    .fill("Fiktiv konsulenttime");
  await page.keyboard.press("Tab");
  await expect(app.getByLabel("Antall", { exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(app.getByLabel("Pris per enhet", { exact: true })).toBeFocused();
  await page.keyboard.type("1250");

  const save = app.getByRole("button", { name: "Lagre kladd" });
  await save.click();
  const invalidDue = app.getByText(
    "Forfallsdatoen kan ikke være før fakturadatoen."
  );
  await expect(invalidDue).toBeVisible();
  await expect(due).toBeFocused();
  await expect(due).toHaveAttribute("aria-invalid", "true");
  expect(saveRequests).toBe(0);
  await page.screenshot({ path: info.outputPath("ugyldig-forfall.png") });

  await due.fill("01.10.2026");
  const [saved] = await Promise.all([
    page.waitForResponse(
      (response) => new URL(response.url()).pathname === saleEndpoint
    ),
    save.click(),
  ]);
  expect(saved.ok()).toBe(true);
  await expect(page).toHaveURL(/\/enk-norge\/bilag\//);
  await expect(
    app.getByRole("heading", { name: "Fiktiv nettleserkunde" })
  ).toBeVisible();
  const document = app.getByRole("article", { name: "Bilaget" });
  await expect(document.getByText("Fiktiv konsulenttime")).toBeVisible();
  await expect(document.getByText("01.10.2026", { exact: true })).toBeVisible();
  const total = document.locator(".enk-totals > div").filter({
    has: page.getByText("Totalt", { exact: true }),
  });
  await expect(total.getByText(/1[.\s]?250,00/)).toBeVisible();
  await expect(
    app
      .getByRole("complementary", { name: "Status og handlinger" })
      .getByText("Kladd", { exact: true })
  ).toBeVisible();
  expect(saveRequests).toBe(1);

  await page.screenshot({ path: info.outputPath("fakturakladd.png") });
  const { violations } = await new AxeBuilder({ page })
    .include(".enk-sheet")
    .analyze();
  expect
    .soft(
      violations.map(({ id, nodes }) => ({
        id,
        targets: nodes.map(({ target }) => target),
      }))
    )
    .toEqual([]);
  expect(errors).toEqual([]);
});
