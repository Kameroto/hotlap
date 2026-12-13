import { expect, test, type Page } from "@playwright/test";

const phone = "+12025550123";
const whatsapp = "+12025550124";
const floatingName = "Chat with us on WhatsApp";

async function renderedFonts(page: Page, selector: string) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const { root } = await cdp.send("DOM.getDocument");
    const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector });
    expect(nodeId).toBeGreaterThan(0);
    const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
    return fonts.filter(font => font.glyphCount > 0).map(({ familyName, isCustomFont, glyphCount }) => ({
      familyName, isCustomFont, glyphCount,
    }));
  } finally {
    await cdp.detach();
  }
}

test("Caddy serves the expected fonts, and Chromium renders their glyphs", async ({ page }, testInfo) => {
  const failedFonts: string[] = [];
  page.on("response", response => {
    if (response.request().resourceType() === "font" && !response.ok() && response.status() !== 304) failedFonts.push(response.url());
  });
  await page.goto("/contact");
  await expect(page.getByRole("heading", { name: "Contact & support", exact: true })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const body = await renderedFonts(page, "main article p");
  const heading = await renderedFonts(page, "main h1");
  await page.goto("/products/fixture-car");
  const sku = page.getByText("UI8D-FIXTURE", { exact: true });
  await expect(sku).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const mono = await renderedFonts(page, "main .font-mono");
  const evidence = { body, heading, mono, failedFonts };
  await testInfo.attach("rendered-fonts", { body: JSON.stringify(evidence), contentType: "application/json" });
  console.log(`Rendered fonts: ${JSON.stringify(evidence)}`);
  // The Rubik variable binary reports its embedded family as Rubik Light.
  for (const [actual, family] of [[body, /^Rubik(?: Light)?$/], [heading, /^Tomorrow(?: Bold)?$/], [mono, /^Geist Mono(?: Regular)?$/]] as const) {
    expect(actual).toEqual([expect.objectContaining({ familyName: expect.stringMatching(family), isCustomFont: true })]);
  }
  expect(failedFonts).toEqual([]);
  const settings = await page.request.get("/api/v1/business-settings");
  expect(settings.status()).toBe(200);
  expect(settings.headers()["strict-transport-security"]).toContain("max-age=");
});

test("unconfigured contacts stay hidden while storefront navigation remains usable", async ({ page }) => {
  await page.goto("/contact");
  await expect(page.getByRole("link", { name: "View your orders" })).toHaveAttribute("href", "/account/orders");
  await expect(page.getByRole("link", { name: "Open your account" })).toHaveAttribute("href", "/account");
  await expect(page.getByRole("link", { name: floatingName })).toHaveCount(0);
  await expect(page.locator('a[href^="tel:"], a[href^="mailto:"], a[href^="https://wa.me/"]')).toHaveCount(0);
  const footer = page.getByRole("contentinfo");
  await expect(footer.getByRole("link", { name: "Fixture Radio Gear" })).toHaveAttribute("href", "/products?category=fixture-radio-gear");
  await expect(footer).not.toContainText("Customer account tools");
  await expect(footer).not.toContainText("RC-focused catalogue");
});

test("admin can preview, validate and publish, and mobile customers can use configured channels", async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  const refresh = process.env.HOTLAP_BUSINESS_BROWSER_REFRESH;
  if (!refresh || !baseURL) throw new Error("Provide a synthetic admin refresh session for the disposable database.");
  await page.context().addCookies([{
    name: "hotlap_refresh_token", value: refresh, domain: "localhost", path: "/api/v1/auth", secure: true, httpOnly: true,
  }]);
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto("/admin?section=business");
  await expect(page.getByRole("heading", { name: "Business settings", exact: true })).toBeVisible();
  await page.getByLabel("Brand name").fill("Fixture RC Shop");
  await page.getByLabel("About description").fill("Fixture description for acceptance.");
  await page.getByLabel("Public business address").fill("Synthetic checkout district");
  await page.getByLabel("Support telephone").fill("555");
  const publish = page.getByRole("button", { name: "Publish business settings" });
  await publish.click();
  await expect(page.getByRole("alert").filter({ hasText: "Check the highlighted fields." })).toBeVisible();
  await expect(page.getByLabel("Support telephone")).toHaveAttribute("aria-invalid", "true");
  await page.getByLabel("Support telephone").fill(phone);
  await page.getByLabel("WhatsApp number").fill(whatsapp);
  await page.getByLabel("Support email").fill("help@example.invalid");
  await page.getByLabel("Instagram URL").fill("https://www.instagram.com/ui8d-fixture/");
  const timezone = page.getByRole("combobox", { name: "Timezone", exact: true });
  await expect(timezone).toHaveValue("");
  await expect(page.getByRole("button", { name: /Use Kolkata, Asia.*GMT\+05:30/ })).toBeVisible();
  await timezone.fill("Kathmandu");
  await timezone.press("ArrowDown");
  await timezone.press("Enter");
  await expect(timezone).toHaveValue(/Kathmandu.*GMT\+05:45/);

  await page.getByRole("button", { name: "Add weekly schedule" }).click();
  await page.getByRole("checkbox", { name: "Monday open" }).press("Space");
  await page.getByRole("checkbox", { name: "Tuesday open" }).check();
  await page.getByLabel("Monday opens").fill("09:15");
  await page.getByLabel("Monday closes").fill("17:45");
  await page.getByRole("button", { name: "Copy Monday timings" }).press("Enter");
  await expect(page.getByLabel("Tuesday opens")).toHaveValue("09:15");
  const preview = page.getByRole("complementary", { name: "Public preview" });
  await expect(preview).toContainText("Fixture RC Shop");
  await expect(preview).toContainText(whatsapp);
  await expect(preview).toContainText("Monday–Tuesday · 9:15 AM–5:45 PM");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);

  // Confirm the draft is private before publishing.
  const before = await page.request.get("/api/v1/business-settings");
  expect((await before.json()).settings.whatsappPhone).toBeNull();
  await publish.click();
  await expect(page.getByRole("status").filter({ hasText: "Business settings published." })).toBeVisible();
  await page.reload();
  await expect(timezone).toHaveValue(/Kathmandu.*GMT\+05:45/);
  await expect(page.getByLabel("Tuesday closes")).toHaveValue("17:45");
  await page.goto("/about");
  await expect(page.getByRole("heading", { name: "About Fixture RC Shop" })).toBeVisible();
  await expect(page.getByText("Fixture description for acceptance.")).toBeVisible();

  await page.goto("/contact");
  const main = page.getByRole("main");
  await expect(main.getByRole("link", { name: /Call support/ })).toHaveAttribute("href", `tel:${phone}`);
  await expect(main.getByRole("link", { name: /Email support/ })).toHaveAttribute("href", "mailto:help@example.invalid");
  await expect(main.getByRole("link", { name: "Fixture RC Shop on Instagram" })).toHaveAttribute("href", "https://www.instagram.com/ui8d-fixture/");
  await expect(main.getByText("Synthetic checkout district")).toBeVisible();
  await expect(main.getByText(/Kathmandu, Asia/)).toBeVisible();
  await expect(page.getByRole("contentinfo")).toContainText("Monday–Tuesday · 9:15 AM–5:45 PM");
  const floating = page.getByRole("link", { name: floatingName });
  await expect(floating).toHaveAttribute("href", `https://wa.me/${whatsapp.slice(1)}`);
  await floating.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(floating).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);

  const menu = page.getByRole("button", { name: /open navigation menu/i });
  await menu.click();
  const mobileNav = page.getByRole("navigation", { name: "Mobile navigation" });
  await expect(mobileNav).toBeVisible();
  const contact = mobileNav.getByRole("link", { name: "Contact" });
  await contact.focus();
  await expect(contact).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(mobileNav).toBeHidden();

  await page.goto("/products/fixture-car");
  await expect(page.getByRole("heading", { name: "Fixture car", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: floatingName })).toHaveCount(0);
  await page.goto("/checkout");
  await expect(page.getByRole("link", { name: floatingName })).toHaveCount(0);

  await page.goto("/admin?section=business");
  await expect(timezone).toHaveValue(/Kathmandu.*GMT\+05:45/);
  await page.getByRole("button", { name: "Clear weekly schedule" }).click();
  await page.getByRole("button", { name: "Clear timezone" }).click();
  await publish.click();
  await expect(page.getByRole("status").filter({ hasText: "Business settings published." })).toBeVisible();
  const { settings } = await (await page.request.get("/api/v1/business-settings")).json();
  expect(settings.weeklySchedule).toBeNull();
  expect(settings.timezone).toBeNull();
  expect(settings.operatingHours).toBe((await before.json()).settings.operatingHours);
  await page.goto("/contact");
  const contactMain = page.getByRole("main");
  await expect(contactMain.getByText(/Monday–Tuesday/)).toHaveCount(0);
  if (settings.operatingHours) {
    await expect(contactMain.getByText(settings.operatingHours, { exact: true })).toBeVisible();
  }
});
