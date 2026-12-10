import type { Locator, Page } from '@playwright/test';
import { detailProducts, detailSlug, missingDetailSlug, slowDetailSlug, unavailableDetailSlug } from '../fixtures/catalogue-detail-data';
import { measureOverflow } from '../helpers/overflow';
import { test, expect } from './catalogue-test';

test.use({ detailCartOptions: {} });
test.describe.configure({ timeout: 60_000 });
const name = 'E2E Detail Discount';

async function openProduct(page: Page, slug = detailSlug) {
  await page.goto(`/products/${slug}`);
}

function purchase(page: Page) {
  return page.getByRole('region', { name: 'Product purchase' });
}

function addButton(panel: Locator, productName = name) {
  return panel.getByRole('button', { name: `Add ${productName} to cart`, exact: true });
}

function mobilePurchase(page: Page) {
  return page.getByRole('complementary', { name: 'Mobile purchase controls' });
}

test('renders the product identity, price, specifications and other products in its category', async ({ page, catalogueSafety }) => {
  await openProduct(page);
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name, exact: true })).toBeVisible();
  await expect(page).toHaveTitle(/E2E Detail Discount/);
  await expect(main.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('E2E Fixture Alpha');
  await expect(main.getByText('E2E Detail Brand', { exact: true }).first()).toBeVisible();
  await expect(main.getByText(/E2E-DETAIL-1/).first()).toBeVisible();
  await expect(main.getByText('Fictional detail description for isolated browser coverage.')).toBeVisible();
  await expect(main.getByRole('definition').filter({ hasText: 'Synthetic brushless' })).toBeVisible();
  await expect(main.getByLabel('3.2 out of 5 stars').first()).toBeVisible();
  await expect(main.getByText(/11 reviews/).first()).toBeVisible();
  await expect(purchase(page)).toContainText('₹300');
  await expect(purchase(page)).toContainText('₹450');
  await expect(purchase(page)).toContainText('33%');
  await expect(purchase(page).getByText('In Stock', { exact: true })).toBeVisible();
  await expect(main.getByRole('link', { name: 'E2E Detail Sold Out' }).first()).toBeVisible();
  await expect(main.getByRole('link', { name, exact: true })).toHaveCount(0);
  await expect(main.getByRole('heading', { level: 3, name: /^E2E Detail/ })).toHaveText([
    'E2E Detail Sold Out', 'E2E Detail Loading', 'E2E Detail Low Stock', 'E2E Detail Single Image',
  ]);
  await expect.poll(() => catalogueSafety.decisions.map(entry => entry.decision)).toEqual(
    expect.arrayContaining(['mock-detail-auth', 'mock-detail-cart']),
  );
});

test('selects the primary image and cycles through the ordered gallery', async ({ page }) => {
  await openProduct(page);
  const opener = page.getByRole('button', { name: `Open image gallery for ${name}` });
  const side = page.getByRole('button', { name: 'Show product image 2' });
  const primary = page.getByRole('button', { name: 'Show product image 1' });
  await expect(opener.getByRole('img', { name: 'Fictional primary angle' })).toBeVisible();
  await expect(primary).toHaveAttribute('aria-pressed', 'true');
  await side.press('Enter');
  await expect(side).toHaveAttribute('aria-pressed', 'true');
  await expect(opener.getByRole('img', { name: 'Fictional side angle' })).toBeVisible();
  await page.getByRole('button', { name: 'Previous product image' }).click();
  await expect(primary).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Previous product image' }).click();
  await expect(opener.getByRole('img', { name: 'Fictional rear angle' })).toBeVisible();
  await page.getByRole('button', { name: 'Next product image' }).click();
  await expect(primary).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Next product image' }).click();
  await expect(side).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Next product image' }).click();
  await expect(opener.getByRole('img', { name: 'Fictional rear angle' })).toBeVisible();
});

for (const action of ['Open', 'Expand']) {
  test(`lightbox contains keyboard focus and restores the ${action} opener`, async ({ page }) => {
    await openProduct(page);
    const opener = page.getByRole('button', { name: `${action} image gallery for ${name}` });
    await opener.press('Enter');
    const dialog = page.getByRole('dialog', { name: `${name} image gallery` });
    const close = dialog.getByRole('button', { name: 'Close image gallery' });
    await expect(dialog).toBeVisible();
    await expect(close).toBeFocused();
    await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe('hidden');
    await close.press('ArrowRight');
    await expect(dialog.getByRole('img', { name: 'Fictional side angle' })).toBeVisible();
    await close.press('ArrowLeft');
    await expect(dialog.getByRole('img', { name: 'Fictional primary angle' })).toBeVisible();
    for (const key of ['Shift+Tab', 'Tab']) {
      await page.keyboard.press(key);
      const focus = await dialog.evaluate(node => ({
        inside: node.contains(document.activeElement),
        browserChrome: !document.hasFocus() && document.activeElement === document.body,
      }));
      if (focus.browserChrome) await page.keyboard.press(key);
      else expect(focus.inside).toBe(true);
      await expect.poll(() => dialog.evaluate(node => node.contains(document.activeElement))).toBe(true);
    }
    if (action === 'Open') await page.keyboard.press('Escape');
    else await close.click();
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
    await expect.poll(() => page.evaluate(() => document.body.style.overflow)).not.toBe('hidden');
  });
}

