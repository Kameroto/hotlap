import { expect, test as base } from '@playwright/test';
import type { AdminCategory, AdminProduct, Adjustment } from '../../../apps/web/lib/api/admin-catalogue';
import type { UserRole } from '../../../apps/web/lib/api/types';
import { detailProducts } from '../fixtures/catalogue-detail-data';

const site = 'http://127.0.0.1:3100';
const api = 'http://127.0.0.1:4100';
const token = 'synthetic-admin-catalogue-browser-token';
const version = '2026-01-01T00:00:00.000Z';
const nextVersion = '2026-01-01T00:00:01.000Z';
const product: AdminProduct = { ...detailProducts[1]!, status: 'DRAFT', updatedAt: version };
const category: AdminCategory = { ...product.category, description: null, isActive: true, sortOrder: 1, updatedAt: version };
const path = `/api/v1/admin/products/${product.id}`;

const test = base.extend<{ role: UserRole | null; mfa: boolean; access: string[] }>({
  role: ['ADMIN', { option: true }],
  mfa: [true, { option: true }],
  storageState: { cookies: [], origins: [] },
  serviceWorkers: 'block',
  access: [async ({ context, page, role, mfa }, use, info) => {
    expect(info.config.metadata.production).toBe(true);
    expect(process.env.HOTLAP_CATALOGUE_RUNNER_DIR).toBeTruthy();
    const access: string[] = [];
    const unexpected: string[] = [];
    const errors: string[] = [];
    let item = { ...product };
    let listedCategory = { ...category };
    let adjustment: Adjustment | undefined;
    page.on('pageerror', error => errors.push(error.name));
    await context.routeWebSocket('**/*', socket => { unexpected.push('WebSocket'); socket.close(); });
    await context.route('**/*', async route => {
      const request = route.request();
      const method = request.method();
      const url = new URL(request.url());
      const endpoint = url.pathname;
      const headers = request.headers();
      const credential = headers.authorization;
      const cors = { 'access-control-allow-origin': site, 'access-control-allow-credentials': 'true',
        'access-control-allow-headers': 'authorization, content-type, x-cart-token',
        'access-control-allow-methods': 'GET, POST, PUT, PATCH, OPTIONS' };
      const respond = (json: object, status = 200) => route.fulfill({ json, status, headers: cors });
      if (!url.username && !url.password && !headers.cookie) {
        if (url.origin === site && !credential && !endpoint.startsWith('/api/') && ['GET', 'HEAD'].includes(method)) {
          return route.continue();
        }
        const adminEndpoint = ['/api/v1/admin/products', '/api/v1/admin/categories', path, `${path}/status`, `${path}/stock-adjustments`].includes(endpoint);
        if (url.origin === api && (adminEndpoint || ['/api/v1/auth/refresh', '/api/v1/cart', '/api/v1/wishlist'].includes(endpoint))) {
          if (method === 'OPTIONS' && headers.origin === site) return route.fulfill({ status: 204, headers: cors });
          if (method === 'POST' && endpoint === '/api/v1/auth/refresh' && !credential) {
            if (!role) return respond({ code: 'REFRESH_TOKEN_REQUIRED', message: 'Sign in.' }, 401);
            return respond({ accessToken: token, user: { id: 'synthetic-catalogue-user', email: 'operator@example.invalid',
              firstName: 'Synthetic', lastName: 'Operator', role, phone: null, emailVerifiedAt: version, createdAt: version } });
          }
          if (method === 'GET' && endpoint === '/api/v1/cart' && (!credential || credential === `Bearer ${token}`)) {
            return respond({ items: [], totalQuantity: 0, subtotal: 0, discountAmount: 0, totalBeforeShipping: 0, coupon: null });
          }
          if (method === 'GET' && endpoint === '/api/v1/wishlist' && credential === `Bearer ${token}`) return respond({ items: [], totalItems: 0 });
          if (adminEndpoint && credential === `Bearer ${token}` && (role === 'ADMIN' || role === 'STAFF')) {
            access.push(`${method} ${endpoint}`);
            if (!mfa && method === 'GET' && endpoint === '/api/v1/admin/products') {
              return respond({ code: 'OPERATOR_MFA_REQUIRED', message: 'Verify your passkey.' }, 403);
            }
            if (mfa && method === 'GET' && endpoint === '/api/v1/admin/products') {
              const page = Number(url.searchParams.get('page'));
              return respond({ products: [{ ...item, price: String(item.price) }], categories: [listedCategory], canManageCatalogue: role === 'ADMIN',
                pagination: { page, pageSize: 20, totalPages: 2, totalItems: 21 } });
            }
            if (mfa && method === 'GET' && endpoint === path) return respond({ product: item, adjustments: adjustment ? [adjustment] : [] });
            if (mfa && role === 'ADMIN' && method === 'POST' && endpoint === '/api/v1/admin/categories') {
              expect(request.postDataJSON()).toEqual({ name: 'Synthetic Parts', slug: 'synthetic-parts', description: null, sortOrder: 0, isActive: true });
              listedCategory = { ...listedCategory, ...request.postDataJSON(), updatedAt: nextVersion };
              return respond(listedCategory, 201);
            }
            if (mfa && role === 'ADMIN' && method === 'PUT' && endpoint === path) {
              expect(request.postDataJSON()).toMatchObject({ name: 'Synthetic updated product', price: '205.00', updatedAt: version });
              item = { ...item, name: 'Synthetic updated product', price: 205, updatedAt: nextVersion };
              return respond({ id: item.id });
            }
            if (mfa && role === 'ADMIN' && method === 'PATCH' && endpoint === `${path}/status`) {
              expect(request.postDataJSON()).toEqual({ active: true, updatedAt: nextVersion });
              item = { ...item, status: 'ACTIVE', updatedAt: '2026-01-01T00:00:02.000Z' };
              return respond({ status: item.status });
            }
            if (mfa && role === 'STAFF' && method === 'POST' && endpoint === `${path}/stock-adjustments`) {
              expect(request.postDataJSON()).toEqual({ delta: -1, reason: 'Cycle count', expectedQuantity: 3, updatedAt: version });
              adjustment = { id: 'synthetic-adjustment', delta: -1, reason: 'Cycle count', previous: 3, quantity: 2,
                createdAt: nextVersion, actor: 'synthetic-catalogue-user', correlationId: 'synthetic-correlation' };
              item = { ...item, stockQuantity: 2, updatedAt: nextVersion };
              return respond(adjustment);
            }
          }
        }
      }
      unexpected.push(`${method} ${url.origin}${endpoint}`);
      await route.abort('blockedbyclient');
    });
    await use(access);
    expect(unexpected).toEqual([]);
    expect(errors).toEqual([]);
  }, { auto: true }],
});

