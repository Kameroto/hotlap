import { expect, test, type Locator } from "@playwright/test";
import type { BusinessSettings } from "../../../apps/web/lib/api/business-settings";
import { timezoneOptions } from "../../../services/api/src/business/settings";

const timezones = timezoneOptions(new Date("2027-01-15T12:00:00Z"));

async function moveIntoViewport(input: Locator, position: "upper" | "lower") {
  await input.evaluate((element, edge) => {
    const target = edge === "upper" ? 160 : window.innerHeight - 100;
    window.scrollBy({ top: element.getBoundingClientRect().top - target, behavior: "instant" });
  }, position);
}

async function expectContained(input: Locator, popup: Locator, side: "above" | "below") {
  await expect(popup).toBeVisible();
  await expect.poll(async () => {
    const anchor = await input.boundingBox();
    const group = await input.locator("..").boundingBox();
    if (!anchor || !group) return false;
    return popup.evaluate((element, { inputBox, groupWidth, placement }) => {
      const { top, bottom, right, left, width, height } = element.getBoundingClientRect();
      const viewport = document.documentElement;
      const placed = placement === "above" ? bottom <= inputBox.y : top >= inputBox.y + inputBox.height;
      return placed && height > 0 && height <= 288 && top >= 0 && left >= 0 &&
        bottom <= window.innerHeight && right <= viewport.clientWidth &&
        width <= groupWidth + 1 && viewport.scrollWidth === viewport.clientWidth;
    }, { inputBox: anchor, groupWidth: group.width, placement: side });
  }).toBe(true);
}

for (const width of [375, 390, 440, 768, 1440]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: 800 }, isMobile: width < 768, hasTouch: width < 1024 });

    test("timezone options stay inside the viewport and preserve the form value", async ({ page, baseURL }) => {
      let settings: BusinessSettings = {
        brandName: "HotLap", legalName: null, description: null, publicAddress: null, gstin: null,
        businessPhone: null, supportPhone: null, whatsappPhone: null, generalEmail: null, supportEmail: null,
        instagramUrl: null, facebookUrl: null, youtubeUrl: null, xUrl: null, operatingHours: null,
        timezone: null, weeklySchedule: null, revision: 1, updatedAt: "2027-01-15T12:00:00Z",
      };
      const submitted: (string | null)[] = [];
      await page.route("**/*", async route => {
        const url = new URL(route.request().url());
        if (url.origin !== baseURL) return route.abort();
        if (url.pathname === "/api/v1/auth/refresh") return route.fulfill({
          json: { accessToken: "fixture", user: { id: "fixture", role: "ADMIN", firstName: "Fixture", email: "admin@example.invalid" } },
        });
        if (url.pathname === "/api/v1/wishlist") return route.fulfill({ json: { items: [] } });
        if (url.pathname === "/api/v1/cart") return route.fulfill({
          json: { id: "fixture-cart", items: [], totalQuantity: 0, subtotal: 0, discountAmount: 0, totalBeforeShipping: 0,
            coupon: null, updatedAt: "2027-01-15T12:00:00Z" },
        });
        if (url.pathname === "/api/v1/admin/business-settings") {
          if (route.request().method() === "PUT") {
            const input = route.request().postDataJSON();
            submitted.push(input.timezone);
            if (!input.timezone && input.weeklySchedule) {
              return route.fulfill({ status: 400, json: { code: "VALIDATION_ERROR", message: "Invalid settings",
                details: [{ field: "timezone", message: "Choose a timezone for the weekly schedule." }] } });
            }
            settings = { ...settings, ...input, revision: settings.revision + 1 };
          }
          return route.fulfill({ json: { settings, timezones } });
        }
        if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 404, json: {} });
        return route.continue();
      });

      await page.goto("/admin?section=business");
      const input = page.getByRole("combobox", { name: "Timezone", exact: true });
      const trigger = page.getByRole("button", { name: "Show timezones" });
      const popup = page.getByRole("listbox");
      const publish = page.getByRole("button", { name: "Publish business settings" });
      await expect(input).toHaveValue("");
      await expect(page.getByRole("button", { name: /Use Kolkata.*GMT\+05:30/ })).toBeVisible();

      await moveIntoViewport(input, "upper");
      await trigger.click();
      await expectContained(input, popup, "below");
      expect(await popup.evaluate(element => {
        element.scrollTop = 100;
        return element.scrollTop > 0 && element.scrollHeight > element.clientHeight;
      })).toBe(true);
      await input.press("Escape");
      await expect(popup).toBeHidden();

      await moveIntoViewport(input, "lower");
      if (width < 1024) await trigger.tap();
      else await trigger.click();
      await expectContained(input, popup, "above");

      await input.fill("no such zone");
      await expect(page.getByText("No timezones match that search.")).toBeVisible();
      await input.press("Enter");
      expect(submitted).toEqual([]);
      await input.fill("Asia/Kathmandu");
      await input.press("ArrowDown");
      await expect(input).toBeFocused();
      await expect(input).toHaveAttribute("aria-activedescendant", /.+/);
      expect(await input.evaluate(element => getComputedStyle(element).outlineStyle)).not.toBe("none");
      await input.press("Enter");
      await expect(input).toHaveValue(/Kathmandu.*GMT\+05:45/);
      expect(submitted).toEqual([]);

      await input.fill("");
      await input.fill("New York");
      await input.press("Escape");
      await expect(popup).toBeHidden();
      await expect(input).toHaveValue(/Kathmandu/);
      await input.click();
      await expect(popup).toBeVisible();
      await page.getByLabel("Brand name").click();
      await expect(popup).toBeHidden();
      await expect(input).toHaveValue(/Kathmandu/);

      await page.getByRole("button", { name: "Add weekly schedule" }).click();
      await page.getByRole("checkbox", { name: "Monday open" }).check();
      await page.getByLabel("Monday opens").fill("09:15");
      await page.getByLabel("Monday closes").fill("17:45");
      await expect(page.getByRole("complementary", { name: "Public preview" })).toContainText("Kathmandu");
      expect(await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth)).toBe(true);

      await publish.click();
      await expect(page.getByText("Business settings published.")).toBeVisible();
      expect(submitted).toEqual(["Asia/Kathmandu"]);
      await page.reload();
      await expect(input).toHaveValue(/Kathmandu.*GMT\+05:45/);

      await input.focus();
      await input.press("Tab");
      const clear = page.getByRole("button", { name: "Clear timezone" });
      await expect(clear).toBeFocused();
      await clear.press("Enter");
      await expect(input).toHaveValue("");
      await publish.click();
      await expect(input).toHaveAttribute("aria-invalid", "true");
      await expect(page.getByText("Choose a timezone for the weekly schedule.")).toBeVisible();

      await input.fill("Europe/London");
      const london = page.getByRole("option", { name: /London.*GMT\+00:00/ });
      if (width < 1024) await london.tap();
      else await london.click();
      await expect(input).toHaveValue(/London/);
      await clear.click();
      await page.getByRole("button", { name: "Clear weekly schedule" }).click();
      await publish.click();
      await expect(page.getByText("Business settings published.")).toBeVisible();
      expect(submitted).toEqual(["Asia/Kathmandu", null, null]);
      expect(settings.timezone).toBeNull();
      expect(settings.weeklySchedule).toBeNull();
      expect(await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth)).toBe(true);
    });
  });
}
