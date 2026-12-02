import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startCatalogueFixture } from './catalogue-api';
import { acceptanceOrderId } from './acceptance-account';
import { createDetailCart, identifyDetailMockRequest, syntheticCheckoutAddress } from './detail-cart-mock';

test('featured and event fixtures require the isolated acceptance surface and remain read-only', async () => {
  const ordinary = await startCatalogueFixture();
  try {
    const acceptance = await startCatalogueFixture(0, { acceptanceSurface: true });
    try {
      const categories = await (await fetch(acceptance.url + '/api/v1/categories')).json();
      assert.deepEqual(categories.categories.map((category: { slug: string }) => category.slug),
        ['e2e-fixture-alpha', 'e2e-fixture-beta', 'e2e-fixture-gamma']);
      const list = await (await fetch(acceptance.url + '/api/v1/products?category=e2e-fixture-gamma')).json();
      assert.equal(list.products.length, 1);
      assert.equal(list.products[0].slug, 'e2e-catalogue-grove');
      const feature = '/api/v1/products/featured?limit=1';
      const event = '/api/v1/events/e2e-acceptance-race';
      assert.equal((await fetch(ordinary.url + feature)).status, 404);
      assert.equal((await fetch(ordinary.url + event)).status, 404);
      const featured = await fetch(acceptance.url + feature);
      assert.equal(featured.status, 200);
      assert.equal((await featured.json()).totalItems, 1);
      assert.equal((await fetch(acceptance.url + event)).status, 200);
      assert.equal((await fetch(acceptance.url + feature, { method: 'POST' })).status, 405);
      assert.equal((await fetch(acceptance.url + event, { method: 'DELETE' })).status, 405);
    } finally { await acceptance.close(); }
  } finally { await ordinary.close(); }
});

test('synthetic account data requires explicit opt-in, an exact GET and fixture credentials', () => {
  const signedIn = createDetailCart({ authenticated: true }).auth().body;
  assert.ok('accessToken' in signedIn);
  const auth = { authorization: `Bearer ${signedIn.accessToken}` };
  const opts = { authenticated: true, acceptanceAccount: true };
  const url = `http://127.0.0.1:4100/api/v1/orders/${acceptanceOrderId}`;
  assert.equal(identifyDetailMockRequest(url, 'GET', auth, opts), 'order-detail');
  assert.equal(identifyDetailMockRequest(url, 'GET', auth, { authenticated: true }), undefined);
  assert.equal(identifyDetailMockRequest(url, 'GET', {}, opts), undefined);
  assert.equal(identifyDetailMockRequest(url.replace(':4100', ':4000'), 'GET', auth, opts), undefined);
  assert.equal(identifyDetailMockRequest(url + '/other', 'GET', auth, opts), undefined);
  assert.equal(identifyDetailMockRequest(url, 'POST', auth, opts), undefined);
  assert.equal(identifyDetailMockRequest('http://127.0.0.1:4100/api/v1/orders', 'POST', auth, opts), undefined);
});

test('only an allowed, main-frame Flight prefetch with HTTP 200 can explain an abort', async () => {
  const { isAllowedRespondedPrefetchAbort } = await import('./production-prefetch');
  const known = {
    scoped: true, url: 'http://127.0.0.1:3100/products?_rsc=sample', method: 'GET', resourceType: 'fetch',
    mainFrame: true, navigation: false, allowed: true, rsc: '1', prefetch: '1', status: 200,
    contentType: 'text/x-component', failure: 'net::ERR_ABORTED',
  };
  assert.equal(isAllowedRespondedPrefetchAbort(known), true);
  for (const change of [
    { scoped: false }, { allowed: false }, { navigation: true }, { mainFrame: false }, { method: 'POST' },
    { status: undefined }, { status: 500 }, { failure: 'net::ERR_CONNECTION_RESET' },
    { failure: 'net::ERR_CONNECTION_REFUSED' }, { failure: 'net::ERR_FAILED' }, { failure: undefined },
    { resourceType: 'document' }, { prefetch: '0' }, { contentType: undefined },
    { url: 'http://user:pass@127.0.0.1:3100/products?_rsc=sample' },
    { url: 'http://127.0.0.1:3100/products?_rsc=one&_rsc=two' },
    { contentType: 'text/html' }, { rsc: undefined }, { prefetch: undefined },
    { url: 'http://127.0.0.1:4000/products?_rsc=sample' },
    { url: 'http://127.0.0.1:3100/products' },
    { url: 'http://127.0.0.1:3100/products?_rsc=' }, { url: 'invalid' },
    { url: 'http://127.0.0.1:3100/api/v1/products?_rsc=sample' },
  ]) assert.equal(isAllowedRespondedPrefetchAbort({ ...known, ...change }), false);
});


