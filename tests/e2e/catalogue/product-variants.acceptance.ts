import { expect, test, type Page, type Route } from '@playwright/test';
import { blue, variantProduct, white } from '../fixtures/catalogue-variant-data';
import type { ServerCartItem } from '../../../apps/web/lib/api/types';

const storefront = 'http://127.0.0.1:3100';
const api = 'http://127.0.0.1:4100';

const unexpectedByPage = new WeakMap<Page, string[]>();

test.use({ serviceWorkers: 'block', storageState: { cookies: [], origins: [] } });

test.beforeEach(async ({ context, page }) => {
  const quantities = new Map<string, number>();
  const unexpected: string[] = [];
  unexpectedByPage.set(page, unexpected);
  page.on('pageerror', error => unexpected.push(error.message));
  await context.routeWebSocket('**/*', socket => {
    unexpected.push('Unexpected WebSocket');
    socket.close();
  });
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    if (url.origin === storefront && method === 'GET') {
      if (url.pathname === '/_next/image' && !/^\/(products|images)\//.test(url.searchParams.get('url') ?? '')) {
        unexpected.push('Unexpected image source');
        return route.abort();
      }
      return route.continue();
    }

    if (url.origin === api && !request.headers().authorization && !request.headers().cookie) {
      const headers = { 'access-control-allow-origin': storefront, 'access-control-allow-credentials': 'true',
        'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS',
        'access-control-allow-headers': 'content-type,x-cart-token' };
      const paths = /^\/api\/v1\/(auth\/refresh|cart|cart\/items(?:\/[a-f\d-]+)?)$/;
      if (method === 'OPTIONS' && paths.test(url.pathname)) return route.fulfill({ status: 204, headers });
      if (method === 'POST' && url.pathname === '/api/v1/auth/refresh') {
        return route.fulfill({ status: 401, headers, json: { code: 'REFRESH_TOKEN_REQUIRED', message: 'Signed out' } });
      }
      function sendCart(route: Route, status = 200) {
        const items: ServerCartItem[] = [blue, white].flatMap(variant => {
          const quantity = quantities.get(variant.id);
          return quantity ? [{ id: variant.id, variantId: variant.id, quantity,
            isPurchasable: true, lineTotal: quantity * variant.price,
            product: { ...variantProduct, ...variant, id: variantProduct.id,
              selectedVariantId: variant.id, variantColour: variant.colourName, variants: [variant] } }] : [];
        });
        const subtotal = items.reduce((total, item) => total + item.lineTotal, 0);
        return route.fulfill({ status, headers, json: { id: 'synthetic-cart', items,
          subtotal, discountAmount: 0, totalBeforeShipping: subtotal, coupon: null, updatedAt: '2026-12-10T00:00:00Z',
          totalQuantity: items.reduce((total, item) => total + item.quantity, 0) } });
      }
      if (method === 'GET' && url.pathname === '/api/v1/cart') return sendCart(route);
      if (method === 'POST' && url.pathname === '/api/v1/cart/items') {
        const { productId, variantId, quantity } = request.postDataJSON();
        expect(productId).toBe(variantProduct.id);
        expect([blue.id, white.id]).toContain(variantId);
        const next = (quantities.get(variantId) ?? 0) + quantity;
        expect(next).toBeLessThanOrEqual(variantId === blue.id ? 2 : 1);
        quantities.set(variantId, next);
        return sendCart(route, 201);
      }
      if (method === 'PATCH' && url.pathname === `/api/v1/cart/items/${variantProduct.id}`) {
        const id = url.searchParams.get('variantId') ?? '';
        const { quantity } = request.postDataJSON();
        expect(id).toBe(blue.id);
        expect(quantity).toBe(2);
        quantities.set(id, quantity);
        return sendCart(route);
      }
    }
    unexpected.push(`${method} ${url.origin}${url.pathname}`);
    await route.abort();
  });
});

test.afterEach(({ page }) => {
  expect(unexpectedByPage.get(page)).toEqual([]);
});

