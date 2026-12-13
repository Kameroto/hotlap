import type { Event, EventsResponse } from '../../../apps/web/types/event';
import type { BusinessDetails } from '../../../apps/web/lib/api/business-settings';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { ApiErrorResponse, CategoriesResponse } from '../../../apps/web/lib/api/types';
import type { ProductListResponse } from '../../../apps/web/types/product';
import {
  featuredProductsQuerySchema,
  productQuerySchema,
  productSortValues,
  type ProductQuery,
} from '../../../services/api/src/products/product-query-schema';
import { catalogueCategories, catalogueProducts } from './catalogue-data';
import { paginationCategories, paginationProducts } from './catalogue-pagination-data';
import { expandedCategories, expandedProducts } from './expanded-catalogue-data';
import { themedCategories, themedProducts } from './themed-catalogue-data';
import { variantProducts } from './catalogue-variant-data';
import { detailCategories, detailProducts, slowDetailSlug, unavailableDetailSlug } from './catalogue-detail-data';

const datasets = {
  default: { categories: catalogueCategories, products: catalogueProducts },
  'product-detail': { categories: detailCategories, products: detailProducts },
  pagination: { categories: paginationCategories, products: paginationProducts },
  variants: { categories: paginationCategories, products: variantProducts },
  themed: { categories: themedCategories, products: themedProducts },
  promotions: { categories: expandedCategories, products: expandedProducts },
};

export type CatalogueProfile = keyof typeof datasets;

export function resolveCatalogueProfile(value: unknown = 'default'): CatalogueProfile {
  if (value === 'default' || value === 'pagination' || value === 'product-detail' || value === 'variants' || value === 'themed' || value === 'promotions') return value;
  throw new Error('Invalid catalogue fixture profile');
}

export const DIAGNOSTIC_LIMIT = 100;
export const STOREFRONT_ORIGIN = 'http://127.0.0.1:3100';

type Diagnostic = {
  sequence: number;
  method: string;
  path: string;
  query: Record<string, string>;
  status: number;
};

function listProducts(query: ProductQuery, datasetProducts: readonly ProductListResponse['products'][number][]): ProductListResponse {
  const search = query.search?.toLowerCase();
  const scoped = datasetProducts.filter(product =>
    (!search || [product.name, product.brand, product.sku, product.shortDescription,
      product.description, ...product.variants?.map(variant => variant.sku) ?? []].some(value => value.toLowerCase().includes(search))) &&
    (!query.category || product.category.slug === query.category) &&
    (!query.brand || product.brand.toLowerCase() === query.brand.toLowerCase()) &&
    (query.featured === undefined || product.isFeatured === query.featured),
  );
  const offers = scoped.flatMap(product => product.hasVariants
    ? (product.variants ?? []).map(variant => ({ ...product, price: variant.price, sku: variant.sku, images: variant.images,
      stockQuantity: variant.stockQuantity, isInStock: variant.stockQuantity > 0, selectedVariantId: variant.id, variantColour: variant.colourName }))
    : [product]);
  const pricesMatch = (offer: typeof offers[number]) =>
    (query.minimumPrice === undefined || offer.price >= query.minimumPrice) &&
    (query.maximumPrice === undefined || offer.price <= query.maximumPrice);
  const stockMatches = (offer: typeof offers[number]) => query.inStock === undefined || offer.isInStock === query.inStock;
  const pricing = offers.filter(stockMatches).map(offer => offer.price);
  const priced = offers.filter(pricesMatch);
  const available = priced.filter(stockMatches)
    .sort((a, b) => Number(b.isInStock) - Number(a.isInStock) || a.price - b.price || a.sku.localeCompare(b.sku));
  const selected = new Map<string, typeof offers[number]>();
  for (const offer of available) if (!selected.has(offer.id)) selected.set(offer.id, offer);
  const products = [...selected.values()];
  products.sort((a, b) => {
    switch (query.sort) {
      case 'newest': return b.createdAt.localeCompare(a.createdAt);
      case 'price-asc': return a.price - b.price || a.name.localeCompare(b.name);
      case 'price-desc': return b.price - a.price || a.name.localeCompare(b.name);
      case 'rating': return b.ratingAverage - a.ratingAverage || b.reviewCount - a.reviewCount;
      case 'name': return a.name.localeCompare(b.name);
      case 'featured': return Number(b.isFeatured) - Number(a.isFeatured) ||
        b.createdAt.localeCompare(a.createdAt);
    }
  });
  const totalItems = products.length;
  const totalPages = Math.ceil(totalItems / query.pageSize);
  const start = (query.page - 1) * query.pageSize;
  return {
    products: products.slice(start, start + query.pageSize),
    pagination: {
      page: query.page, pageSize: query.pageSize, totalItems, totalPages,
      hasPreviousPage: query.page > 1, hasNextPage: query.page < totalPages,
    },
    ...(datasetProducts === variantProducts ? { facets: {
      minimumPrice: pricing.length ? Math.min(...pricing) : null,
      maximumPrice: pricing.length ? Math.max(...pricing) : null,
      inStock: new Set(priced.filter(offer => offer.isInStock).map(offer => offer.id)).size,
      outOfStock: new Set(priced.filter(offer => !offer.isInStock).map(offer => offer.id)).size,
    } } : {}),
    filters: {
      search: query.search ?? null, category: query.category ?? null,
      brand: query.brand ?? null, minimumPrice: query.minimumPrice ?? null,
      maximumPrice: query.maximumPrice ?? null, inStock: query.inStock ?? null,
      featured: query.featured ?? null, sort: query.sort,
    },
  };
}

