import { expect, test, type Locator } from '@playwright/test';
import { themedProducts } from '../fixtures/themed-catalogue-data';

const storefront = 'http://127.0.0.1:3100';
const api = 'http://127.0.0.1:4100';
const [mjx, wltoys, battery, stand] = themedProducts;

test.use({ serviceWorkers: 'block', storageState: { cookies: [], origins: [] }, reducedMotion: 'reduce' });

test.beforeEach(async ({ context }) => {
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === storefront && request.method() === 'GET') {
      if (url.pathname === '/_next/image') expect(url.searchParams.get('url')).toMatch(/^\/(images|products)\//);
      return route.continue();
    }
    if (url.origin === api && request.method() === 'OPTIONS' && ['/api/v1/auth/refresh', '/api/v1/cart'].includes(url.pathname)) {
      return route.fulfill({ status: 204, headers: {
        'access-control-allow-origin': storefront, 'access-control-allow-credentials': 'true',
        'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type',
      } });
    }
    if (url.origin === api && ['POST /api/v1/auth/refresh', 'GET /api/v1/cart'].includes(`${request.method()} ${url.pathname}`)) {
      const headers = { 'access-control-allow-origin': storefront, 'access-control-allow-credentials': 'true' };
      if (url.pathname.endsWith('refresh')) return route.fulfill({ status: 401, headers,
        json: { code: 'REFRESH_TOKEN_REQUIRED', message: 'Signed out' } });
      return route.fulfill({ headers, json: {
        id: 'synthetic-cart', items: [{ id: 'synthetic-line', product: mjx, quantity: 1, isPurchasable: true, lineTotal: mjx.price }],
        subtotal: mjx.price, discountAmount: 0, totalBeforeShipping: mjx.price, totalQuantity: 1, coupon: null,
      } });
    }
    await route.abort();
    throw new Error(`Unexpected browser request to ${url.origin}${url.pathname}`);
  });
});

async function verifyImage(image: Locator, path: string) {
  await image.scrollIntoViewIfNeeded();
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => {
    const url = new URL(element.currentSrc || element.src);
    return url.searchParams.get('url') || url.pathname;
  })).toBe(path);
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0);
}

test('loads the matched hero and category art, preserves counts and navigates by category', async ({ page }) => {
  await page.goto('/');
  const hero = page.getByRole('region', { name: 'Homepage promotions' });
  await expect(hero.getByRole('button', { name: new RegExp(battery.name) })).toHaveCount(0);
  for (const product of [mjx, wltoys, stand]) {
    await hero.getByRole('button', { name: new RegExp(`: ${product.name}$`) }).click();
    await verifyImage(hero.getByRole('img'), `/images/hero/${product.slug}.webp`);
    await expect(hero.getByRole('link', { name: 'Shop Now' })).toHaveAttribute('href', `/products/${product.slug}`);
  }
  await page.setViewportSize({ width: 320, height: 800 });
  await hero.getByRole('button', { name: new RegExp(`: ${mjx.name}$`) }).click();
  const background = hero.getByRole('img');
  await expect(background).toHaveCSS('object-position', /^(?:100%|right) (?:50%|center)$/);
  const art = (await background.boundingBox())!;
  expect(art.width).toBe(320);
  expect(art.height).toBeLessThan((await hero.boundingBox())!.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  const categories = page.locator('#shop-by-category');
  for (const [name, slug, count] of [['RC Cars', 'rc-cars', '2 products'], ['Batteries & Chargers', 'batteries-chargers', '1 product'],
    ['3D Printed Accessories', '3d-printed-accessories', '1 product']]) {
    const link = categories.getByRole('link').filter({ hasText: name });
    await expect(link).toContainText(count);
    await verifyImage(link.locator('img'), `/images/categories/${slug}.webp`);
  }
  await categories.getByRole('link').filter({ hasText: 'Batteries & Chargers' }).click();
  await expect(page).toHaveURL(/category=batteries-chargers/);
  await expect(page.getByRole('article')).toHaveCount(1);
  const card = page.getByRole('article');
  const batteryImage = card.getByRole('img', { name: battery.images[0].alt, exact: true });
  await verifyImage(batteryImage, battery.images[0].url);
  await expect(batteryImage).toHaveCSS('filter', 'grayscale(1)');
  await expect(card.getByRole('button', { name: `Add ${battery.name} to cart` })).toBeDisabled();
});

test('loads themed product photos on homepage cards, product detail and cart', async ({ page }) => {
  await page.goto('/');
  const featured = page.getByRole('article').filter({ has: page.getByRole('heading', { name: mjx.name, exact: true }) });
  await verifyImage(featured.getByRole('img', { name: mjx.images[0].alt, exact: true }), mjx.images[0].url);
  await featured.getByRole('link', { name: `View ${mjx.name}` }).click();
  await expect(page).toHaveURL(new RegExp(`/products/${mjx.slug}$`));
  await verifyImage(page.getByRole('img', { name: mjx.images[0].alt, exact: true }).first(), mjx.images[0].url);
  await page.goto('/cart');
  await verifyImage(page.getByRole('main').getByRole('img', { name: mjx.images[0].alt, exact: true }), mjx.images[0].url);
});
