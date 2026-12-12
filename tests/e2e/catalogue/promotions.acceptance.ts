import { expect, test } from '@playwright/test';
import type { BrowserContext } from '@playwright/test';
import { expandedArtwork, expandedProducts } from '../fixtures/expanded-catalogue-data';
import type { AdminBanner } from '../../../apps/web/lib/api/promotions';

test.use({ serviceWorkers: 'block', storageState: { cookies: [], origins: [] } });

test('managed hero preserves navigation, autoplay and responsive controls for nine promotions', async ({ page, context }) => {
  const storefront = 'http://127.0.0.1:3100';
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === storefront && route.request().method() === 'GET') return route.continue();
    if (url.origin === 'http://127.0.0.1:4100' && url.pathname === '/api/v1/auth/refresh') {
      const headers = { 'access-control-allow-origin': storefront, 'access-control-allow-credentials': 'true',
        'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type' };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      if (route.request().method() === 'POST') return route.fulfill({ status: 401, headers,
        json: { code: 'REFRESH_TOKEN_REQUIRED', message: 'Signed out' } });
    }
    await route.abort();
  });

  await page.clock.install();
  await page.goto('/');
  const hero = page.getByRole('region', { name: 'Homepage promotions' });
  const current = hero.locator('button[aria-current=true]');
  await expect(current).toHaveAccessibleName(/1 of 9/);
  await expect(hero.getByRole('group', { name: '1 of 9', exact: true }).getByText('Illustrative development promotion')).toBeVisible();
  await expect(hero.getByRole('link', { name: 'View this product' })).toHaveAttribute('href', `/products/${expandedProducts[0].slug}`);
  await expect(hero.getByRole('group', { name: '1 of 9', exact: true }).getByText(`₹${expandedProducts[0].price.toLocaleString('en-IN')}`, { exact: true })).toBeVisible();
  await expect(hero.getByRole('button', { name: 'Pause promotion autoplay' })).toBeVisible();
  await page.clock.runFor(5001);
  await expect(current).toHaveAccessibleName(/2 of 9/);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(hero.getByRole('button', { name: /promotion autoplay/ })).toHaveCount(0);
  await page.clock.runFor(6000);
  await expect(current).toHaveAccessibleName(/2 of 9/);
  await hero.getByRole('button', { name: 'Next promotion' }).click();
  await expect(current).toHaveAccessibleName(/3 of 9/);
  await hero.getByRole('button', { name: 'Next promotion' }).press('ArrowLeft');
  await expect(current).toHaveAccessibleName(/2 of 9/);

  await page.setViewportSize({ width: 320, height: 800 });
  const dots = hero.getByRole('group', { name: 'Choose a promotion' });
  await dots.getByRole('button', { name: /9 of 9/ }).click();
  await expect(current).toHaveAccessibleName(/9 of 9/);
  await expect(hero.getByRole('img')).toHaveCSS('object-position', /(?:right|78%|100%) (?:center|50%)/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  const stage = hero.locator('[aria-live]');
  await stage.evaluate(element => {
    const start = new Touch({ identifier: 0, target: element, clientX: 240, clientY: 250 });
    const end = new Touch({ identifier: 0, target: element, clientX: 100, clientY: 260 });
    element.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [start] }));
    element.dispatchEvent(new TouchEvent('touchend', { bubbles: true, changedTouches: [end] }));
  });
  await expect(current).toHaveAccessibleName(/1 of 9/);
});

test('all catalogue artwork loads from the production storefront', async ({ request }) => {
  expect(new Set(expandedArtwork).size).toBe(26);
  await Promise.all(expandedArtwork.map(async src => {
    const response = await request.get(src);
    expect(response.status(), src).toBe(200);
    expect(response.headers()['content-type'], src).toContain('image/webp');
    expect((await response.body()).toString('ascii', 8, 12), src).toBe('WEBP');
  }));
});

const storefront = 'http://127.0.0.1:3100';
const api = 'http://127.0.0.1:4100';
const cors = { 'access-control-allow-origin': storefront, 'access-control-allow-credentials': 'true',
  'access-control-allow-headers': 'authorization, content-type, x-cart-token',
  'access-control-allow-methods': 'GET, POST, PUT, OPTIONS' };