// Preserve repeated query keys as arrays, so the backend's schema rejects them.
function queryObject(params: URLSearchParams): Record<string, string | string[]> {
  return Object.fromEntries([...new Set(params.keys())].map(key => {
    const values = params.getAll(key);
    return [key, values.length === 1 ? values[0] : values];
  }));
}

function safeQuery(params: URLSearchParams, categories: CategoriesResponse): Record<string, string> {
  const result: Record<string, string> = {};
  for (const key of Object.keys(productQuerySchema.shape)) {
    if (!params.has(key)) continue;
    const value = params.get(key)!;
    const safe = (['page', 'pageSize', 'minimumPrice', 'maximumPrice'].includes(key) &&
      /^\d{1,8}(\.\d{1,2})?$/.test(value)) ||
      (key === 'sort' && productSortValues.some(sort => sort === value)) ||
      (['featured', 'inStock'].includes(key) && ['true', 'false'].includes(value)) ||
      (key === 'category' && categories.categories.some(category => category.slug === value));
    result[key] = safe && params.getAll(key).length === 1 ? value : '[redacted]';
  }
  return result;
}

export const originalLayoutCategory = {
  id: '00000000-0000-4000-8000-000000000904',
  name: 'E2E Fixture Gamma', slug: 'e2e-fixture-gamma',
  description: 'Fictional category for the three-column homepage check.',
  sortOrder: 3, productCount: 1,
};

export const originalLayoutProduct = {
  ...catalogueProducts[0], id: '00000000-0000-4000-8000-000000000905',
  name: 'E2E Catalogue Grove', slug: 'e2e-catalogue-grove', sku: 'E2E-CATALOGUE-GROVE',
  isFeatured: false, category: originalLayoutCategory,
  images: [{
    ...catalogueProducts[0].images[0], id: '00000000-0000-4000-8000-000000000906',
    alt: 'Fictional E2E Catalogue Grove placeholder artwork',
  }],
};

const acceptanceEvent: Event = {
  id: '00000000-0000-4000-8000-000000000901', slug: 'e2e-acceptance-race',
  title: 'E2E Acceptance Race', description: 'Synthetic race fixture for isolated storefront acceptance.',
  location: 'Fictional test venue', startsAt: '2035-06-10T09:00:00.000Z', endsAt: null,
  imageUrl: null, imageAlt: null, externalRegistrationUrl: null, status: 'PUBLISHED',
};

