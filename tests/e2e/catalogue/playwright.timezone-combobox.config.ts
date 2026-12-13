import { defineConfig } from "@playwright/test";

const origin = new URL(process.env.HOTLAP_TIMEZONE_TEST_ORIGIN ?? "");
if (origin.protocol !== "http:" || origin.hostname !== "127.0.0.1" || !origin.port || origin.href !== `${origin.origin}/`) {
  throw new Error("Use an isolated loopback storefront for timezone combobox acceptance.");
}

export default defineConfig({
  testMatch: "timezone-combobox.acceptance.ts",
  workers: 1,
  timeout: 60_000,
  retries: 0,
  use: { baseURL: origin.origin, browserName: "chromium" },
});
