import { defineConfig } from "@playwright/test";

const origin = new URL(process.env.HOTLAP_BUSINESS_BROWSER_ORIGIN ?? "");
if (origin.protocol !== "https:" || origin.hostname !== "localhost" || !origin.port || origin.origin !== origin.href.slice(0, -1)) {
  throw new Error("Use the isolated HTTPS Caddy origin for business-settings acceptance.");
}

export default defineConfig({
  testMatch: "business-settings.acceptance.ts",
  workers: 1,
  timeout: 60_000,
  retries: 0,
  use: { baseURL: origin.origin, browserName: "chromium", ignoreHTTPSErrors: true },
});
