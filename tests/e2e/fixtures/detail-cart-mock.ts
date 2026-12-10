import { isDeepStrictEqual } from 'node:util';
import { registerBodySchema, recoveryRequestSchema, recoveryConfirmationSchema } from '../../../services/api/src/auth/auth-schemas';
import { acceptanceOrder, acceptanceOrderId } from './acceptance-account';
import { createOrderBodySchema, orderIdempotencyKeySchema } from '../../../services/api/src/orders/order-schemas';
import type { AuthenticationResponse, ServerCart } from '../../../apps/web/lib/api/types';
import { addCartItemBodySchema, updateCartItemBodySchema } from '../../../services/api/src/cart/cart-schemas';
import { detailProducts, missingDetailSlug, unavailableDetailSlug } from './catalogue-detail-data';

export const detailApiOrigin = 'http://127.0.0.1:4100';
export const detailStorefrontOrigin = 'http://127.0.0.1:3100';
export const detailGuestToken = 'hotlap-isolated-synthetic-guest-cart';
const accessToken = 'hotlap-isolated-synthetic-detail-session';

export type DetailCartOptions = {
  authenticated?: boolean;
  acceptanceAccount?: boolean;
  acceptanceInteraction?: 'sign-in' | 'coupon';
  acceptanceCheckout?: 'success' | 'uncertain' | 'conflict';
  acceptanceRecovery?: boolean;
  initialQuantity?: number;
  rejectAddition?: boolean;
  holdAddition?: boolean;
  scenario?: 'missing' | 'upstream';
  cartRegression?: {
    items?: readonly { productId: string; quantity: number; stock?: number }[];
    holdFirstRead?: boolean;
    failFirstRead?: boolean;
    holdUpdates?: boolean;
    rejectedOperation?: 'update' | 'remove';
    expireOnUpdate?: boolean;
  };
};

export function isDetailProductRead(url: URL, method: string) {
  return method === 'GET' && url.origin === detailApiOrigin && !url.search && !url.hash &&
    !url.username && !url.password &&
    detailProducts.some(product => url.pathname === `/api/v1/products/${product.slug}`);
}

export function isExpectedDetailDocumentError(
  scenario: NonNullable<DetailCartOptions['scenario']>,
  response: { url: string; method: string; resourceType: string; mainFrame: boolean; status: number },
) {
  const slug = scenario === 'missing' ? missingDetailSlug : unavailableDetailSlug;
  return response.mainFrame && response.method === 'GET' && response.resourceType === 'document' &&
    response.url === `${detailStorefrontOrigin}/products/${slug}` &&
    response.status === (scenario === 'missing' ? 404 : 500);
}