test('admin filters, pages, edits, activates and creates a category on desktop', async ({ page, access }) => {
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Admin console' })).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search products' }).fill('E2E Detail');
  await page.getByLabel('Stock status').selectOption('low');
  const filtered = page.waitForRequest(request => new URL(request.url()).searchParams.get('stock') === 'low');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  expect(new URL((await filtered).url()).searchParams.get('search')).toBe('E2E Detail');
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByText('Page 2 of 2')).toBeVisible();
  await page.getByRole('button', { name: `Edit ${product.name}` }).click();
  await page.getByLabel('Product name').fill('Synthetic updated product');
  await page.getByLabel('Selling price (INR)').fill('205.00');
  await page.getByRole('button', { name: 'Save product' }).click();
  await expect(page.getByRole('heading', { name: 'Edit Synthetic updated product' })).toBeVisible();
  await page.getByRole('button', { name: 'Activate product', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Deactivate product', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Categories', exact: true }).click();
  await page.getByRole('button', { name: 'New category' }).click();
  await page.getByLabel('Category name').fill('Synthetic Parts');
  await page.getByLabel('Category slug').fill('synthetic-parts');
  await page.getByRole('button', { name: 'Save category' }).click();
  await expect(page.getByRole('heading', { name: 'Edit Synthetic Parts' })).toBeVisible();
  await page.getByRole('button', { name: 'Products and stock' }).click();
  await expect(page.getByRole('searchbox', { name: 'Search products' })).toHaveValue('E2E Detail');
  await expect(page.getByLabel('Stock status')).toHaveValue('low');
  await expect(page.getByText('Page 2 of 2')).toBeVisible();
  expect(access.filter(operation => /^(PUT|PATCH|POST)/.test(operation))).toEqual([
    `PUT ${path}`, `PATCH ${path}/status`, 'POST /api/v1/admin/categories',
  ]);
});

test.describe('staff', () => {
  test.use({ role: 'STAFF', viewport: { width: 390, height: 844 } });
  test('adjusts stock with a required reason at narrow width', async ({ page, access }) => {
    await page.goto('/admin');
    const stock = page.getByRole('button', { name: `Stock for ${product.name}` });
    await stock.click();
    await expect(page.getByRole('region', { name: 'Selected record' })).toBeFocused();
    await expect(page.getByRole('button', { name: 'New product' })).toHaveCount(0);
    await page.getByLabel('Stock change').fill('-1');
    await page.getByRole('button', { name: 'Apply stock change' }).click();
    expect(access.filter(operation => operation.startsWith('POST'))).toHaveLength(0);
    await page.getByLabel('Adjustment reason').fill('Cycle count');
    await page.getByRole('button', { name: 'Apply stock change' }).click();
    await expect(page.getByText('3 → 2 (-1)')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await page.getByRole('button', { name: 'Close record' }).click();
    await expect(stock).toBeFocused();
  });
});

test.describe('expired MFA', () => {
  test.use({ mfa: false });
  test('prompts for passkey before exposing catalogue data', async ({ page, access }) => {
    await page.goto('/admin');
    await expect(page.getByRole('alert').filter({ hasText: 'Verify your passkey' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open operator security' })).toHaveAttribute('href', '/account/operator-security');
    await expect(page.getByRole('button', { name: 'New product' })).toHaveCount(0);
    expect(access).toEqual(['GET /api/v1/admin/products']);
  });
});

test.describe('customer', () => {
  test.use({ role: 'CUSTOMER' });
  test('is denied without catalogue requests', async ({ page, access }) => {
    await page.goto('/admin');
    await expect(page.getByText('Operator access is required.')).toBeVisible();
    expect(access).toEqual([]);
  });
});

test.describe('signed out', () => {
  test.use({ role: null });
  test('redirects to sign-in with an admin return path', async ({ page, access }) => {
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/login\?next=%2Fadmin$/);
    expect(access).toEqual([]);
  });
});