/** Starts only an owned, loopback fixture. No application bootstrap or outbound requests. */
export async function startCatalogueFixture(port = 0, options: { profile?: CatalogueProfile; acceptanceSurface?: boolean } = {}) {
  const profile = resolveCatalogueProfile(options.profile);
  const dataset = datasets[profile];
  const originalLayout = options.acceptanceSurface && profile === 'default';
  const categories = originalLayout ? {
    categories: [...dataset.categories.categories, originalLayoutCategory],
    totalItems: dataset.categories.totalItems + 1,
  } : dataset.categories;
  const products = originalLayout ? [...dataset.products, originalLayoutProduct] : dataset.products;
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid fixture port');
  const runId = randomUUID();
  const requests: Diagnostic[] = [];
  let sequence = 0;
  const server = createServer((request, response) => {
    let url = new URL('/', 'http://127.0.0.1');
    let invalidUrl = false;
    try { url = new URL(request.url ?? '/', 'http://127.0.0.1'); }
    catch { invalidUrl = true; }
    const method = request.method ?? 'UNKNOWN';
    const acceptancePaths = options.acceptanceSurface ? [
      '/api/v1/products/featured', '/api/v1/events', '/api/v1/events/e2e-acceptance-race',
    ] : [];
    const knownPaths = [...acceptancePaths, '/api/v1/categories', '/api/v1/products', '/api/v1/promotions', '/api/v1/business-settings',
      '/__fixture/health', '/__fixture/requests'];
    const detailMatch = /^\/api\/v1\/products\/([^/]+)$/.exec(url.pathname);
    let slug = '';
    let invalidSlug = false;
    try { slug = decodeURIComponent(detailMatch?.[1] ?? '').trim(); }
    catch { invalidSlug = true; }
    const detail = !!detailMatch && slug !== 'featured';
    const product = detail ? products.find(item => item.slug === slug) : undefined;
    const detailFailure = profile === 'product-detail' && detail && slug === unavailableDetailSlug;
    const known = knownPaths.includes(url.pathname) || detail;
    const path = knownPaths.includes(url.pathname) ? url.pathname : product || detailFailure ?
      `/api/v1/products/${slug}` :
      detail ? '/api/v1/products/<unknown>' : '/<unsupported>';
    const send = (status: number, body?: unknown) => {
      requests.push({ sequence: ++sequence, method, path, query: safeQuery(url.searchParams, categories), status });
      if (requests.length > DIAGNOSTIC_LIMIT) requests.shift();
      response.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      });
      response.end(body === undefined ? undefined : JSON.stringify(body));
    };
    const error = (statusCode: number, code: string, message: string, details?: unknown) =>
      send(statusCode, { statusCode, error: 'ApiError', code, message,
        ...(details === undefined ? {} : { details }) } satisfies ApiErrorResponse);
    // Drain without parsing or recording bodies. No route can mutate business data.
    request.resume();
    if (invalidUrl) {
      error(400, 'FIXTURE_INVALID_URL', 'Invalid fixture request URL.');
      return;
    }
    const origin = request.headers.origin;
    if (origin && origin !== STOREFRONT_ORIGIN) {
      error(403, 'FIXTURE_ORIGIN_FORBIDDEN', 'Origin is not permitted.');
      return;
    }
    if (origin) {
      response.setHeader('access-control-allow-origin', STOREFRONT_ORIGIN);
      response.setHeader('access-control-allow-credentials', 'true');
      response.setHeader('vary', 'Origin');
    }
    if (request.headers.authorization || request.headers.cookie) {
      error(400, 'FIXTURE_CREDENTIALS_FORBIDDEN', 'Customer credentials are not permitted.');
      return;
    }
    if (!known) {
      error(404, 'FIXTURE_ROUTE_NOT_FOUND', 'Unsupported fixture endpoint.');
      return;
    }
    if (method === 'OPTIONS' && origin === STOREFRONT_ORIGIN &&
        request.headers['access-control-request-method'] === 'GET' &&
        (!request.headers['access-control-request-headers'] ||
          request.headers['access-control-request-headers'].split(',')
            .every(header => ['accept', 'content-type'].includes(header.trim().toLowerCase())))) {
      response.setHeader('access-control-allow-methods', 'GET');
      response.setHeader('access-control-allow-headers', 'accept, content-type');
      send(204);
      return;
    }
    if (method !== 'GET') {
      response.setHeader('allow', 'GET');
      error(405, 'FIXTURE_METHOD_NOT_ALLOWED', 'Only read-only GET requests are supported.');
      return;
    }
    if (url.pathname === '/__fixture/health') {
      send(200, { fixture: 'hotlap-catalogue', runId, readOnly: true });
    } else if (url.pathname === '/__fixture/requests') {
      send(200, { requests: [...requests], limit: DIAGNOSTIC_LIMIT });
    } else if (url.pathname === '/api/v1/categories') {
      send(200, categories);
    } else if (url.pathname === '/api/v1/business-settings') {
      const settings: BusinessDetails = {
        brandName: 'HotLap', description: null, legalName: null, publicAddress: null, gstin: null,
        businessPhone: null, supportPhone: null, whatsappPhone: null, generalEmail: null, supportEmail: null,
        instagramUrl: null, facebookUrl: null, youtubeUrl: null, xUrl: null, operatingHours: null, timezone: null, weeklySchedule: null,
      };
      send(200, { settings });
    } else if (url.pathname === '/api/v1/promotions') {
      send(200, { initialized: profile === 'promotions', banners: profile === 'promotions'
        ? expandedProducts.map((product, index) => {
          return { id: String(index), product, heading: `Fixture promotion ${index + 1}`,
            description: 'Illustrative development promotion', ctaLabel: 'View this product',
            imageUrl: `/images/hero/${product.slug}.webp` };
        }) : [] });
    } else if (options.acceptanceSurface && url.pathname === '/api/v1/products/featured') {
      const parsed = featuredProductsQuerySchema.safeParse(queryObject(url.searchParams));
      if (!parsed.success) {
        error(400, 'INVALID_FEATURED_PRODUCT_QUERY', 'Invalid fixture limit.');
      } else {
        const featured = products.filter(product => product.isFeatured)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, parsed.data.limit);
        send(200, { products: featured, totalItems: featured.length });
      }
    } else if (options.acceptanceSurface && url.pathname === '/api/v1/events') {
      const scope = url.searchParams.get('scope') ?? 'upcoming';
      if (scope === 'past' || scope === 'upcoming') {
        const events = scope === 'upcoming' ? [acceptanceEvent] : [];
        send(200, { events, scope, totalItems: events.length } satisfies EventsResponse);
      } else error(400, 'INVALID_EVENT_SCOPE', 'Invalid fixture scope.');
    } else if (options.acceptanceSurface && url.pathname === '/api/v1/events/e2e-acceptance-race') {
      send(200, { event: acceptanceEvent });
    } else if (url.pathname === '/api/v1/products') {
      const parsed = productQuerySchema.safeParse(queryObject(url.searchParams));
      if (!parsed.success) {
        error(400, 'INVALID_PRODUCT_QUERY', 'The product filters are invalid.',
          parsed.error.flatten().fieldErrors);
      } else send(200, listProducts(parsed.data, products));
    } else if (invalidSlug || !slug) {
      error(400, 'PRODUCT_SLUG_REQUIRED', 'A product slug is required.');
    } else if (detailFailure) error(503, 'FIXTURE_DETAIL_UNAVAILABLE', 'Synthetic detail service failure.');
    else if (product) {
      if (profile === 'product-detail' && slug === slowDetailSlug) {
        // Bound the streamed loading-state fixture without sleeping in browser tests.
        const timer = setTimeout(() => send(200, { product }), 3500);
        response.once('close', () => clearTimeout(timer));
      } else if (profile === 'product-detail') {
        const images = [...product.images].sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.sortOrder - b.sortOrder);
        send(200, { product: { ...product, images } });
      } else send(200, { product });
    } else error(404, 'PRODUCT_NOT_FOUND', 'The requested product was not found.');
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing fixture address');
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeAllConnections();
    }),
  };
}