test('card and detail swatches synchronize imagery, price, per-colour cart quantities and Buy Now', async ({ page }) => {
  await page.goto('/products');
  const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name: variantProduct.name }) });
  await expect(card.getByRole('img', { name: 'Blue fixture image' })).toBeVisible();
  await expect(card.getByText('₹1,600', { exact: true })).toBeVisible();
  await card.getByRole('button', { name: /Add .*Blue to cart/ }).click();
  await card.getByRole('button', { name: /Increase .*Blue quantity/ }).click();
  await expect(card.getByRole('button', { name: /Increase .*Blue quantity/ })).toBeDisabled();
  await card.getByRole('radio', { name: 'Blue' }).press('ArrowRight');
  await expect(card.getByRole('radio', { name: 'White' })).toBeChecked();
  await expect(card.getByRole('img', { name: 'Blue fixture image' })).toHaveCount(0);
  await expect(card.getByText('₹1,750.25', { exact: true })).toBeVisible();
  await card.getByRole('button', { name: /Add .*White to cart/ }).click();
  await expect(card.getByRole('button', { name: /Increase .*White quantity/ })).toBeDisabled();
  await card.getByRole('link', { name: `View ${variantProduct.name}` }).click();
  await expect(page).toHaveURL(new RegExp(`variant=${white.id}`));
  await expect(page.getByRole('radio', { name: 'White' })).toBeChecked();
  await expect(page.getByText(white.sku, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Buy .*White now/ }).click();
  await expect(page).toHaveURL(new RegExp(`buyNow=${variantProduct.slug}&variant=${white.id}`));
  await expect(page.getByRole('link', { name: 'Sign In', exact: true })).toBeVisible();
});

test('desktop price and stock facets preserve category, sorting, pagination and base products', async ({ page }) => {
  await page.goto('/products?category=e2e-pagination-alpha&sort=price-low-high');
  const filters = page.getByRole('complementary', { name: 'Catalogue filters' });
  await expect(filters.getByRole('radio', { name: 'In stock (13)' })).toBeVisible();
  const maximum = filters.getByRole('slider', { name: 'Maximum price slider' });
  await maximum.press('ArrowLeft');
  await expect(filters.getByRole('textbox', { name: 'Max (₹)' })).not.toHaveValue('');
  const minimum = filters.getByRole('slider', { name: 'Minimum price slider' });
  await minimum.press('ArrowRight');
  await expect(filters.getByRole('textbox', { name: 'Min (₹)' })).not.toHaveValue('');
  await filters.getByRole('textbox', { name: 'Min (₹)' }).fill('300');
  await filters.getByRole('textbox', { name: 'Max (₹)' }).fill('1750.25');
  await filters.getByRole('radio', { name: 'In stock (13)' }).check();
  await filters.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page.getByText('13 products found')).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(12);
  const base = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'E2E Pagination Product 14' }) });
  await expect(base.getByRole('radio')).toHaveCount(0);
  await expect(base.getByRole('button', { name: /Add .* to cart/ })).toBeEnabled();
  await page.getByRole('link', { name: 'Go to next product page' }).click();
  await expect(page).toHaveURL(url => url.searchParams.get('page') === '2' && url.searchParams.get('minimumPrice') === '300' &&
    url.searchParams.get('maximumPrice') === '1750.25' && url.searchParams.get('inStock') === 'true' &&
    url.searchParams.get('category') === 'e2e-pagination-alpha' && url.searchParams.get('sort') === 'price-low-high');
  await expect(page.getByRole('article')).toHaveCount(1);
  await page.goBack();
  await expect(page.getByRole('article')).toHaveCount(12);
});

test('mobile filter drawer fits a 320px viewport, restores focus and applies facets', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/products');
  const trigger = page.getByRole('button', { name: 'Filters', exact: true });
  await trigger.click();
  const drawer = page.getByRole('dialog', { name: 'Filters', exact: true });
  await expect(drawer).toBeVisible();
  expect(await drawer.evaluate(node => node.scrollWidth <= window.innerWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await drawer.getByRole('radio', { name: 'Out of stock (1)' }).check();
  await drawer.getByRole('button', { name: 'Apply filters' }).click();
  await expect(drawer).toBeHidden();
  await expect(page).toHaveURL(/inStock=false/);
  await expect(page.getByRole('article')).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.goto(`/products/${variantProduct.slug}`);
  await page.getByRole('radio', { name: 'Blue' }).press('ArrowRight');
  await expect(page.getByRole('radio', { name: 'White' })).toBeChecked();
  const purchase = page.getByRole('complementary', { name: 'Mobile purchase controls' });
  await expect(purchase.getByText('₹1,750.25', { exact: true })).toBeVisible();
  await expect(purchase.getByRole('button', { name: /Buy .*White now/ })).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
