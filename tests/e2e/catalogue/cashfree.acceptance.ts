import { expect, test as base } from '@playwright/test';
import type { AdminOrder } from '../../../apps/web/lib/api/admin-orders';
import type { OrderDetails } from '../../../apps/web/types/order';
import { acceptanceOrder } from '../fixtures/acceptance-account';
import { createDetailCart, syntheticCheckoutAddress } from '../fixtures/detail-cart-mock';

const web = 'http://127.0.0.1:3100';
const api = 'http://127.0.0.1:4100';
const sdk = 'https://sdk.cashfree.com/js/v3/cashfree.js';
const orderPath = `/api/v1/orders/${acceptanceOrder.id}`;
const adminPath = `/api/v1/admin/orders/${acceptanceOrder.id}`;
const token = 'synthetic-cashfree-browser';
const session = 'synthetic-hosted-session';
const revision = acceptanceOrder.updatedAt;

type Observation = { writes: string[]; sdkLoads: number; captured: boolean };
const test = base.extend<{ operator: boolean; observation: Observation }>({
  operator: [false, { option: true }],
  serviceWorkers: 'block',
  observation: [async ({ context, page, operator }, use, info) => {
    expect(info.config.metadata.production).toBe(true);
    expect(process.env.HOTLAP_CATALOGUE_RUNNER_DIR).toBeTruthy();
    const faults: string[] = [];
    const observation: Observation = { writes: [], sdkLoads: 0, captured: operator };
    const cart = createDetailCart({ authenticated: true, initialQuantity: 2, cartRegression: {} });
    const order: AdminOrder = {
      ...acceptanceOrder, paymentMethod: 'ONLINE', status: operator ? 'CONFIRMED' : 'PENDING',
      paymentStatus: operator ? 'PAID' : 'PENDING', confirmedAt: null, deliveredAt: null, shippedAt: null,
      payment: { provider: 'cashfree', status: operator ? 'CAPTURED' : 'RESERVED', refundableMinor: operator ? 79900 : 0,
        expiresAt: '2027-01-01T09:30:00.000Z', canReconcile: operator, refunds: [] },
      actions: [], codCollectionReference: null, cancellationNote: null, supportRequests: [],
    };
    let submitted = false;
    page.on('pageerror', error => faults.push(error.name));
    await context.routeWebSocket('**/*', socket => { faults.push('Unexpected WebSocket'); socket.close(); });
    await context.route('**/*', async route => {
      const req = route.request();
      const method = req.method();
      const url = new URL(req.url());
      const headers = req.headers();
      const cors = { 'access-control-allow-origin': web, 'access-control-allow-credentials': 'true',
        'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': 'authorization,content-type,idempotency-key' };
      const reply = (json: object, status = 200) => route.fulfill({ status, json, headers: cors });
      const path = url.pathname;
      if (url.origin === web && !headers.authorization && !path.startsWith('/api/') && ['GET', 'HEAD'].includes(method)) {
        return route.continue();
      }
      if (url.href === sdk && method === 'GET' && req.resourceType() === 'script' && !headers.authorization && !headers.cookie) {
        observation.sdkLoads++;
        return route.fulfill({ contentType: 'application/javascript', body:
          'window.Cashfree = config => ({ checkout: async order => { window.syntheticCheckout = {config, order}; return {}; } });' });
      }
      if (url.origin === api && !url.username && !url.password && !headers.cookie) {
        const publicPaths = ['/api/v1/auth/refresh', '/api/v1/cart', '/api/v1/payment-options'];
        const owned = ['/api/v1/account/addresses', '/api/v1/wishlist', '/api/v1/orders', orderPath, `${orderPath}/payment`];
        const operatorPaths = ['/api/v1/admin/orders', adminPath, `${adminPath}/refunds`];
        if ([...publicPaths, ...owned, ...operatorPaths].includes(path) && method === 'OPTIONS' && headers.origin === web) {
          return route.fulfill({ status: 204, headers: cors });
        }
        if (path === '/api/v1/auth/refresh' && method === 'POST' && !headers.authorization) {
          return reply({ accessToken: token, user: { id: 'synthetic-cashfree-account', firstName: 'Detail', lastName: 'Fixture',
            email: 'fixture@example.invalid', phone: null, role: operator ? 'ADMIN' : 'CUSTOMER',
            emailVerifiedAt: revision, createdAt: revision } });
        }
        if (path === '/api/v1/cart' && method === 'GET' && (!headers.authorization || headers.authorization === `Bearer ${token}`)) {
          return reply(submitted ? { items: [], totalQuantity: 0, subtotal: 0, discountAmount: 0, totalBeforeShipping: 0, coupon: null }
            : cart.snapshot());
        }
        if (path === '/api/v1/payment-options' && method === 'GET' && !headers.authorization) return reply({ online: true });
        if (headers.authorization === `Bearer ${token}`) {
          if (path === '/api/v1/wishlist' && method === 'GET') return reply({ items: [], totalItems: 0 });
          if (!operator && path === '/api/v1/account/addresses' && method === 'GET') return reply({ addresses: [], totalAddresses: 0 });
          if (!operator && path === '/api/v1/orders' && method === 'POST' && !submitted) {
            expect(req.postDataJSON().paymentMethod).toBe('ONLINE');
            expect(headers['idempotency-key']).toMatch(/^[\da-f-]{36}$/);
            submitted = true;
            observation.writes.push('reserve');
            return reply({ order }, 201);
          }
          if (!operator && path === orderPath && method === 'GET') {
            const detail: OrderDetails = observation.captured ? {
              ...order, status: 'CONFIRMED', paymentStatus: 'PAID', payment: { ...order.payment!, status: 'CAPTURED' },
            } : order;
            return reply({ order: detail });
          }
          if (!operator && path === `${orderPath}/payment` && method === 'POST') {
            const input = req.postDataJSON();
            if (input.action === 'resume' && submitted) {
              expect(input).toEqual({ action: 'resume' });
              observation.writes.push('resume');
              return reply({ checkout: { provider: 'cashfree', mode: 'sandbox', paymentSessionId: session } });
            }
            if (input.action === 'verify') {
              expect(input).toEqual({ action: 'verify' });
              observation.writes.push('verify');
              return reply({ checkout: null });
            }
          }
          if (operator && path === '/api/v1/admin/orders' && method === 'GET') return reply({
            orders: [{ ...order, total: String(order.total), supportRequests: [] }],
            pagination: { page: 1, pageSize: 20, totalItems: 1, totalPages: 1 },
          });
          if (operator && path === adminPath && method === 'GET') return reply({ order });
          if (operator && path === `${adminPath}/refunds` && method === 'POST' && !submitted) {
            expect(req.postDataJSON()).toEqual({ amountMinor: 1234, reason: 'Synthetic partial refund' });
            expect(headers['idempotency-key']).toMatch(/^[\da-f-]{36}$/);
            submitted = true;
            observation.writes.push('refund');
            const refund = { id: 'synthetic-refund', amountMinor: 1234, status: 'REQUESTED' as const,
              method: 'GATEWAY' as const, createdAt: revision };
            order.payment!.refunds.push(refund);
            order.payment!.refundableMinor = 79900 - refund.amountMinor;
            return reply({ refund }, 202);
          }
        }
      }
      faults.push(`${method} ${url.origin}${path}`);
      return route.abort('blockedbyclient');
    });
    await use(observation);
    expect(faults).toEqual([]);
  }, { auto: true }],
});

