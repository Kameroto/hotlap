import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canUpdateCartQuantity, getCartUpdateLimit } from '../../../apps/web/lib/cart-quantity';
import { createDetailCart, detailGuestToken, identifyDetailMockRequest } from './detail-cart-mock';

const productId = '00000000-0000-4000-8000-000000000701';
const lowId = '00000000-0000-4000-8000-000000000702';
const path = `http://127.0.0.1:4100/api/v1/cart/items/${productId}`;
const headers = { 'content-type': 'application/json', origin: 'http://127.0.0.1:3100' };
const opts = { cartRegression: { items: [{ productId, quantity: 2 }, { productId: lowId, quantity: 1 }] } };

test('absolute updates accept integers from one to 99 and are further limited by stock', () => {
  for (const value of [-1, 0, 1.5, 100, NaN, Infinity]) assert.equal(canUpdateCartQuantity(value), false);
  for (const value of [1, 2, 99]) assert.equal(canUpdateCartQuantity(value), true);
  assert.equal(getCartUpdateLimit(120), 99);
  assert.equal(getCartUpdateLimit(3), 3);
  assert.equal(getCartUpdateLimit(0), 0);
});

test('update and remove need opt-in, exact synthetic path and validated credentials', () => {
  assert.equal(identifyDetailMockRequest(path, 'PATCH', headers, {}), undefined);
  assert.equal(identifyDetailMockRequest(path, 'DELETE', headers, {}), undefined);
  assert.equal(identifyDetailMockRequest(path, 'PATCH', headers, opts), 'update');
  assert.equal(identifyDetailMockRequest(path, 'DELETE', headers, opts), 'remove');
  for (const variant of [
    path.replace(':4100', ':4000'), path.replace(productId, lowId + 'x'), path + '?x=1',
    path + '/', path.replace('/items/', '/other/'), path.replace('//', '//user:pw@'),
  ]) for (const method of ['PATCH', 'DELETE']) {
    assert.equal(identifyDetailMockRequest(variant, method, headers, opts), undefined);
  }
  for (const extra of [
    ['authorization', 'Bearer unrelated'], ['cookie', 'token=other'],
    ['proxy-authorization', 'unrelated'], ['x-cart-token', 'other'], ['origin', 'http://localhost:3000'],
  ]) assert.equal(identifyDetailMockRequest(path, 'PATCH', { ...headers, [extra[0]]: extra[1] }, opts), undefined);
  assert.equal(identifyDetailMockRequest(path, 'PATCH', { ...headers, 'x-cart-token': detailGuestToken }, opts), 'update');
  assert.equal(identifyDetailMockRequest(path, 'PATCH', { ...headers, 'x-cart-token': detailGuestToken }, {}), undefined);
  assert.equal(identifyDetailMockRequest(path, 'POST', headers, opts), undefined);
  for (const forbidden of ['orders', 'cart/coupon', 'cart/merge', 'account/addresses']) {
    assert.equal(identifyDetailMockRequest(`http://127.0.0.1:4100/api/v1/${forbidden}`, 'POST', headers, opts), undefined);
  }
});

test('absolute updates and removals preserve production total and item semantics', () => {
  const cart = createDetailCart(opts);
  assert.equal(cart.snapshot().subtotal, 800);
  assert.equal(cart.change('update', productId, { quantity: 3 }).status, 200);
  assert.deepEqual(cart.snapshot().items.map(item => item.lineTotal), [900, 200]);
  assert.equal(cart.snapshot().totalQuantity, 4);
  assert.equal(cart.change('remove', lowId, undefined).status, 200);
  assert.equal(cart.snapshot().subtotal, 900);
  assert.equal(cart.snapshot().totalBeforeShipping, 900);
  assert.equal(createDetailCart(opts).snapshot().subtotal, 800);
});

