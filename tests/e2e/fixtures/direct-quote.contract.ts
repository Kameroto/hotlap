import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildDirectQuote, getDirectSubtotalMinor } from '../../../services/api/src/orders/direct-quote';
import { hashOrderRequest, resolveOrderReplay } from '../../../services/api/src/orders/order-request';
import { createOrderBodySchema, directQuoteBodySchema } from '../../../services/api/src/orders/order-schemas';
import { createDetailCart, detailApiOrigin, detailStorefrontOrigin, identifyDetailMockRequest } from './detail-cart-mock';

const productId = '00000000-0000-4000-8000-000000000701';
const addressId = '00000000-0000-4000-8000-000000000799';

test('only the opted-in synthetic account can access the fixture quote endpoint', () => {
  const options = { authenticated: true, cartRegression: {}, directCheckout: {} };
  const auth = createDetailCart(options).auth().body;
  assert.ok('accessToken' in auth);
  const headers = {
    origin: detailStorefrontOrigin,
    authorization: `Bearer ${auth.accessToken}`,
    'content-type': 'application/json',
  };
  const endpoint = `${detailApiOrigin}/api/v1/orders/direct-quote`;
  assert.equal(identifyDetailMockRequest(endpoint, 'POST', headers, options), 'direct-quote');
  assert.equal(identifyDetailMockRequest(endpoint, 'GET', headers, options), undefined);
  assert.equal(identifyDetailMockRequest(endpoint, 'POST', { ...headers, authorization: '' }, options), undefined);
  assert.equal(identifyDetailMockRequest(endpoint, 'POST', headers, { ...options, directCheckout: undefined }), undefined);
  assert.equal(identifyDetailMockRequest(`${endpoint}?unexpected=1`, 'POST', headers, options), undefined);
});

test('prices direct quantities in paise across the shipping and coupon thresholds', () => {
  const pendingCoupon = { code: 'HOTLAP100', isValid: false, discountAmount: 0, message: 'Minimum not met' };
  const validCoupon = { ...pendingCoupon, isValid: true, discountAmount: 100, message: 'Applied' };
  const one = buildDirectQuote(productId, getDirectSubtotalMinor(250_000, 1), 1, pendingCoupon);
  const two = buildDirectQuote(productId, getDirectSubtotalMinor(250_000, 2), 2, validCoupon);
  assert.deepEqual(one.shipping, { STANDARD: { cost: 199, total: 2699 }, EXPRESS: { cost: 499, total: 2999 } });
  assert.deepEqual(two.shipping, { STANDARD: { cost: 0, total: 4900 }, EXPRESS: { cost: 499, total: 5399 } });
  assert.notEqual(one.quoteToken, two.quoteToken);
  assert.notEqual(two.quoteToken, buildDirectQuote(productId, 499_999, 2, validCoupon).quoteToken);
  assert.notEqual(two.quoteToken, buildDirectQuote(productId, 500_000, 2, pendingCoupon).quoteToken);
  assert.notEqual(two.quoteToken, buildDirectQuote(productId, 500_000, 2, null).quoteToken);
  assert.throws(() => getDirectSubtotalMinor(500_000_000_000, 2), { code: 'DIRECT_TOTAL_OUT_OF_RANGE' });
});

test('rejects invalid quantities and binds the quoted terms to the checkout replay identity', () => {
  const details = { addressId, shippingMethod: 'STANDARD', paymentMethod: 'ONLINE' } as const;
  for (const quantity of [0, -1, 1.5, '2', 2_147_483_648]) {
    assert.equal(directQuoteBodySchema.safeParse({ productId, quantity }).success, false);
  }
  assert.equal(createOrderBodySchema.safeParse({ ...details, directPurchase: { productId, quantity: 2 } }).success, false);
  const legacy = createOrderBodySchema.parse({ ...details, directPurchase: { productId, quantity: 1 } });
  const previousHash = createHash('sha256').update(JSON.stringify([
    1, [productId, 1], addressId, null, 'STANDARD', 'ONLINE', null,
  ])).digest('hex');
  assert.equal(hashOrderRequest(legacy), previousHash);

  const quote = buildDirectQuote(productId, 500_000, 2, null);
  const purchase = { productId, quantity: 2, quoteToken: quote.quoteToken };
  const order = createOrderBodySchema.parse({ ...details, directPurchase: purchase });
  const claim = { requestHash: hashOrderRequest(order), orderId: 'synthetic-order' };
  assert.equal(resolveOrderReplay(claim, hashOrderRequest(order)), 'synthetic-order');

  for (const changed of [{ quantity: 1 }, { couponCode: 'HOTLAP100' }, { quoteToken: 'a'.repeat(64) }]) {
    const updated = createOrderBodySchema.parse({ ...details, directPurchase: { ...purchase, ...changed } });
    assert.throws(() => resolveOrderReplay(claim, hashOrderRequest(updated)), { code: 'ORDER_IDEMPOTENCY_CONFLICT' });
  }
});