test('Cashfree checkout recovers the hosted session and verifies the return through the API', async ({ page, observation }) => {
  await page.goto('/checkout');
  const address = syntheticCheckoutAddress;
  await page.getByLabel('First name').fill('Detail');
  await page.getByLabel('Last name').fill('Fixture');
  await page.getByLabel('Mobile number').fill(address.phone);
  await page.getByLabel('Street address').fill(address.addressLine1);
  await page.getByLabel('City').fill(address.city);
  await page.getByLabel('State / Union Territory').selectOption(address.state);
  await page.getByLabel('PIN code').fill(address.postalCode);
  await expect(page.getByRole('radio', { name: 'Cash on Delivery' })).toBeChecked();
  await page.getByRole('radio', { name: 'Pay online with Cashfree' }).check();
  await page.getByRole('checkbox', { name: 'I confirm that my delivery and order details are correct.' }).check();
  await page.getByRole('button', { name: 'Continue to payment' }).click();
  await expect(page.getByRole('heading', { name: acceptanceOrder.orderNumber })).toBeVisible();
  await expect(page.getByText('Payment pending', { exact: true })).toBeVisible();
  await expect(page.getByText('Order placed successfully', { exact: true })).toHaveCount(0);
  expect(observation.sdkLoads).toBe(0);
  await page.reload();
  await page.getByRole('button', { name: 'Pay with Cashfree' }).click();
  await expect.poll(() => page.evaluate(() => Reflect.get(window, 'syntheticCheckout'))).toEqual({
    config: { mode: 'sandbox' }, order: { paymentSessionId: session, redirectTarget: '_self' },
  });
  await page.goto(`/account/orders/${acceptanceOrder.id}?payment=return&payment_status=SUCCESS`);
  await expect.poll(() => observation.writes).toEqual(['reserve', 'resume', 'verify']);
  await expect(page.getByText('Payment pending', { exact: true })).toBeVisible();
  observation.captured = true;
  await page.getByRole('button', { name: 'Check payment status' }).click();
  await expect(page.getByText('Paid', { exact: true })).toBeVisible();
  expect(observation.writes).toEqual(['reserve', 'resume', 'verify', 'verify']);
  expect(observation.sdkLoads).toBe(1);
});

test.describe('operator', () => {
  test.use({ operator: true, viewport: { width: 390, height: 844 } });
  test('Cashfree refund form sends integer paise and renders the pending ledger', async ({ page, observation }) => {
    await page.goto('/admin?section=orders');
    await page.getByRole('button', { name: `Open order ${acceptanceOrder.orderNumber}` }).click();
    await page.getByLabel('Refund amount (INR)').fill('12.34');
    await page.getByLabel('Refund reason').fill('Synthetic partial refund');
    await page.getByRole('button', { name: 'Request Cashfree refund' }).click();
    await expect(page.getByRole('list', { name: 'Refund ledger' })).toContainText('Queued');
    expect(observation.writes).toEqual(['refund']);
    expect(observation.sdkLoads).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  });
});
