import { expect, test as base } from '@playwright/test';
import type { AdminOrder, AdminSupportRequest } from '../../../apps/web/lib/api/admin-orders';
import type { OrderDetails, OrderSupportRequest } from '../../../apps/web/types/order';
import { acceptanceOrder } from '../fixtures/acceptance-account';

const web = 'http://127.0.0.1:3100';
const api = 'http://127.0.0.1:4100';
const token = 'synthetic-order-operations-fixture';
const id = acceptanceOrder.id;
const line = acceptanceOrder.items[0]!;
const revision = acceptanceOrder.updatedAt;
const revised = '2026-01-07T09:00:01.000Z';
const requestId = '00000000-0000-4000-8000-000000000944';
const tracking = { carrier: 'Synthetic Carrier', trackingReference: 'SYNTH-001' };
const customerPath = `/api/v1/orders/${id}`;
const operatorPath = `/api/v1/admin/orders/${id}`;
const listPath = '/api/v1/admin/orders';

const jobId = '00000000-0000-4000-8000-000000000945';
const jobsPath = '/api/v1/admin/jobs/failed';
const retryPath = `/api/v1/admin/jobs/${jobId}/retry`;

type Scenario = 'dispatch' | 'inspect' | 'return' | 'cancel' | 'jobs';
function returnRequest(): AdminSupportRequest {
  return { id: requestId, kind: 'RETURN', status: 'APPROVED', reason: 'Synthetic reason', createdAt: revision, updatedAt: revision,
    lines: [{ orderItemId: line.id, quantity: 1, acceptedQuantity: null, restockQuantity: null }],
    decisionNote: 'Synthetic approval', inspectionNote: null, resolutionNote: null, refundPending: false, actions: ['INSPECT'] };
}

