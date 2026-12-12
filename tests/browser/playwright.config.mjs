import { defineConfig, devices } from "@playwright/test";

const baseURL = process.env.ENK_TEST_URL;
const outputDir = process.env.ENK_TEST_ARTIFACTS;
if (!/^http:\/\/test\.localhost:\d+$/.test(baseURL || "") || !outputDir) {
  throw new Error("Start nettlesertesten med bash scripts/verify.sh.");
}

export default defineConfig({
  testMatch: "invoice.spec.mjs",
  outputDir,
  workers: 1,
  reporter: "list",
  timeout: 60_000,
  use: {
    baseURL,
    locale: "nb-NO",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobil", use: { ...devices["Pixel 7"] } },
  ],
});