test('invalid or rejected writes leave the confirmed cart unchanged', () => {
  const cart = createDetailCart(opts);
  const start = cart.snapshot();
  for (const quantity of [null, -1, 0, 1.5, '2', 100]) {
    assert.equal(cart.change('update', productId, { quantity }).status, 400);
  }
  assert.equal(cart.change('update', productId, { quantity: 2, unexpected: 'field' }).status, 400);
  assert.equal(cart.change('update', lowId, { quantity: 4 }).status, 409);
  assert.equal(cart.change('remove', lowId, {}).status, 400);
  assert.equal(cart.change('remove', 'unknown', undefined).status, 404);
  assert.deepEqual(cart.snapshot(), start);
  const rejectedCart = createDetailCart({ cartRegression: { ...opts.cartRegression, rejectedOperation: 'remove' } });
  assert.equal(rejectedCart.change('remove', lowId, undefined).status, 409);
  assert.deepEqual(rejectedCart.snapshot(), start);
});

test('stale positive stock permits explicit quantity adjustment and zero stock only permits removal', () => {
  const cart = createDetailCart({ cartRegression: { items: [
    { productId, quantity: 3, stock: 2 }, { productId: lowId, quantity: 1, stock: 0 },
  ] } });
  assert.deepEqual(cart.snapshot().items.map(item => item.isPurchasable), [true, false]);
  assert.equal(cart.change('update', productId, { quantity: 2 }).status, 200);
  assert.equal(cart.change('update', lowId, { quantity: 1 }).status, 409);
  assert.equal(cart.change('remove', lowId, undefined).status, 200);
  assert.equal(cart.snapshot().subtotal, 600);
});

test('old response snapshots do not mutate newer confirmed cart state', () => {
  const cart = createDetailCart(opts);
  const older = cart.change('update', productId, { quantity: 3 });
  cart.change('update', lowId, { quantity: 2 });
  assert.ok('totalQuantity' in older.body);
  assert.equal(older.body.totalQuantity, 4);
  assert.equal(cart.snapshot().totalQuantity, 5);
});

test('read failure and session expiration are isolated to explicitly configured tests', () => {
  const failure = createDetailCart({ cartRegression: { failFirstRead: true } });
  assert.equal(failure.cartRead().status, 503);
  assert.equal(failure.cartRead().status, 200);
  const expired = createDetailCart({ authenticated: true, cartRegression: { ...opts.cartRegression, expireOnUpdate: true } });
  assert.equal(expired.auth().status, 200);
  assert.equal(expired.change('update', productId, { quantity: 3 }).status, 401);
  assert.equal(expired.auth().status, 401);
  assert.equal(expired.snapshot().subtotal, 800);
  assert.equal(createDetailCart({ authenticated: true }).auth().status, 200);
});

test('login merges the synthetic guest token before clearing browser storage', async t => {
  const client = await import('../../../apps/web/lib/api/client');
  const saved = new Map([[client.GUEST_CART_TOKEN_STORAGE_KEY, detailGuestToken]]);
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    localStorage: {
      getItem: (key: string) => saved.get(key) ?? null,
      removeItem: (key: string) => saved.delete(key),
    },
  } });
  t.after(() => {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  const operations: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, request: RequestInit) => {
    const { pathname } = new URL(url);
    assert.equal(request.method, 'POST');
    operations.push(pathname);
    if (pathname === '/api/v1/auth/login') {
      return Response.json(createDetailCart({ authenticated: true }).auth().body);
    }
    assert.equal(pathname, '/api/v1/cart/merge');
    assert.match(new Headers(request.headers).get('authorization') ?? '', /^Bearer hotlap-isolated-synthetic-detail-session$/);
    assert.deepEqual(JSON.parse(String(request.body)), { guestCartToken: detailGuestToken });
    assert.equal(saved.get(client.GUEST_CART_TOKEN_STORAGE_KEY), detailGuestToken);
    return Response.json(createDetailCart(opts).snapshot());
  });
  await client.loginUser({ email: 'detail-fixture@example.invalid', password: 'synthetic-login-only' });
  assert.deepEqual(operations, ['/api/v1/auth/login', '/api/v1/cart/merge']);
  assert.equal(saved.has(client.GUEST_CART_TOKEN_STORAGE_KEY), false);
});