const test = base.extend<{ scenario: Scenario; writes: string[] }>({
  scenario: ['dispatch', { option: true }],
  storageState: { cookies: [], origins: [] },
  serviceWorkers: 'block',
  writes: [async ({ context, page, scenario }, use, info) => {
    expect(info.config.metadata.production).toBe(true);
    expect(process.env.HOTLAP_CATALOGUE_RUNNER_DIR).toBeTruthy();
    const role = scenario === 'jobs' ? 'ADMIN' : scenario === 'dispatch' || scenario === 'inspect' ? 'STAFF' : 'CUSTOMER';
    const faults: string[] = [];
    const writes: string[] = [];
    const order: OrderDetails = { ...acceptanceOrder,
      ...(scenario === 'return' || scenario === 'inspect' ? { shipment: tracking, availableRequests: scenario === 'return' ? ['RETURN'] : [] }
        : { status: scenario === 'dispatch' ? 'PACKED' : 'CONFIRMED', shippedAt: null,
          deliveredAt: null, paymentStatus: 'PENDING', availableRequests: scenario === 'cancel' ? ['CANCELLATION'] : [] }),
    };
    let operatorRequest = scenario === 'inspect' ? returnRequest() : undefined;
    let submitted: OrderSupportRequest | undefined;
    page.on('pageerror', error => faults.push(error.name));
    await context.routeWebSocket('**/*', socket => { faults.push('Unexpected WebSocket'); socket.close(); });
    await context.route('**/*', async route => {
      const request = route.request();
      const method = request.method();
      const url = new URL(request.url());
      const path = url.pathname;
      const headers = request.headers();
      const credential = headers.authorization;
      const cors = { 'access-control-allow-origin': web, 'access-control-allow-credentials': 'true',
        'access-control-allow-headers': 'authorization,content-type,x-cart-token', 'access-control-allow-methods': 'GET,POST,OPTIONS' };
      const respond = (json: object, status = 200) => route.fulfill({ status, json, headers: cors });
      if (!url.username && !url.password && !headers.cookie) {
        if (url.origin === web && !credential && !path.startsWith('/api/') && ['GET', 'HEAD'].includes(method)) return route.continue();
        const allowed = [listPath, operatorPath, `${operatorPath}/actions`, customerPath, `${customerPath}/requests`,
          ...(scenario === 'jobs' ? [jobsPath, retryPath] : []), '/api/v1/auth/refresh', '/api/v1/cart', '/api/v1/wishlist'];
        if (url.origin === api && allowed.includes(path)) {
          if (method === 'OPTIONS' && headers.origin === web) return route.fulfill({ status: 204, headers: cors });
          if (method === 'POST' && path === '/api/v1/auth/refresh' && !credential) {
            return respond({ accessToken: token, user: { id: 'synthetic-user', email: 'operator@example.invalid',
              firstName: 'Synthetic', lastName: 'Operator', role, phone: null, emailVerifiedAt: revision, createdAt: revision } });
          }
          if (method === 'GET' && path === '/api/v1/cart' && (!credential || credential === `Bearer ${token}`)) {
            return respond({ items: [], totalQuantity: 0, subtotal: 0, discountAmount: 0, totalBeforeShipping: 0, coupon: null });
          }
          if (credential === `Bearer ${token}`) {
            if (method === 'GET' && path === '/api/v1/wishlist') return respond({ items: [], totalItems: 0 });
            if (scenario === 'jobs' && method === 'GET' && path === jobsPath) {
              return respond({ jobs: writes.length ? [] : [{ id: jobId, orderId: id, kind: 'ORDER_DISPATCHED',
                failedAt: revised, attempts: 6, failureCode: 'DELIVERY_FAILED', canRetry: true }],
              page: 1, hasMore: false, canRetry: true });
            }
            if (scenario === 'jobs' && method === 'POST' && path === retryPath && !writes.length) {
              expect(request.postData()).toBeNull();
              writes.push(path);
              return respond({ id: jobId });
            }
            if (role === 'STAFF' && method === 'GET' && path === listPath) {
              const page = Number(url.searchParams.get('page'));
              return respond({ orders: [{ ...order, total: String(order.total), supportRequests: operatorRequest ? [operatorRequest] : [] }],
                pagination: { page, pageSize: 20, totalItems: 22, totalPages: 2 } });
            }
            if (role === 'STAFF' && method === 'GET' && path === operatorPath) {
              const detail: AdminOrder = { ...order, actions: scenario === 'dispatch' && order.status === 'PACKED' ? ['DISPATCH'] : [],
                codCollectionReference: null, cancellationNote: null, supportRequests: operatorRequest ? [operatorRequest] : [] };
              return respond({ order: detail });
            }
            if (role === 'STAFF' && method === 'POST' && path === `${operatorPath}/actions` && !writes.length) {
              const input = request.postDataJSON();
              if (scenario === 'dispatch') {
                expect(input).toEqual({ action: 'DISPATCH', updatedAt: revision, ...tracking });
                Object.assign(order, { status: 'SHIPPED', shipment: tracking, updatedAt: revised });
              } else {
                expect(input).toEqual({ action: 'INSPECT', updatedAt: revision, requestId, note: 'Received in saleable condition',
                  items: [{ orderItemId: line.id, acceptedQuantity: 1, restockQuantity: 1 }] });
                operatorRequest = { ...returnRequest(), status: 'INSPECTED', inspectionNote: input.note,
                  lines: [{ orderItemId: line.id, quantity: 1, acceptedQuantity: 1, restockQuantity: 1 }], actions: [] };
                order.updatedAt = revised;
              }
              writes.push(path);
              return respond({ id });
            }
            if (role === 'CUSTOMER' && method === 'GET' && path === customerPath) {
              return respond({ order: submitted ? { ...order, availableRequests: [], supportRequests: [submitted], updatedAt: revised } : order });
            }
            if (role === 'CUSTOMER' && method === 'POST' && path === `${customerPath}/requests` && !writes.length) {
              const kind = scenario === 'return' ? 'RETURN' : 'CANCELLATION';
              expect(request.postDataJSON()).toEqual({ kind, updatedAt: revision, reason: 'Synthetic request',
                ...(kind === 'RETURN' ? { items: [{ orderItemId: line.id, quantity: 1 }] } : {}) });
              submitted = { id: requestId, kind, status: 'REQUESTED', reason: 'Synthetic request', createdAt: revised, updatedAt: revised,
                lines: kind === 'RETURN' ? [{ orderItemId: line.id, quantity: 1, acceptedQuantity: null, restockQuantity: null }] : [], refundPending: false };
              writes.push(path);
              return respond({ id: requestId }, 201);
            }
          }
        }
      }
      faults.push(`${method} ${url.origin}${path}`);
      await route.abort('blockedbyclient');
    });
    await use(writes);
    expect(faults).toEqual([]);
  }, { auto: true }],
});