test('expanded RC Cars expose both colours, per-line limits, sold-out states and Buy Now', async ({ page, context }) => {
  const product = expandedProducts.find(item => item.slug === 'udi-1601')!;
  const [blue, white] = product.variants!;
  const quantities = new Map<string, number>();
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    if (url.origin === storefront && method === 'GET') return route.continue();
    if (url.origin !== api || !['/api/v1/auth/refresh', '/api/v1/cart', '/api/v1/cart/items'].includes(url.pathname)) return route.abort();
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (url.pathname.endsWith('/refresh')) return route.fulfill({ status: 401, headers: cors,
      json: { code: 'REFRESH_TOKEN_REQUIRED', message: 'Signed out' } });
    if (method === 'POST') {
      const { productId, variantId, quantity } = request.postDataJSON();
      expect(productId).toBe(product.id);
      const selected = product.variants!.find(item => item.id === variantId)!;
      const next = (quantities.get(variantId) ?? 0) + quantity;
      expect(next).toBeLessThanOrEqual(selected.stockQuantity);
      quantities.set(variantId, next);
    }
    const items = [blue, white].flatMap(variant => {
      const quantity = quantities.get(variant.id);
      return quantity ? [{ id: variant.id, variantId: variant.id, quantity, isPurchasable: true,
        lineTotal: quantity * variant.price, product: { ...product, ...variant, id: product.id,
          selectedVariantId: variant.id, variantColour: variant.colourName } }] : [];
    });
    const subtotal = items.reduce((total, item) => total + item.lineTotal, 0);
    return route.fulfill({ status: method === 'POST' ? 201 : 200, headers: cors, json: {
      id: 'expanded-fixture-cart', items, subtotal, discountAmount: 0, totalBeforeShipping: subtotal,
      totalQuantity: items.reduce((total, item) => total + item.quantity, 0), coupon: null,
    } });
  });

  await page.goto('/products?category=rc-cars&sort=price-low-high');
  await expect(page.getByText('7 products found')).toBeVisible();
  const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name: product.name, exact: true }) });
  await expect(card.getByRole('img', { name: blue.images[0].alt })).toBeVisible();
  await card.getByRole('button', { name: /Add .*Blue to cart/ }).click();
  await card.getByRole('radio', { name: 'Blue' }).press('ArrowRight');
  await expect(card.getByRole('radio', { name: 'White' })).toBeChecked();
  await expect(card.getByRole('img', { name: white.images[0].alt })).toBeVisible();
  await expect(card.getByText('₹6,599', { exact: true })).toBeVisible();
  await card.getByRole('button', { name: /Add .*White to cart/ }).click();
  await expect(card.getByRole('button', { name: /Increase .*White quantity/ })).toBeDisabled();
  expect([...quantities.values()]).toEqual([1, 1]);

  const soldOut = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'MJX Hyper Go 14304', exact: true }) });
  const whiteSwatch = soldOut.getByRole('radio', { name: 'White (out of stock)' });
  await soldOut.locator('label').filter({ has: page.getByRole('radio', { name: 'White (out of stock)' }) }).click();
  await expect(whiteSwatch).toBeChecked();
  await expect(soldOut.getByRole('button', { name: /Add .*White to cart/ })).toBeDisabled();
  await card.getByRole('link', { name: `View ${product.name}` }).click();
  await expect(page).toHaveURL(new RegExp(`variant=${white.id}`));
  const detailSwatches = page.getByRole('group', { name: 'Colour · White', exact: true });
  await expect(detailSwatches.getByRole('radio', { name: 'White', exact: true })).toBeChecked();
  await expect(page.getByText(white.sku, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Buy .*White now/ }).click();
  await expect(page).toHaveURL(new RegExp(`buyNow=${product.slug}&variant=${white.id}`));
  await expect(page.getByRole('link', { name: 'Sign In', exact: true })).toBeVisible();
});