export function identifyDetailMockRequest(
  rawUrl: string, method: string, headers: Record<string, string>, options: DetailCartOptions,
) {
  const url = new URL(rawUrl);
  if (url.origin !== detailApiOrigin || url.search || url.hash || url.username || url.password ||
      headers.cookie || headers['proxy-authorization'] ||
      (headers['x-cart-token'] && !(options.cartRegression && !options.authenticated &&
        headers['x-cart-token'] === detailGuestToken && url.pathname.startsWith('/api/v1/cart'))) ||
      (headers.origin !== undefined && headers.origin !== detailStorefrontOrigin)) return;
  const json = headers['content-type']?.split(';')[0] === 'application/json';
  const browserOrigin = headers.origin === detailStorefrontOrigin;
  if (options.acceptanceRecovery && !options.authenticated && browserOrigin && json && method === 'POST' && !headers.authorization) {
    if (url.pathname === '/api/v1/auth/register') return 'registration';
    if (url.pathname === '/api/v1/auth/password-reset/request') return 'recovery-request';
    if (url.pathname === '/api/v1/auth/password-reset/confirm') return 'recovery-confirm';
  }
  if (options.acceptanceInteraction === 'sign-in' && browserOrigin && json && method === 'POST') {
    if (url.pathname === '/api/v1/auth/login' && !options.authenticated && !headers.authorization &&
        !headers['x-cart-token']) return 'login';
    if (url.pathname === '/api/v1/cart/merge' && options.authenticated &&
        headers.authorization === `Bearer ${accessToken}`) return 'merge';
  }
  if (method === 'POST' && url.pathname === '/api/v1/auth/refresh' && !headers.authorization) return 'auth';
  if (method === 'GET' && url.pathname === '/api/v1/payment-options' && options.authenticated &&
      browserOrigin && !headers.authorization) return 'payment-options';
  if (headers.authorization !== (options.authenticated ? `Bearer ${accessToken}` : undefined)) return;
  if (options.acceptanceInteraction === 'coupon' && options.authenticated && browserOrigin &&
      url.pathname === '/api/v1/cart/coupon') {
    if (method === 'POST' && json) return 'coupon-add';
    if (method === 'DELETE') return 'coupon-remove';
  }
  if (method === 'GET' && url.pathname === '/api/v1/cart') return 'cart';
  if (options.cartRegression) {
    if (method === 'GET' && url.pathname === '/api/v1/account/addresses' && options.authenticated) return 'addresses';
    const product = detailProducts.find(candidate => url.pathname === `/api/v1/cart/items/${candidate.id}`);
    if (product && method === 'PATCH' && headers['content-type']?.split(';')[0] === 'application/json') return 'update';
    if (product && method === 'DELETE') return 'remove';
  }
  if (options.acceptanceCheckout && options.authenticated && options.cartRegression) {
    if (method === 'POST' && browserOrigin && json && url.pathname === '/api/v1/orders') return 'checkout';
    if (method === 'GET' && url.pathname === `/api/v1/orders/${acceptanceOrder.orderNumber}`) return 'order-detail';
  }
  if (options.acceptanceAccount && options.authenticated && method === 'GET') {
    if (url.pathname === '/api/v1/account/profile') return 'account-profile';
    if (url.pathname === '/api/v1/orders') return 'order-list';
    if (url.pathname === `/api/v1/orders/${acceptanceOrderId}`) return 'order-detail';
  }
  if (method === 'GET' && url.pathname === '/api/v1/wishlist' && options.authenticated) return 'wishlist';
  if (method === 'POST' && url.pathname === '/api/v1/cart/items' &&
      headers['content-type']?.split(';')[0] === 'application/json') return 'add';
}