test('staff searches and pages orders, then records a manual dispatch', async ({ page, writes }) => {
  await page.goto('/admin?section=orders');
  await expect(page.getByRole('heading', { name: 'Orders', exact: true })).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search orders' }).fill(acceptanceOrder.orderNumber);
  await page.getByLabel('Order status').selectOption('PACKED');
  const filtered = page.waitForRequest(request => new URL(request.url()).searchParams.get('status') === 'PACKED');
  await page.getByRole('button', { name: 'Apply order filters' }).click();
  expect(new URL((await filtered).url()).searchParams.get('search')).toBe(acceptanceOrder.orderNumber);
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByText('Page 2 of 2')).toBeVisible();
  await page.getByRole('button', { name: `Open order ${acceptanceOrder.orderNumber}` }).click();
  await expect(page.getByRole('region', { name: 'Selected order' })).toBeFocused();
  await page.getByRole('button', { name: 'Record dispatch' }).click();
  await page.getByLabel('Carrier', { exact: true }).fill(tracking.carrier);
  await page.getByLabel('Tracking reference', { exact: true }).fill(tracking.trackingReference);
  await page.getByRole('button', { name: 'Save action' }).click();
  await expect(page.getByText('Synthetic Carrier · Tracking SYNTH-001')).toBeVisible();
  expect(writes).toEqual([`${operatorPath}/actions`]);
});

test.describe('inspection', () => {
  test.use({ scenario: 'inspect', viewport: { width: 390, height: 844 } });
  test('staff records return receipt and inspection with no resolution control', async ({ page, writes }) => {
    await page.goto('/admin?section=orders');
    await page.getByRole('button', { name: `Open order ${acceptanceOrder.orderNumber}` }).click();
    await page.getByRole('button', { name: 'Record receipt and inspection' }).click();
    await page.getByLabel('Operator note').fill('Received in saleable condition');
    await page.getByLabel('Accepted quantity').fill('1');
    await page.getByLabel('Restock quantity').fill('1');
    await page.getByRole('button', { name: 'Save action' }).click();
    await expect(page.getByRole('heading', { name: 'Return · Inspected' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Resolve return' })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    expect(writes).toEqual([`${operatorPath}/actions`]);
  });
});

test.describe('track and return', () => {
  test.use({ scenario: 'return', viewport: { width: 390, height: 844 } });
  test('customer reads tracking and submits a partial return', async ({ page, writes }) => {
    await page.goto(`/account/orders/${id}`);
    await expect(page.getByRole('heading', { name: 'Shipment tracking' })).toBeVisible();
    await expect(page.getByText(tracking.trackingReference, { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Request return' }).click();
    await expect(page.getByLabel('Reason', { exact: true })).toBeFocused();
    await page.getByLabel(`Return quantity for ${line.productName}`).fill('1');
    await page.getByLabel('Reason', { exact: true }).fill('Synthetic request');
    await page.getByRole('button', { name: 'Submit request' }).click();
    await expect(page.getByRole('heading', { name: 'Return · Awaiting review' })).toBeVisible();
    await expect(page.getByText('Refund review pending')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    expect(writes).toEqual([`${customerPath}/requests`]);
  });
});

test.describe('cancel', () => {
  test.use({ scenario: 'cancel' });
  test('customer submits a cancellation request and sees review status', async ({ page, writes }) => {
    await page.goto(`/account/orders/${id}`);
    await page.getByRole('button', { name: 'Request cancellation' }).click();
    await page.getByLabel('Reason', { exact: true }).fill('Synthetic request');
    await page.getByRole('button', { name: 'Submit request' }).click();
    await expect(page.getByRole('heading', { name: 'Cancellation · Awaiting review' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Request cancellation' })).toHaveCount(0);
    expect(writes).toEqual([`${customerPath}/requests`]);
  });
});


test.describe('failed jobs', () => {
  test.use({ scenario: 'jobs', viewport: { width: 390, height: 844 } });
  test('administrator reviews and retries a failed notification', async ({ page, writes }) => {
    await page.goto('/admin?section=jobs');
    await expect(page.getByRole('heading', { name: 'Failed jobs' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Failed job list' })).toContainText('Email delivery failed');
    await page.getByRole('button', { name: `Retry Order dispatched email ${jobId}` }).click();
    await expect(page.getByText('Job queued for retry.')).toBeVisible();
    await expect(page.getByText('No failed jobs on this page.')).toBeVisible();
    expect(writes).toEqual([retryPath]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  });
});
