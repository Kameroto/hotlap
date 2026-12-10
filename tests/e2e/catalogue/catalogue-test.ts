import { isAllowedRespondedPrefetchAbort } from '../fixtures/production-prefetch';
import { acceptanceOrder } from '../fixtures/acceptance-account';
import { expect, type Request } from '@playwright/test';
import { test as base } from '../helpers/signed-out-test';
import {
  classifyCanonicalRedirect, explicitDefaultsTitle, isDiagnosticUrl,
  type NavigationEvidence, type PlaywrightDocument, type PlaywrightFailure, type RedirectAuthorization,
} from './canonical-redirect-classification';

export type CanonicalRedirectObservation = {
  start: () => void;
  stop: () => void;
  complete: (diagnostic: NavigationEvidence | undefined, functionalAssertionsCompleted: boolean) => void;
};

import {
  createDetailCart, mockRecovery, detailGuestToken, detailStorefrontOrigin, identifyDetailMockRequest, isDetailProductRead, isExpectedDetailDocumentError,
  type DetailCartOptions,
} from '../fixtures/detail-cart-mock';
import { detailProducts } from '../fixtures/catalogue-detail-data';

type DetailCartObserved = {
  additions: { productId?: string; quantity?: number }[];
  checkoutAttempts: { key: string; status: number; quantity?: number }[];
  release: () => void;
  releaseOperation: (key: string) => void;
  quotes: { status: number; quantity?: number }[];
  operations: { operation: string; productId?: string; quantity?: number; status: number; guestTokenPresent?: boolean }[];
};

type Decision = { method: string; origin: string; path: string; decision: string };
type CatalogueSafety = {
  decisions: Decision[];
  unexpected: string[];
  detailCart?: DetailCartObserved;
  authorizeCanonicalRedirect: (kind: RedirectAuthorization['kind']) => CanonicalRedirectObservation;
};
const storefront = 'http://127.0.0.1:3100';
const api = 'http://127.0.0.1:4100';