test('single and missing images do not expose multiple-image controls', async ({ page }) => {
  await openProduct(page, 'e2e-detail-single');
  await expect(page.getByRole('button', { name: 'Open image gallery for E2E Detail Single Image' })
    .getByRole('img', { name: 'Fictional rear angle' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next product image' })).toHaveCount(0);
  await openProduct(page, 'e2e-detail-soldout');
  const fallback = page.getByRole('button', { name: 'Open image gallery for E2E Detail Sold Out' }).getByRole('img');
  await expect(fallback).toHaveAttribute('alt', 'E2E Detail Sold Out');
  await expect(fallback).toHaveAttribute('src', /product-placeholder/);
  await expect(page.getByRole('button', { name: 'Next product image' })).toHaveCount(0);
  await expect(purchase(page).getByText('Out of Stock')).toBeVisible();
  const add = addButton(purchase(page), 'E2E Detail Sold Out');
  await expect(add).toHaveText('Unavailable');
  await expect(add).toBeDisabled();
  await expect(purchase(page).getByRole('button', { name: 'Buy E2E Detail Sold Out now' })).toBeDisabled();
});

test.describe('controlled rejection', () => {
  test.use({ detailCartOptions: { rejectAddition: true } });

  test('shows the API error without success or a cart update and re-enables the controls', async ({ page, catalogueSafety }) => {
    await openProduct(page);
    const panel = purchase(page);
    const add = addButton(panel);
    await add.click();
    await expect(page.getByText('Synthetic stock limit reached.')).toBeVisible();
    await expect(page.getByText(`${name} added to your cart.`)).toHaveCount(0);
    await expect(add).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Cart with 0 items' })).toBeVisible();
    expect(catalogueSafety.detailCart?.additions).toEqual([{ productId: detailProducts[0].id, quantity: 1 }]);
  });
});

test.describe('missing detail', () => {
  test.use({ detailCartOptions: { scenario: 'missing' } });
  test('shows a not-found page with working browse recovery', async ({ page }) => {
    await openProduct(page, missingDetailSlug);
    await expect(page.getByRole('heading', { name: 'This page took a wrong turn' })).toBeVisible();
    await Promise.all([
      page.waitForURL('http://127.0.0.1:3100/products'),
      page.getByRole('link', { name: 'Browse Products' }).click(),
    ]);
    await expect(page.getByRole('searchbox', { name: 'Search products' })).toBeVisible();
  });
});

test.describe('upstream detail error', () => {
  test.use({ detailCartOptions: { scenario: 'upstream' } });
  test('shows safe detail-specific recovery and permits retry', async ({ page }) => {
    await openProduct(page, unavailableDetailSlug);
    const heading = page.getByRole('heading', { name: 'We couldn’t load this product' });
    await expect(heading).toBeVisible();
    await expect(page.getByText(/FIXTURE_DETAIL_UNAVAILABLE|Synthetic detail service failure/)).toHaveCount(0);
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(heading).toBeVisible();
    await page.getByRole('link', { name: 'Browse Products' }).click();
    await expect(page).toHaveURL('http://127.0.0.1:3100/products');
  });
});

test('streams product loading feedback before the detail renders', async ({ page }) => {
  await page.goto(`/products/${slowDetailSlug}`, { waitUntil: 'commit' });
  await expect(page.getByRole('status').filter({ hasText: 'Loading product details…' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'E2E Detail Loading', exact: true })).toBeVisible();
});

for (const width of [375, 390, 430, 768, 1024, 1440]) {
  test(`keeps the detail purchase and gallery usable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await openProduct(page);
    const panel = width < 768 ? mobilePurchase(page) : purchase(page);
    await expect(panel.getByRole('textbox', { name: 'Quantity' })).toHaveCount(0);
    const add = addButton(panel);
    if (width < 768) await expect(add).toBeInViewport({ ratio: 1 });
    else await expect(add).toBeVisible();
    await expect.poll(async () => (await page.evaluate(measureOverflow)).overflowingElements).toEqual([]);
    if (width >= 1024) await expect(panel).toHaveCSS('position', 'sticky');
    await page.getByRole('button', { name: `Open image gallery for ${name}` }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: 'Close image gallery' })).toBeInViewport({ ratio: 1 });
    await expect.poll(async () => (await page.evaluate(measureOverflow)).overflowingElements).toEqual([]);
    await page.keyboard.press('Escape');
    if (width < 768) {
      const footerLink = page.getByRole('contentinfo').getByRole('link').last();
      await footerLink.focus();
      await expect(mobilePurchase(page)).toBeHidden();
    }
  });
}
