import type { AuthenticationResponse, ServerCart } from '../../../apps/web/lib/api/types';
import { addCartItemBodySchema, updateCartItemBodySchema } from '../../../services/api/src/cart/cart-schemas';
import { detailProducts, missingDetailSlug, unavailableDetailSlug } from './catalogue-detail-data';

export const detailApiOrigin = 'http://127.0.0.1:4100';
export const detailStorefrontOrigin = 'http://127.0.0.1:3100';
export const detailGuestToken = 'hotlap-isolated-synthetic-guest-cart';
const accessToken = 'hotlap-isolated-synthetic-detail-session';

export type DetailCartOptions = {
  authenticated?: boolean;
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
  if (method === 'POST' && url.pathname === '/api/v1/auth/refresh' && !headers.authorization) return 'auth';
  if (headers.authorization !== (options.authenticated ? `Bearer ${accessToken}` : undefined)) return;
  if (method === 'GET' && url.pathname === '/api/v1/cart') return 'cart';
  if (options.cartRegression) {
    if (method === 'GET' && url.pathname === '/api/v1/account/addresses' && options.authenticated) return 'addresses';
    const product = detailProducts.find(candidate => url.pathname === `/api/v1/cart/items/${candidate.id}`);
    if (product && method === 'PATCH' && headers['content-type']?.split(';')[0] === 'application/json') return 'update';
    if (product && method === 'DELETE') return 'remove';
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

export function createDetailCart(options: DetailCartOptions = {}) {
  const quantities = new Map<string, number>();
  if (options.initialQuantity) quantities.set(detailProducts[0].id, options.initialQuantity);

  const regression = options.cartRegression;
  const stocks = new Map<string, number>();
  let reads = 0;
  let expired = false;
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
      const quantity = quantities.get(product.id);
      const stockQuantity = availableStock(product);
      return quantity ? [{ id: product.id, product: { ...product, stockQuantity, isInStock: stockQuantity > 0 },
        quantity, lineTotal: round(quantity * product.price), isPurchasable: stockQuantity > 0 }] : [];
    });
    const subtotal = round(items.reduce((sum, item) => sum + item.lineTotal, 0));
    return {
      id: '00000000-0000-4000-8000-000000000778', items,
      totalQuantity: items.reduce((sum, item) => sum + item.quantity, 0),
      subtotal, discountAmount: 0, totalBeforeShipping: subtotal, coupon: null,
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

  return {
    auth: () => options.authenticated && !expired ? { status: 200, body: signedIn } :
      rejection(401, 'REFRESH_TOKEN_REQUIRED', 'A valid refresh session is required.'),
    snapshot,
    add,
    cartRead,
    change,
  };
}