export const test = base.extend<{ catalogueSafety: CatalogueSafety; detailCartOptions: DetailCartOptions | undefined }>({
  detailCartOptions: [undefined, { option: true }],
  catalogueSafety: [async ({ context, page, safety, detailCartOptions }, use, testInfo) => {
    if (detailCartOptions && testInfo.config.metadata.catalogueProfile !== 'product-detail') {
      throw new Error('Detail mock requires the product-detail profile');
    }
    if (detailCartOptions?.acceptanceAccount && testInfo.config.metadata.acceptanceSurface !== true) {
      throw new Error('Account fixture requires explicit UI acceptance configuration');
    }
    if ((detailCartOptions?.acceptanceInteraction || detailCartOptions?.acceptanceCheckout) &&
        (testInfo.config.metadata.acceptanceSurface !== true ||
        testInfo.config.metadata.production !== true || !detailCartOptions.cartRegression)) {
      throw new Error('Interactive mocks require explicit production acceptance configuration');
    }
    if (detailCartOptions?.acceptanceRecovery && (testInfo.config.metadata.acceptanceSurface !== true ||
        testInfo.config.metadata.production !== true || detailCartOptions.authenticated)) {
      throw new Error('Recovery mocks require explicit signed-out production acceptance configuration');
    }
    if (detailCartOptions?.directCheckout && (testInfo.config.metadata.production !== true ||
      testInfo.config.metadata.acceptanceSurface !== true || !detailCartOptions.authenticated || !detailCartOptions.cartRegression)) {
      throw new Error('Direct checkout mocks require explicit authenticated production acceptance configuration');
    }
    const regression = detailCartOptions?.cartRegression;
    if (regression && testInfo.config.metadata.cartRegression !== true) {
      throw new Error('Cart mutations require the dedicated cart configuration');
    }
    const detailCart = detailCartOptions && createDetailCart(detailCartOptions);
    const operations: DetailCartObserved['operations'] = [];
    const checkoutAttempts: DetailCartObserved['checkoutAttempts'] = [];
    const quotes: DetailCartObserved['quotes'] = [];
    const interruptedCheckoutRequests = new WeakSet<Request>();
    const gates = new Map<string, ReturnType<typeof Promise.withResolvers<void>>>();
    const released = new Set<string>();
    async function hold(key: string) {
      if (released.has(key)) return;
      const gate = Promise.withResolvers<void>();
      gates.set(key, gate);
      await gate.promise;
    }
    function releaseOperation(key: string) {
      released.add(key);
      gates.get(key)?.resolve();
    }
    const additions: DetailCartObserved['additions'] = [];
    const pendingAddition = Promise.withResolvers<void>();
    const expectedMockErrors = new WeakMap<Request, number>();
    // Depending on safety installs this later: fallback reaches its auth/cart mocks.
    void safety;
    const decisions: Decision[] = [];
    const unexpected: string[] = [];
    let authorization: RedirectAuthorization | undefined;
    let phase: 'registered' | 'active' | 'sealed' | undefined;
    let diagnostic: NavigationEvidence | undefined;
    let functionalAssertionsCompleted = false;
    let playwrightEvidenceComplete = true;
    const documents = new Map<Request, PlaywrightDocument>();
    const failures: PlaywrightFailure[] = [];

    function authorizeCanonicalRedirect(kind: RedirectAuthorization['kind']): CanonicalRedirectObservation {
      if (authorization || kind !== 'explicit-defaults-redirect' || testInfo.title !== explicitDefaultsTitle) {
        throw new Error('Invalid or duplicate canonical redirect authorization');
      }
      authorization = { kind, testTitle: testInfo.title };
      phase = 'registered';
      return {
        start() {
          if (phase !== 'registered') throw new Error('Canonical redirect observation already started');
          phase = 'active';
        },
        stop() { phase = 'sealed'; },
        complete(evidence, completed) {
          if (phase !== 'sealed' || diagnostic) throw new Error('Invalid canonical redirect observation completion');
          diagnostic = evidence;
          functionalAssertionsCompleted = completed;
        },
      };
    }

    page.on('request', request => {
      if (!authorization || (!request.isNavigationRequest() && request.resourceType() !== 'document')) return;
      if (phase !== 'active' || documents.size >= 128 || documents.has(request)) {
        playwrightEvidenceComplete = false;
        return;
      }
      let mainFrame = false;
      try {
        mainFrame = request.frame() === page.mainFrame();
      } catch {
        // A frame unavailable at request emission cannot supply positive evidence.
        playwrightEvidenceComplete = false;
      }
      documents.set(request, {
        id: documents.size + 1,
        url: isDiagnosticUrl(request.url()) ? request.url() : undefined,
        method: request.method(), resourceType: request.resourceType(), navigation: request.isNavigationRequest(),
        mainFrame, allowedRead: false, finished: false,
      });
    });
    page.on('requestfinished', request => {
      const document = documents.get(request);
      if (phase === 'active' && document) document.finished = true;
    });

    const record = (method: string, url: URL, decision: string) => {
      if (decisions.length < 500) {
        decisions.push({ method, origin: url.origin, path: url.pathname, decision });
        return true;
      }
      if (!unexpected.includes('Request diagnostic bound exceeded')) unexpected.push('Request diagnostic bound exceeded');
      return false;
    };
    const observePrefetches = testInfo.config.metadata.acceptanceSurface === true &&
      testInfo.config.metadata.production === true;
    const permittedPrefetches = new WeakSet<Request>();
    const responses = new WeakMap<Request, { status: number; contentType?: string }>();
    const prefetchAborts: {
      path: string; status: number; failure: string; method: string; resourceType: string;
      mainFrame: boolean; rsc: string; prefetch: string; contentType: string;
    }[] = [];
    page.on('pageerror', error => unexpected.push(`Unhandled page error: ${error.name}`));
    page.on('requestfailed', request => {
      if (interruptedCheckoutRequests.has(request) && request.failure()?.errorText === 'net::ERR_FAILED') return;
      const url = new URL(request.url());
      if (observePrefetches && permittedPrefetches.has(request) && !request.isNavigationRequest()) {
        const headers = request.headers();
        const mainFrame = request.frame() === page.mainFrame();
        const failure = request.failure()?.errorText;
        const response = responses.get(request);
        if (isAllowedRespondedPrefetchAbort({
          scoped: observePrefetches, url: request.url(), method: request.method(), resourceType: request.resourceType(),
          navigation: false, mainFrame, allowed: true,
          rsc: headers['rsc'], prefetch: headers['next-router-prefetch'], failure, ...response,
        }) && prefetchAborts.length < 100) {
          prefetchAborts.push({
            path: url.pathname, status: response!.status, failure: failure!,
            method: request.method(), resourceType: request.resourceType(), mainFrame,
            rsc: headers['rsc']!, prefetch: headers['next-router-prefetch']!, contentType: response!.contentType!,
          });
          return;
        }
      }
      if (authorization && failures.length < 128) {
        const errorText = request.failure()?.errorText;
        failures.push({
          unexpectedIndex: unexpected.length,
          requestId: documents.get(request)?.id,
          inObservation: phase === 'active',
          url: isDiagnosticUrl(request.url()) ? request.url() : undefined,
          method: request.method(), resourceType: request.resourceType(),
          errorText: errorText && /^net::ERR_[A-Z0-9_]+$/.test(errorText) ? errorText : undefined,
        });
      }
      unexpected.push(`Request failed: ${request.method()} ${url.origin}${url.pathname}`);
    });
    page.on('response', response => {
      if (observePrefetches && permittedPrefetches.has(response.request())) {
        responses.set(response.request(), { status: response.status(), contentType: response.headers()['content-type'] });
      }
      const document = documents.get(response.request());
      if (phase === 'active' && document) document.status = response.status();
      const url = new URL(response.url());
      const expectedSignedOut = url.origin === api && url.pathname === '/api/v1/auth/refresh' && response.status() === 401;
      const request = response.request();
      const expectedDetailError = detailCartOptions?.scenario && request.isNavigationRequest() &&
        isExpectedDetailDocumentError(detailCartOptions.scenario, {
          url: response.url(), method: request.method(), resourceType: request.resourceType(),
          mainFrame: request.frame() === page.mainFrame(), status: response.status(),
        });
      if (response.status() >= 400 && !expectedSignedOut && !expectedDetailError &&
          expectedMockErrors.get(response.request()) !== response.status()) unexpected.push(`HTTP ${response.status()}: ${url.origin}${url.pathname}`);
    });
    await context.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const method = request.method();
      const headers = detailCartOptions || observePrefetches ? await request.allHeaders() : request.headers();
      const detailMock = detailCartOptions && identifyDetailMockRequest(request.url(), method, headers, {
        ...detailCartOptions, authenticated: detailCart?.authenticated(),
      });
      if (detailCartOptions && detailCart && detailMock) {
        const cors: Record<string, string> = {
          'access-control-allow-origin': detailStorefrontOrigin, 'access-control-allow-credentials': 'true',
        };
        if (regression && !detailCart.authenticated() && ['cart', 'add', 'remove', 'update'].includes(detailMock)) {
          cors['x-cart-token'] = detailGuestToken;
          cors['access-control-expose-headers'] = 'x-cart-token';
        }
        if (detailMock === 'registration' || detailMock === 'recovery-request' || detailMock === 'recovery-confirm') {
          let body: unknown;
          try { body = request.postDataJSON(); } catch { body = undefined; }
          const result = !request.isNavigationRequest() && request.resourceType() === 'fetch' &&
            request.frame() === page.mainFrame() && mockRecovery(detailMock, body);
          if (!result) {
            record(method, url, 'blocked');
            unexpected.push('Rejected unexpected synthetic password recovery request');
            await route.abort('blockedbyclient');
            return;
          }
          if (result.status === 400) expectedMockErrors.set(request, 400);
          record(method, url, `mock-${detailMock}`);
          await route.fulfill({ status: result.status, headers: cors, json: result.body });
          return;
        }
        if (detailMock === 'direct-quote') {
          let body: unknown;
          try { body = request.postDataJSON(); } catch { body = undefined; }
          const result = !request.isNavigationRequest() && request.resourceType() === 'fetch' &&
            request.frame() === page.mainFrame() && detailCart.quote(body);
          if (!result || quotes.length >= 30) {
            record(method, url, 'blocked');
            unexpected.push('Rejected unexpected synthetic direct quote request');
            await route.abort('blockedbyclient');
            return;
          }
          const quantity = 'quantity' in result.body ? result.body.quantity : undefined;
          quotes.push({ status: result.status, quantity });
          if (result.status === 503) expectedMockErrors.set(request, 503);
          if (detailCartOptions.directCheckout?.holdQuantityChange && quantity === 2) await hold('direct-quote');
          record(method, url, 'mock-direct-quote');
          await route.fulfill({ status: result.status, headers: cors, json: result.body });
          return;
        }
        if (detailMock === 'checkout') {
          let body: unknown;
          try { body = request.postDataJSON(); } catch { body = undefined; }
          const result = !request.isNavigationRequest() && request.resourceType() === 'fetch' &&
            request.frame() === page.mainFrame() && detailCart.checkout(body, headers['idempotency-key']);
          if (!result) {
            record(method, url, 'blocked');
            unexpected.push('Rejected unexpected synthetic checkout request');
            await route.abort('blockedbyclient');
            return;
          }
          checkoutAttempts.push({
            key: result.key, status: result.status, quantity: 'quantity' in result ? result.quantity : undefined,
          });
          record(method, url, 'mock-detail-checkout');
          if (result.status === 0) {
            interruptedCheckoutRequests.add(request);
            await route.abort('failed');
          } else {
            if (result.status === 409) expectedMockErrors.set(request, 409);
            await route.fulfill({ status: result.status, headers: cors, json: result.body });
          }
          return;
        }
        if (detailMock === 'login' || detailMock === 'merge' || detailMock === 'coupon-add' || detailMock === 'coupon-remove') {
          let body: unknown;
          if (request.postData() !== null) {
            try { body = request.postDataJSON(); } catch { body = null; }
          }
          const result = detailMock === 'login' ? detailCart.login(body)
            : detailMock === 'merge' ? detailCart.merge(body) : detailCart.coupon(detailMock, body);
          if (operations.length >= 20) unexpected.push('Interaction operation diagnostic bound exceeded');
          else operations.push({ operation: detailMock, status: result.status });
          if ((detailMock === 'login' && result.status === 401 && 'code' in result.body && result.body.code === 'INVALID_CREDENTIALS') ||
              (detailMock === 'coupon-add' && result.status === 400 && 'code' in result.body && result.body.code === 'INVALID_COUPON' &&
                typeof body === 'object' && body !== null && 'code' in body &&
                (body.code === 'EXPIRED' || body.code === 'INVALID'))) {
            expectedMockErrors.set(request, result.status);
          }
          if (result.status === 200 && (detailMock === 'login' || detailMock === 'coupon-add')) await hold(detailMock);
          record(method, url, `mock-detail-${detailMock}`);
          await route.fulfill({ status: result.status, headers: cors, json: result.body });
          return;
        }
        if (detailMock === 'add') {
          let body: { productId?: string; quantity?: number } | undefined;
          try { body = request.postDataJSON(); } catch { /* invalid JSON is rejected by the mock */ }
          if (additions.length < 20) additions.push({
            productId: detailProducts.find(product => product.id === body?.productId)?.id,
            quantity: typeof body?.quantity === 'number' ? body.quantity : undefined,
          });
          else unexpected.push('Detail cart request diagnostic bound exceeded');
          if (detailCartOptions.holdAddition) await pendingAddition.promise;
          const result = detailCart.add(body);
          if (detailCartOptions.rejectAddition && result.status === 409) expectedMockErrors.set(request, 409);
          record(method, url, 'mock-detail-add');
          await route.fulfill({ status: result.status, headers: cors, json: result.body });
          return;
        }
        if (detailMock === 'update' || detailMock === 'remove') {
          const productId = url.pathname.split('/').at(-1)!;
          const quantityBody = request.postData();
          let body: unknown;
          if (quantityBody !== null) {
            try { body = JSON.parse(quantityBody); } catch { body = null; }
          }
          const result = detailCart.change(detailMock, productId, body);
          if (operations.length >= 20) unexpected.push('Cart operation diagnostic bound exceeded');
          else operations.push({
            operation: detailMock, productId, status: result.status,
            quantity: typeof body === 'object' && body && 'quantity' in body && typeof body.quantity === 'number'
              ? body.quantity : undefined,
          });
          if ((regression?.rejectedOperation === detailMock && result.status === 409) ||
              (regression?.expireOnUpdate && detailMock === 'update' && result.status === 401)) {
            expectedMockErrors.set(request, result.status);
          }
          if (regression?.holdUpdates && detailMock === 'update' && !released.has(productId)) await hold(productId);
          record(method, url, `mock-detail-${detailMock}`);
          await route.fulfill({ status: result.status, headers: cors, json: result.body });
          return;
        }
        const syntheticAuth = detailCart.auth().body;
        const result = detailMock === 'auth' ? detailCart.auth()
          : detailMock === 'cart' ? detailCart.cartRead()
            : detailMock === 'payment-options' ? { status: 200, body: { online: false } }
            : detailMock === 'addresses' ? { status: 200, body: { addresses: [], totalAddresses: 0 } }
            : detailMock === 'order-list' ? { status: 200, body: { orders: [acceptanceOrder], totalOrders: 1 } }
            : detailMock === 'order-detail' ? { status: 200, body: { order: acceptanceOrder } }
            : detailMock === 'account-profile' && 'user' in syntheticAuth
              ? { status: 200, body: { ...syntheticAuth.user, updatedAt: acceptanceOrder.updatedAt } }
              : { status: 200, body: { items: [], totalItems: 0 } };
        if (detailMock === 'cart' && regression) {
          const firstRead = operations.every(operation => operation.operation !== 'cart');
          if (operations.length >= 20) unexpected.push('Cart operation diagnostic bound exceeded');
          else operations.push({
            operation: 'cart', status: result.status,
            guestTokenPresent: headers['x-cart-token'] === detailGuestToken,
          });
          if (firstRead && regression.failFirstRead && result.status === 503) expectedMockErrors.set(request, 503);
          if (firstRead && regression.holdFirstRead) await hold('cart');
        }
        record(method, url, `mock-detail-${detailMock}`);
        await route.fulfill({ status: result.status, headers: cors, json: result.body });
        return;
      }
      const credentials = !!(url.username || url.password || headers.authorization || headers['proxy-authorization'] || headers.cookie);
      const mock = url.origin === api && (
        (url.pathname === '/api/v1/auth/refresh' && method === 'POST') ||
        (url.pathname === '/api/v1/cart' && method === 'GET')
      );
      const detailRead = detailCartOptions && isDetailProductRead(url, method);
      const read = ['GET', 'HEAD'].includes(method) && (
        (url.origin === storefront && !url.pathname.startsWith('/api/')) ||
        (url.origin === api && ['/api/v1/categories', '/api/v1/products'].includes(url.pathname))
      );
      if (credentials || (detailCart && mock) || !(mock || read || detailRead)) {
        record(method, url, 'blocked');
        unexpected.push(`Prohibited request: ${method} ${url.origin}${url.pathname}`);
        await route.abort('blockedbyclient');
      } else {
        if (observePrefetches && read && headers['next-router-prefetch'] === '1') {
          permittedPrefetches.add(request);
        }
        const recorded = record(method, url, mock ? 'signed-out-mock' : 'allowed-read');
        const document = documents.get(request);
        if (recorded && document && !mock && phase === 'active') document.allowedRead = true;
        await route.fallback();
      }
    });
    await context.routeWebSocket('**/*', socket => {
      const url = new URL(socket.url());
      if (url.origin === 'ws://127.0.0.1:3100' && url.pathname === '/_next/webpack-hmr' && !url.username && !url.password) {
        record('WEBSOCKET', url, 'allowed-hmr');
        socket.connectToServer();
      } else {
        record('WEBSOCKET', url, 'blocked');
        unexpected.push(`Prohibited WebSocket: ${url.origin}${url.pathname}`);
        socket.close({ code: 1008, reason: 'Isolated catalogue destination policy' });
      }
    });
    try {
      await use({
        decisions, unexpected, authorizeCanonicalRedirect,
        detailCart: detailCart && { additions, operations, quotes, checkoutAttempts, releaseOperation, release: () => pendingAddition.resolve() },
      });
    } finally {
      pendingAddition.resolve();
      for (const key of gates.keys()) releaseOperation(key);
      function reconcile() {
        const classification = classifyCanonicalRedirect({
          authorization, functionalAssertionsCompleted, diagnostic,
          documents: [...documents.values()], failures, playwrightEvidenceComplete,
          otherUnexpectedCount: unexpected.length - failures.length,
        });
        const acceptedIndex = classification.outcome === 'verified-recovery'
          ? classification.failure.unexpectedIndex : undefined;
        return { classification, unresolved: unexpected.filter((_event, index) => index !== acceptedIndex) };
      }

      const initial = authorization ? reconcile() : undefined;
      await testInfo.attach('catalogue-network', {
        body: JSON.stringify({ decisions, unexpected, prefetchAborts, runnerDir: process.env.HOTLAP_CATALOGUE_RUNNER_DIR,
          scope: 'Browser routing plus runner protections; not an OS network sandbox.',
          detailCart: detailCart && { additions, operations, checkoutStatuses: checkoutAttempts.map(attempt => attempt.status), scenario: detailCartOptions?.scenario },
          canonicalRedirect: initial && {
            authorization, functionalAssertionsCompleted, playwrightEvidenceComplete,
            diagnosticIntegrity: diagnostic && {
              setupComplete: diagnostic.setupComplete, sessionDetached: diagnostic.sessionDetached,
              mainFrameId: diagnostic.mainFrameId, truncated: diagnostic.truncated,
              unrecognizedNavigation: diagnostic.unrecognizedNavigation, eventLimit: diagnostic.eventLimit,
            },
            documents: [...documents.values()], failures, ...initial,
          },
        }, null, 2),
        contentType: 'application/json',
      });
      // Events arriving while attaching diagnostics must still fail teardown.
      const unresolved = authorization ? reconcile().unresolved : unexpected;
      expect(unresolved, 'No unexpected browser errors or prohibited requests').toEqual([]);
    }
  }, { auto: true }],
});

export { expect } from '@playwright/test';