test('interactive mock authorization enforces endpoints, methods, origin and synthetic credentials', () => {
  const root = 'http://127.0.0.1:4100/api/v1';
  const headers = { origin: 'http://127.0.0.1:3100', 'content-type': 'application/json' };
  const login = { acceptanceInteraction: 'sign-in' as const, cartRegression: {} };
  assert.equal(identifyDetailMockRequest(root + '/auth/login', 'POST', headers, login), 'login');
  for (const [url, method, extra, options] of [
    [root + '/auth/login', 'GET', {}, login],
    [root + '/auth/login', 'POST', {}, {}],
    [root + '/auth/login', 'POST', { cookie: 'synthetic' }, login],
    [root + '/auth/login', 'POST', { origin: 'http://127.0.0.1:3000' }, login],
    [root + '/auth/login', 'POST', { authorization: 'Bearer unapproved' }, login],
    [root + '/auth/login?extra=1', 'POST', {}, login],
    [root + '/cart/merge', 'POST', {}, login],
    [root.replace(':4100', ':4000') + '/auth/login', 'POST', {}, login],
    [root + '/orders', 'POST', {}, login],
    [root + '/cart/coupon', 'POST', {}, login],
  ] as const) assert.equal(identifyDetailMockRequest(url, method, { ...headers, ...extra }, options), undefined);

  const signedIn = createDetailCart({ authenticated: true }).auth().body;
  assert.ok('accessToken' in signedIn);
  const token = { ...headers, authorization: `Bearer ${signedIn.accessToken}` };
  const coupon = { authenticated: true, acceptanceInteraction: 'coupon' as const };
  assert.equal(identifyDetailMockRequest(root + '/cart/coupon', 'POST', token, coupon), 'coupon-add');
  assert.equal(identifyDetailMockRequest(root + '/cart/coupon', 'DELETE', token, coupon), 'coupon-remove');
  assert.equal(identifyDetailMockRequest(root + '/cart/coupon', 'PATCH', token, coupon), undefined);
  assert.equal(identifyDetailMockRequest(root + '/cart/coupon', 'POST', headers, coupon), undefined);
  assert.equal(identifyDetailMockRequest(root + '/cart/coupon', 'POST', token, { authenticated: true }), undefined);
  assert.equal(identifyDetailMockRequest(root + '/orders', 'POST', token, coupon), undefined);
});

test('synthetic sign-in validates the exact payload and merges a synthetic guest cart once', () => {
  const cart = createDetailCart({
    acceptanceInteraction: 'sign-in', cartRegression: {
      items: [{ productId: '00000000-0000-4000-8000-000000000701', quantity: 2 }],
    },
  });
  const email = 'detail-fixture@example.invalid';
  assert.equal(cart.login({ email: 'foreign@example.invalid', password: 'SyntheticHotlap123!' }).status, 400);
  assert.equal(cart.login({ email, password: 'SyntheticIncorrect123!' }).status, 401);
  assert.equal(cart.auth().status, 401);
  assert.equal(cart.login({ email, password: 'SyntheticHotlap123!' }).status, 200);
  assert.equal(cart.auth().status, 200);
  assert.equal(cart.snapshot().totalQuantity, 0);
  assert.equal(cart.merge({ guestCartToken: 'foreign-cart' }).status, 400);
  assert.equal(cart.merge({ guestCartToken: 'hotlap-isolated-synthetic-guest-cart' }).status, 200);
  assert.equal(cart.merge({ guestCartToken: 'hotlap-isolated-synthetic-guest-cart' }).status, 400);
  assert.equal(cart.snapshot().totalQuantity, 2);
  assert.equal(createDetailCart({ acceptanceInteraction: 'sign-in' }).auth().status, 401);
});