const signedIn = {
  accessToken,
  user: {
    id: '00000000-0000-4000-8000-000000000777',
    email: 'detail-fixture@example.invalid',
    firstName: 'Detail',
    lastName: 'Fixture',
    phone: null,
    role: 'CUSTOMER',
    emailVerifiedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
} satisfies AuthenticationResponse;

function rejection(status: number, code: string, message: string) {
  return { status, body: { error: 'ApiError', statusCode: status, code, message } };
}

export const syntheticRecovery = {
  email: 'recovery-fixture@example.invalid', token: 'A'.repeat(43),
  expiredToken: 'B'.repeat(43), password: 'SyntheticAfter456',
};

export function mockRecovery(operation: 'registration' | 'recovery-request' | 'recovery-confirm', body: unknown) {
  if (operation === 'registration') {
    const parsed = registerBodySchema.safeParse(body);
    if (parsed.success && isDeepStrictEqual(parsed.data, {
      email: syntheticRecovery.email, firstName: 'Synthetic', lastName: 'Customer', phone: '9000000000',
    })) return { status: 202, body: { message: 'Synthetic registration accepted.' } };
    return;
  }
  if (operation === 'recovery-request') {
    const parsed = recoveryRequestSchema.safeParse(body);
    if (parsed.success && parsed.data.email === syntheticRecovery.email) {
      return { status: 202, body: { message: 'Synthetic request accepted.' } };
    }
    return;
  }
  const parsed = recoveryConfirmationSchema.safeParse(body);
  if (!parsed.success || parsed.data.password !== syntheticRecovery.password) return;
  if (parsed.data.token === syntheticRecovery.expiredToken) {
    return rejection(400, 'INVALID_PASSWORD_RESET', 'This reset link has expired.');
  }
  if (parsed.data.token === syntheticRecovery.token) {
    return { status: 200, body: { message: 'Synthetic password updated.' } };
  }
}

export const syntheticCheckoutAddress = {
  recipientName: 'Detail Fixture', phone: '9000000000', addressLine1: '1 Synthetic Road',
  addressLine2: null, city: 'Pune', state: 'Maharashtra', postalCode: '411001', country: 'India',
};

export function createDetailCart(options: DetailCartOptions = {}) {
  const quantities = new Map<string, number>();
  if (options.initialQuantity) quantities.set(detailProducts[0].id, options.initialQuantity);

  const regression = options.cartRegression;
  const stocks = new Map<string, number>();
  let reads = 0;
  let expired = false;
  let authenticated = !!options.authenticated;
  let mergePending = false;
  let couponApplied = false;
  let checkoutKey: string | undefined;
  let checkoutCompleted = false;
  for (const item of regression?.items ?? []) {
    if (!detailProducts.some(product => product.id === item.productId) ||
        !Number.isSafeInteger(item.quantity) || item.quantity < 1 ||
        (item.stock !== undefined && (!Number.isSafeInteger(item.stock) || item.stock < 0))) {
      throw new Error('Invalid synthetic cart scenario');
    }
    quantities.set(item.productId, item.quantity);
    if (item.stock !== undefined) stocks.set(item.productId, item.stock);
  }

  function availableStock(product: (typeof detailProducts)[number]) {
    return stocks.get(product.id) ?? product.stockQuantity;
  }

  function round(value: number) {
    return Math.round((value + Number.EPSILON) * 100) / 100;
  }

  function snapshot(): ServerCart {
    const items = detailProducts.flatMap(product => {
      const quantity = mergePending ? undefined : quantities.get(product.id);
      const stockQuantity = availableStock(product);
      return quantity ? [{ id: product.id, product: { ...product, stockQuantity, isInStock: stockQuantity > 0 },
        quantity, lineTotal: round(quantity * product.price), isPurchasable: stockQuantity > 0 }] : [];
    });
    const subtotal = round(items.reduce((sum, item) => sum + item.lineTotal, 0));
    const discount = couponApplied ? 100 : 0;
    return {
      id: '00000000-0000-4000-8000-000000000778', items,
      totalQuantity: items.reduce((sum, item) => sum + item.quantity, 0),
      subtotal, discountAmount: discount, totalBeforeShipping: subtotal - discount,
      coupon: couponApplied ? {
        code: 'HOTLAP100', name: 'Synthetic fixed discount', description: null,
        isValid: true, discountAmount: discount, message: 'Coupon applied.',
      } : null,
      updatedAt: '2026-02-01T00:00:00.000Z',
    };
  }

  function add(body: unknown) {
    const parsed = addCartItemBodySchema.safeParse(body);
    if (!parsed.success || typeof body !== 'object' || body === null ||
        Object.keys(body).length !== 2 || !('quantity' in body) || typeof body.quantity !== 'number') {
      return rejection(400, 'INVALID_CART_ITEM', 'Invalid synthetic cart quantity.');
    }
    const { productId, quantity } = parsed.data;
    const product = detailProducts.find(candidate => candidate.id === productId);
    if (!product) return rejection(404, 'PRODUCT_NOT_FOUND', 'Unknown synthetic product.');
    if (!availableStock(product)) return rejection(409, 'PRODUCT_OUT_OF_STOCK', 'This product is out of stock.');
    const total = (quantities.get(productId) ?? 0) + quantity;
    if (total > availableStock(product) || options.rejectAddition) {
      return rejection(409, 'INSUFFICIENT_STOCK', 'Synthetic stock limit reached.');
    }
    quantities.set(productId, total);
    return { status: 201, body: snapshot() };
  }

  function cartRead() {
    reads += 1;
    if (reads === 1 && regression?.failFirstRead) return rejection(503, 'CART_UNAVAILABLE', 'Cart temporarily unavailable.');
    return { status: 200, body: snapshot() };
  }

  function change(operation: 'update' | 'remove', productId: string, body: unknown) {
    const product = detailProducts.find(candidate => candidate.id === productId);
    if (!regression || !product || !quantities.has(productId)) return rejection(404, 'CART_ITEM_NOT_FOUND', 'Unknown synthetic cart item.');
    if (operation === 'update') {
      const parsed = updateCartItemBodySchema.safeParse(body);
      if (!parsed.success || typeof body !== 'object' || body === null ||
          Object.keys(body).length !== 1 || !('quantity' in body) || typeof body.quantity !== 'number') {
        return rejection(400, 'INVALID_CART_ITEM', 'Invalid synthetic cart quantity.');
      }
      if (regression.expireOnUpdate && options.authenticated) {
        expired = true;
        return rejection(401, 'SESSION_EXPIRED', 'Synthetic session expired.');
      }
      if (parsed.data.quantity > availableStock(product) || regression.rejectedOperation === 'update') {
        return rejection(409, 'INSUFFICIENT_STOCK', 'Synthetic stock limit reached.');
      }
      quantities.set(productId, parsed.data.quantity);
    } else {
      if (body !== undefined) return rejection(400, 'INVALID_CART_ITEM', 'Unexpected removal payload.');
      if (regression.rejectedOperation === 'remove') return rejection(409, 'CART_REMOVE_REJECTED', 'Synthetic removal rejected.');
      quantities.delete(productId);
    }
    return { status: 200, body: snapshot() };
  }

  function login(body: unknown) {
    if (options.acceptanceInteraction !== 'sign-in' || authenticated || !body || typeof body !== 'object' ||
        Object.keys(body).length !== 2 || !('email' in body) || body.email !== signedIn.user.email ||
        !('password' in body) || (body.password !== 'SyntheticIncorrect123!' && body.password !== 'SyntheticHotlap123!')) {
      return rejection(400, 'INVALID_LOGIN', 'Invalid synthetic login payload.');
    }
    if (body.password === 'SyntheticIncorrect123!') return rejection(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
    authenticated = true;
    mergePending = true;
    return { status: 200, body: signedIn };
  }

  function merge(body: unknown) {
    if (options.acceptanceInteraction !== 'sign-in' || !authenticated || !mergePending ||
        !body || typeof body !== 'object' || Object.keys(body).length !== 1 ||
        !('guestCartToken' in body) || body.guestCartToken !== detailGuestToken) {
      return rejection(400, 'INVALID_GUEST_CART', 'Invalid synthetic guest cart merge.');
    }
    mergePending = false;
    return { status: 200, body: snapshot() };
  }

  function coupon(operation: 'coupon-add' | 'coupon-remove', body: unknown) {
    if (options.acceptanceInteraction !== 'coupon' || !authenticated) {
      return rejection(403, 'COUPON_FORBIDDEN', 'Synthetic coupon interaction was not authorized.');
    }
    if (operation === 'coupon-remove') {
      if (body !== undefined) return rejection(400, 'INVALID_COUPON', 'Unexpected coupon removal payload.');
      couponApplied = false;
    } else {
      if (!body || typeof body !== 'object' || Object.keys(body).length !== 1 || !('code' in body)) {
        return rejection(400, 'INVALID_COUPON', 'Invalid synthetic coupon payload.');
      }
      const { items, subtotal } = snapshot();
      if (!items.length) return rejection(400, 'EMPTY_CART', 'Add products before applying a coupon.');
      if (body.code === 'EXPIRED') return rejection(400, 'INVALID_COUPON', 'This coupon has expired.');
      if (body.code === 'INVALID') return rejection(400, 'INVALID_COUPON', 'This coupon code is invalid.');
      if (body.code !== 'HOTLAP100') return rejection(400, 'UNEXPECTED_COUPON', 'Unexpected synthetic coupon code.');
      if (subtotal < 500) return rejection(400, 'INVALID_COUPON', `Add ₹${500 - subtotal} more to use this coupon.`);
      couponApplied = true;
    }
    return { status: 200, body: snapshot() };
  }

  function checkout(body: unknown, header: unknown) {
    const key = orderIdempotencyKeySchema.safeParse(header);
    const input = createOrderBodySchema.safeParse(body);
    if (!key.success || !input.success || !options.acceptanceCheckout || checkoutCompleted ||
        !isDeepStrictEqual(input.data, {
          addressId: null, deliveryAddress: syntheticCheckoutAddress,
          shippingMethod: 'STANDARD', paymentMethod: 'CASH_ON_DELIVERY', notes: null,
        }) || (checkoutKey && checkoutKey !== key.data)) return;
    const firstAttempt = !checkoutKey;
    checkoutKey = key.data;
    if (options.acceptanceCheckout === 'conflict') {
      checkoutCompleted = true;
      quantities.set(detailProducts[0].id, 1);
      return { key: key.data, ...rejection(409, 'CHECKOUT_RETRY_REQUIRED', 'Review the refreshed synthetic cart.') };
    }
    quantities.clear();
    couponApplied = false;
    if (options.acceptanceCheckout === 'uncertain' && firstAttempt) {
      return { key: key.data, status: 0 as const, body: null };
    }
    checkoutCompleted = true;
    return { key: key.data, status: 201, body: { order: acceptanceOrder } };
  }

  return {
    authenticated: () => authenticated,
    login, merge, coupon, checkout,
    auth: () => authenticated && !expired ? { status: 200, body: signedIn } :
      rejection(401, 'REFRESH_TOKEN_REQUIRED', 'A valid refresh session is required.'),
    snapshot,
    add,
    cartRead,
    change,
  };
}