test('promotional admin validates, previews, saves, reloads conflicts, deactivates and archives', async ({ page, context }) => {
  const product = expandedProducts[0];
  const token = 'synthetic-release-banner-admin';
  const version = '2026-12-11T12:00:00.000Z';
  const bannerId = '00000000-0000-4000-8000-000000002370';
  const imageUrls = expandedArtwork.filter(path => path.startsWith('/images/hero/'));
  let banner: AdminBanner | undefined;
  let stale = true;
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    if (url.origin === storefront && method === 'GET') return route.continue();
    if (url.origin !== api) return route.abort();
    const respond = (json: object, status = 200) => route.fulfill({ json, status, headers: cors });
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (method === 'POST' && url.pathname === '/api/v1/auth/refresh') return respond({
      accessToken: token, user: { id: bannerId, role: 'ADMIN', firstName: 'Synthetic', lastName: 'Operator',
        email: 'fixture@example.invalid', emailVerifiedAt: version, createdAt: version, phone: null },
    });
    if (url.pathname === '/api/v1/cart') return respond({ items: [], totalQuantity: 0, subtotal: 0 });
    if (url.pathname === '/api/v1/wishlist') return respond({ items: [], totalItems: 0 });
    expect(request.headers()['authorization']).toBe(`Bearer ${token}`);
    if (method === 'GET' && url.pathname === '/api/v1/admin/products') {
      return respond({ products: [{ ...product, status: 'ACTIVE' }], canManageCatalogue: true, categories: [] });
    }
    if (method === 'GET' && url.pathname === '/api/v1/admin/promotions') return respond({
      imageUrls, asOf: version, banners: banner ? [banner] : [],
    });
    if ((method === 'POST' || method === 'PUT') && url.pathname.startsWith('/api/v1/admin/promotions')) {
      const input = request.postDataJSON();
      expect(input.productId).toBe(product.id);
      expect(input.imageUrl).toBe(imageUrls[0]);
      if (method === 'POST') {
        expect(input.startsAt).toBe('2030-01-01T10:00:00.000Z');
        expect(input.endsAt).toBe('2030-01-01T12:00:00.000Z');
        expect(input.priority).toBe(12);
        expect(input.status).toBe('ACTIVE');
      }
      if (method === 'PUT') {
        expect(input.updatedAt).toBe(banner?.updatedAt);
        if (stale) {
          stale = false;
          banner = { ...banner!, heading: 'Concurrent edit', updatedAt: '2026-12-11T12:00:02.000Z' };
          return respond({ code: 'CATALOGUE_CONFLICT', message: 'This record changed. Reload it before trying again.' }, 409);
        }
      }
      banner = { ...input, id: bannerId, updatedAt: new Date(Date.parse(banner?.updatedAt ?? version) + 1000).toISOString(),
        product: { id: product.id, name: product.name, sku: product.sku, status: 'ACTIVE' } };
      return respond(banner!, method === 'POST' ? 201 : 200);
    }
    return route.abort();
  });

  await page.goto('/admin?section=promotions');
  await page.getByRole('button', { name: 'New banner' }).click();
  await page.getByRole('combobox', { name: 'Product', exact: true }).selectOption(product.id);
  await page.getByLabel('Heading', { exact: true }).fill('Weekend promotion');
  await page.getByLabel('Description', { exact: true }).fill('Illustrative development banner');
  await page.getByLabel('Priority (lowest first)', { exact: true }).fill('12');
  await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('ACTIVE');
  await page.getByLabel('Start (UTC)').fill('2030-01-01T10:00');
  await page.getByLabel('End (UTC)').fill('2030-01-01T09:00');
  await expect(page.getByRole('figure', { name: 'Banner preview' })).toContainText('Weekend promotion');
  await page.getByRole('button', { name: 'Save banner' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'End must be after start' })).toBeVisible();
  await page.getByLabel('End (UTC)').fill('2030-01-01T12:00');
  await page.getByRole('button', { name: 'Save banner' }).click();
  await expect(page.getByText('Scheduled · Priority 12', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Edit Weekend promotion' }).click();
  await page.getByRole('button', { name: 'Save banner' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'This record changed' })).toBeVisible();
  await page.getByRole('button', { name: 'Reload record' }).click();
  await expect(page.getByLabel('Heading', { exact: true })).toHaveValue('Concurrent edit');
  await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('INACTIVE');
  await page.getByRole('button', { name: 'Save banner' }).click();
  await expect(page.getByText('Inactive · Priority 12', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Edit Concurrent edit' }).click();
  await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('ARCHIVED');
  await page.getByRole('button', { name: 'Save banner' }).click();
  await page.getByRole('button', { name: 'Preview Concurrent edit' }).click();
  await expect(page.getByLabel('Heading', { exact: true })).toBeDisabled();
});

const lifecycleVersion = '2026-12-11T12:00:00.000Z';
async function mockAccount(context: BrowserContext, role: 'ADMIN' | 'STAFF' | 'CUSTOMER') {
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === storefront && request.method() === 'GET') return route.continue();
    if (url.origin !== api) return route.abort();
    const respond = (json: object) => route.fulfill({ json, headers: cors });
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (url.pathname === '/api/v1/auth/refresh') return respond({ accessToken: 'synthetic-lifecycle-user', user: {
      id: '00000000-0000-4000-8000-000000002391', role, firstName: 'Synthetic', lastName: 'User',
      email: 'lifecycle@example.invalid', emailVerifiedAt: lifecycleVersion, createdAt: lifecycleVersion, phone: null,
    } });
    if (url.pathname === '/api/v1/cart') return respond({ items: [], totalQuantity: 0, subtotal: 0 });
    if (url.pathname === '/api/v1/wishlist') return respond({ items: [], totalItems: 0 });
    return route.abort();
  });
}