test('coupon rejection leaves confirmed totals intact across expiry, eligibility and malformed payloads', () => {
  const options = { authenticated: true, acceptanceInteraction: 'coupon' as const };
  const empty = createDetailCart(options);
  assert.equal(empty.coupon('coupon-add', { code: 'HOTLAP100' }).status, 400);
  const ineligible = createDetailCart({ ...options, initialQuantity: 1 });
  const before = ineligible.snapshot();
  assert.equal(ineligible.coupon('coupon-add', { code: 'HOTLAP100' }).status, 400);
  assert.deepEqual(ineligible.snapshot(), before);
  const cart = createDetailCart({ ...options, cartRegression: {
    items: [{ productId: '00000000-0000-4000-8000-000000000701', quantity: 2 }],
  } });
  assert.equal(cart.snapshot().subtotal, 600);
  assert.equal(cart.coupon('coupon-add', { code: 'HOTLAP100' }).status, 200);
  const accepted = cart.snapshot();
  assert.equal(accepted.discountAmount, 100);
  assert.equal(accepted.totalBeforeShipping, 500);
  for (const body of [{ code: 'INVALID' }, { code: 'EXPIRED' }, { code: 'HOTLAP100', extra: true }]) {
    assert.equal(cart.coupon('coupon-add', body).status, 400);
    assert.deepEqual(cart.snapshot(), accepted);
  }
  assert.equal(cart.coupon('coupon-remove', {}).status, 400);
  assert.deepEqual(cart.snapshot(), accepted);
  assert.equal(cart.coupon('coupon-remove', undefined).status, 200);
  assert.equal(cart.snapshot().totalBeforeShipping, 600);
  assert.equal(cart.snapshot().coupon, null);
  assert.equal(empty.snapshot().coupon, null);
});

test('order response mock requires explicit authorization and exact synthetic retries', () => {
  const options = { authenticated: true, acceptanceCheckout: 'uncertain' as const, cartRegression: {
    items: [{ productId: '00000000-0000-4000-8000-000000000701', quantity: 2 }],
  } };
  const fixture = createDetailCart(options);
  const session = fixture.auth().body;
  assert.ok('accessToken' in session);
  const headers = { authorization: `Bearer ${session.accessToken}`, origin: 'http://127.0.0.1:3100',
    'content-type': 'application/json' };
  const url = 'http://127.0.0.1:4100/api/v1/orders';
  assert.equal(identifyDetailMockRequest(url, 'POST', headers, options), 'checkout');
  assert.equal(identifyDetailMockRequest(url, 'POST', headers, { authenticated: true, cartRegression: options.cartRegression }), undefined);
  assert.equal(identifyDetailMockRequest(url + '?extra=1', 'POST', headers, options), undefined);
  assert.equal(identifyDetailMockRequest(url, 'POST', { ...headers, origin: 'http://127.0.0.1:3000' }, options), undefined);
  assert.equal(identifyDetailMockRequest(url.replace(':4100', ':4000'), 'POST', headers, options), undefined);
  assert.equal(identifyDetailMockRequest(url, 'POST', { ...headers, authorization: 'Bearer unapproved' }, options), undefined);

  const key = '4f7f7aba-48c9-4bae-b003-bdef4abcb4c0';
  const input = { addressId: null, deliveryAddress: syntheticCheckoutAddress,
    shippingMethod: 'STANDARD', paymentMethod: 'CASH_ON_DELIVERY', notes: null };
  assert.equal(fixture.checkout(input, undefined), undefined);
  assert.equal(fixture.checkout({ ...input, paymentMethod: 'CARD' }, key), undefined);
  assert.equal(fixture.snapshot().totalQuantity, 2);
  assert.equal(fixture.checkout(input, key)?.status, 0);
  assert.equal(fixture.snapshot().totalQuantity, 0);
  assert.equal(fixture.checkout(input, '09bdbfe1-f781-4a1c-9330-c8aca964ad85'), undefined);
  assert.equal(fixture.checkout(input, key)?.status, 201);
  assert.equal(fixture.checkout(input, key), undefined);
});