test('banner filters and lifecycle actions handle conflicts, confirmations and status counts', async ({ page, context }) => {
  const imageUrls = expandedArtwork.filter(path => path.startsWith('/images/hero/'));
  const product = { ...expandedProducts[0], status: 'ACTIVE' } as const;
  const active: AdminBanner = {
    id: '00000000-0000-4000-8000-000000002392', status: 'ACTIVE', heading: 'Scheduled fixture',
    product, productId: product.id, imageUrl: imageUrls[0], description: 'Illustrative', ctaLabel: 'Shop now',
    priority: 12, startsAt: '2030-01-01T10:00:00.000Z', endsAt: '2030-01-01T12:00:00.000Z', updatedAt: lifecycleVersion,
  };
  const archived: AdminBanner = { ...active, id: '00000000-0000-4000-8000-000000002393', status: 'ARCHIVED', heading: 'Archived fixture' };
  let banners = [active, archived];
  const duplicatedStatuses: AdminBanner['status'][] = [];
  let restoreRequests = 0;
  let stale = true;
  await mockAccount(context, 'ADMIN');
  await context.route(`${api}/api/v1/admin/promotions**`, async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const respond = (json: object, status = 200) => route.fulfill({ json, status, headers: cors });
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    expect(request.headers()['authorization']).toBe('Bearer synthetic-lifecycle-user');
    if (request.method() === 'GET') return respond({ imageUrls, asOf: lifecycleVersion, banners });
    const [, id, action] = path.match(/\/promotions\/([^/]+)\/(restore|duplicate)$/)!;
    const source = banners.find(banner => banner.id === id)!;
    const nextVersion = new Date(Date.parse(source.updatedAt) + 1000).toISOString();
    expect(request.method()).toBe('POST');
    expect(request.postDataJSON()).toEqual({ updatedAt: source.updatedAt, ...(action === 'restore' && { confirmed: true }) });
    if (stale) {
      stale = false;
      banners = banners.map(banner => banner.id === id ? { ...banner, heading: 'Updated scheduled fixture', updatedAt: nextVersion } : banner);
      return respond({ code: 'CATALOGUE_CONFLICT', message: 'This record changed. Reload it before trying again.' }, 409);
    }
    const result: AdminBanner = { ...source, status: 'INACTIVE', startsAt: null, endsAt: null, updatedAt: nextVersion };
    if (action === 'restore') {
      restoreRequests++;
      banners = banners.map(banner => banner.id === id ? result : banner);
    } else {
      duplicatedStatuses.push(source.status);
      result.id = `00000000-0000-4000-8000-00000000239${3 + duplicatedStatuses.length}`;
      banners.push(result);
    }
    return respond(result, action === 'restore' ? 200 : 201);
  });

  await page.goto('/admin?section=promotions');
  const filters = page.getByRole('group', { name: 'Filter banners by status' });
  const filter = (name: string) => filters.getByRole('button', { name, exact: true });
  const list = page.getByRole('list', { name: 'Banners' });
  await expect(filter('All (2)')).toHaveAttribute('aria-pressed', 'true');
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await filter('Inactive (0)').press('Enter');
  await expect(page.getByText('No inactive banners.')).toBeVisible();
  await filter('Active (1)').click();
  await expect(filter('Active (1)')).toHaveAttribute('aria-pressed', 'true');
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list.getByText('Scheduled · Priority 12', { exact: false })).toBeVisible();
  await expect(list.getByRole('button', { name: /^Restore/ })).toHaveCount(0);
  await list.getByRole('button', { name: 'Duplicate Scheduled fixture' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'This record changed' })).toBeVisible();
  await page.getByRole('button', { name: 'Reload record' }).click();
  await list.getByRole('button', { name: 'Duplicate Updated scheduled fixture' }).click();
  await expect(filter('Inactive (1)')).toBeVisible();
  await expect(page.getByText('Banner duplicated as inactive.')).toBeVisible();

  await filter('Inactive (1)').click();
  await list.getByRole('button', { name: 'Edit Updated scheduled fixture' }).click();
  await expect(page.getByLabel('Start (UTC)')).toHaveValue('');
  await expect(page.getByLabel('End (UTC)')).toHaveValue('');
  await page.getByRole('button', { name: 'Close banner' }).click();
  await list.getByRole('button', { name: 'Duplicate Updated scheduled fixture' }).click();
  await expect(filter('Inactive (2)')).toBeVisible();

  await filter('Archived (1)').click();
  await list.getByRole('button', { name: 'Preview Archived fixture' }).click();
  await expect(page.getByLabel('Heading', { exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Save banner' })).toHaveCount(0);
  await list.getByRole('button', { name: 'Duplicate Archived fixture' }).click();
  await expect(filter('Inactive (3)')).toBeVisible();

  const restore = list.getByRole('button', { name: 'Restore Archived fixture' });
  page.once('dialog', dialog => dialog.dismiss());
  await restore.click();
  expect(restoreRequests).toBe(0);
  await expect(filter('Archived (1)')).toHaveAttribute('aria-pressed', 'true');
  const dialogMessage = new Promise<string>(resolve => page.once('dialog', async dialog => {
    resolve(dialog.message());
    await dialog.accept();
  }));
  await restore.click();
  expect(await dialogMessage).toContain('Its scheduling dates will be cleared');
  await expect(page.getByText('Banner restored as inactive.')).toBeVisible();
  await expect(page.getByText('No archived banners.')).toBeVisible();
  await expect(filter('Archived (0)')).toHaveAttribute('aria-pressed', 'true');
  await expect(filter('Inactive (4)')).toBeVisible();
  await expect(filter('All (5)')).toBeVisible();
  expect(restoreRequests).toBe(1);
  expect(duplicatedStatuses).toEqual(['ACTIVE', 'INACTIVE', 'ARCHIVED']);
});

for (const [role, title] of [['ADMIN', 'Admin'], ['STAFF', 'Staff'], ['CUSTOMER', 'Customer']] as const) {
  test(`${role} account sidebar uses the correct heading and links`, async ({ page, context }) => {
    await mockAccount(context, role);
    await page.goto('/account');
    await expect(page.getByRole('heading', { name: `${title} Account`, exact: true })).toBeVisible();
    const sidebar = page.getByRole('navigation', { name: `${title} account`, exact: true });
    await expect(sidebar.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
    await expect(sidebar.getByRole('link', { name: 'Admin console' })).toHaveCount(role === 'CUSTOMER' ? 0 : 1);
    await expect(sidebar.getByRole('link', { name: 'Operator security' })).toHaveCount(role === 'CUSTOMER' ? 0 : 1);
  });
}
