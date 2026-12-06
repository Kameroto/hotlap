import { acceptanceOrder, acceptanceOrderId } from '../fixtures/acceptance-account';
import { createDetailCart, detailApiOrigin, detailStorefrontOrigin, syntheticCheckoutAddress, syntheticRecovery } from '../fixtures/detail-cart-mock';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { measureOverflow } from '../helpers/overflow';
import { test, expect } from './catalogue-test';

const webRequire = createRequire(path.resolve('apps/web/package.json'));
const nextLint = createRequire(webRequire.resolve('eslint-config-next/core-web-vitals'));
const accessibilityPlugin = createRequire(nextLint.resolve('eslint-plugin-jsx-a11y/package.json'));
const axePath = accessibilityPlugin.resolve('axe-core/axe.min.js');
const detail = '/products/e2e-detail-discount';
const syntheticCart = {
  authenticated: true, cartRegression: {
    items: [{ productId: '00000000-0000-4000-8000-000000000701', quantity: 2 }],
  },
};
test.use({ detailCartOptions: { cartRegression: {} } });

async function open(page: Page, route: string) {
  const response = await page.goto(route);
  expect(response?.status()).toBeLessThan(500);
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

async function noDocumentOverflow(page: Page) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth))
    .toBeLessThanOrEqual(1);
  expect((await page.evaluate(measureOverflow)).overflowingElements).toEqual([]);
}

async function scan(page: Page, info: TestInfo) {
  await page.addScriptTag({ path: axePath });
  const report = await page.evaluate(async () => {
    const axe = (window as unknown as { axe: {
      run: (options: object) => Promise<{
        violations: { id: string; impact: string; nodes: { target: unknown; failureSummary: string }[] }[];
        incomplete: { id: string }[];
      }>;
    } }).axe;
    const result = await axe.run({ runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'] } });
    return {
      violations: result.violations.map(({ id, impact, nodes }) => ({
        id, impact, nodes: nodes.map(({ target, failureSummary }) => ({ target, failureSummary })),
      })),
      manualReview: result.incomplete.map(result => result.id),
    };
  });
  await info.attach('wcag-aa-scan', { body: JSON.stringify(report, null, 2), contentType: 'application/json' });
  expect(report.violations.filter(issue => issue.impact === 'critical' || ['definition-list', 'dlitem'].includes(issue.id))).toEqual([]);
}

const layouts = [
  { title: 'home', route: '/', width: 320, height: 820 },
  { title: 'catalogue', route: '/products', width: 1920, height: 1080 },
  { title: 'detail', route: detail, width: 320, height: 820 },
  { title: 'cart empty', route: '/cart', width: 375, height: 812 },
  { title: 'login', route: '/login', width: 390, height: 844 },
  { title: 'registration', route: '/register', width: 430, height: 800 },
  { title: 'forgot password', route: '/forgot-password', width: 320, height: 820 },
  { title: 'event list', route: '/events', width: 768, height: 850 },
  { title: 'event detail', route: '/events/e2e-acceptance-race', width: 1024, height: 768 },
  { title: 'contact', route: '/contact', width: 844, height: 390 },
  { title: 'about', route: '/about', width: 320, height: 820 },
  { title: 'shipping', route: '/shipping', width: 390, height: 844 },
  { title: 'returns', route: '/returns', width: 390, height: 844 },
  { title: 'privacy', route: '/privacy', width: 768, height: 850 },
  { title: 'terms', route: '/terms', width: 1024, height: 768 },
  { title: 'wishlist guest', route: '/wishlist', width: 390, height: 844 },
] as const;

for (const layout of layouts) {
  test(`${layout.title} reflows at ${layout.width} × ${layout.height}`, async ({ page }, info) => {
    await page.setViewportSize({ width: layout.width, height: layout.height });
    await open(page, layout.route);
    await noDocumentOverflow(page);
    if (layout.title === 'catalogue') {
      const categories = page.getByRole('group', { name: 'Product categories' });
      await expect(categories.getByRole('button', { name: 'All Items', pressed: true })).toBeVisible();
      await expect(page.getByRole('combobox', { name: 'Sort by' })).toHaveValue('featured');
    }
    await scan(page, info);
  });
}

test('keyboard can skip navigation and keep the main heading readable with enlarged text', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 820 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, '/');
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to main content', exact: true });
  await expect(skip).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main-content')).toBeFocused();
  await expect(page.getByRole('main')).toHaveCount(1);
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
  await noDocumentOverflow(page);
});

test.describe('missing product recovery', () => {
  test.use({ detailCartOptions: { scenario: 'missing' } });
  test('not found reflows at 320px and offers catalogue recovery', async ({ page }, info) => {
    await page.setViewportSize({ width: 320, height: 820 });
    await open(page, '/products/e2e-detail-missing');
    await expect(page.getByRole('link', { name: 'Browse Products' })).toBeVisible();
    await noDocumentOverflow(page);
    await scan(page, info);
  });
});

test('login and registration errors remain attached to visible controls', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 812 });
  await open(page, '/login');
  const main = page.getByRole('main');
  const password = main.getByLabel('Password', { exact: true });
  await expect(password).toHaveAttribute('type', 'password');
  await main.getByRole('button', { name: /show password/i }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await main.getByRole('button', { name: 'Sign In', exact: true }).click();
  const loginError = main.getByLabel('Email address');
  await expect(loginError).toHaveAttribute('aria-invalid', 'true');
  await expect(loginError).toHaveAccessibleDescription(/valid email/i);
  await main.getByRole('link', { name: /create an account/i }).click();
  await expect(page).toHaveURL(/\/register$/);
  await expect(main.getByRole('heading', { level: 1 })).toBeVisible();
  await main.getByRole('button', { name: /create account/i }).click();
  await expect(main.locator('[aria-invalid="true"]').first()).toBeVisible();
});

for (const route of ['/account', '/account/addresses', '/account/orders', '/account/orders/e2e-order']) {
  test(`signed-out guard protects ${route}`, async ({ page }) => {
    await page.goto(route);
    await expect(page).toHaveURL(url => url.pathname === '/login' && url.searchParams.get('next') === route);
    await expect(page.getByRole('button', { name: 'Sign In', exact: true })).toBeVisible();
  });
}

for (const scenario of ['success', 'uncertain', 'conflict'] as const) {
  test.describe(`mocked checkout ${scenario}`, () => {
    test.use({ detailCartOptions: { ...syntheticCart, acceptanceCheckout: scenario } });

    test('checkout transaction response handling', async ({ page, catalogueSafety }) => {
      await open(page, '/checkout');
      const address = syntheticCheckoutAddress;
      await page.getByLabel('First name').fill('Detail');
      await page.getByLabel('Last name').fill('Fixture');
      await page.getByLabel('Mobile number').fill(address.phone);
      await page.getByLabel('Street address').fill(address.addressLine1);
      await page.getByLabel('City').fill(address.city);
      await page.getByLabel('State / Union Territory').selectOption(address.state);
      await page.getByLabel('PIN code').fill(address.postalCode);
      await page.getByRole('checkbox', { name: 'I confirm that my delivery and order details are correct.' }).check();
      const submit = page.getByRole('button', { name: 'Place Order', exact: true });
      const observed = catalogueSafety.detailCart!;
      const cartReads = () => observed.operations.filter(operation => operation.operation === 'cart').length;
      const readsBeforeSubmit = cartReads();
      await submit.click();

      if (scenario === 'conflict') {
        await expect(page.getByText('Review the refreshed synthetic cart.', { exact: true }).first()).toBeVisible();
        await expect.poll(cartReads).toBeGreaterThan(readsBeforeSubmit);
        const summary = page.locator('aside').filter({ has: page.getByRole('heading', { name: 'Order Summary' }) });
        await expect(summary.getByText('₹499', { exact: true })).toBeVisible();
        await expect(submit).toBeEnabled();
        await expect(page).toHaveURL(/\/checkout$/);
        expect(observed.checkoutAttempts.map(attempt => attempt.status)).toEqual([409]);
        return;
      }

      if (scenario === 'uncertain') {
        await expect(page.getByText('Unable to place your order.', { exact: true }).first()).toBeVisible();
        await expect(submit).toBeEnabled();
        expect(observed.checkoutAttempts.map(attempt => attempt.status)).toEqual([0]);
        const stored = await page.evaluate(() => {
          const key = Object.keys(sessionStorage).find(name => name.startsWith('hotlap-checkout-attempt:'));
          return key ? JSON.parse(sessionStorage.getItem(key)!) as { key: string } : null;
        });
        expect(stored?.key).toBe(observed.checkoutAttempts[0]?.key);
        await submit.click();
      }

      await expect(page.getByRole('heading', { name: acceptanceOrder.orderNumber })).toBeVisible();
      await expect(page.getByText('Order placed successfully', { exact: true })).toBeVisible();
      expect(observed.checkoutAttempts.map(attempt => attempt.status)).toEqual(scenario === 'uncertain' ? [0, 201] : [201]);
      expect(new Set(observed.checkoutAttempts.map(attempt => attempt.key)).size).toBe(1);
      expect(await page.evaluate(() => Object.keys(sessionStorage).some(name => name.startsWith('hotlap-checkout-attempt:')))).toBe(false);
    });
  });
}

test.describe('authenticated checkout presentation', () => {
  test.use({ detailCartOptions: syntheticCart });
  test('delivery form and accepted order summary fit a narrow viewport', async ({ page }, info) => {
    await page.setViewportSize({ width: 320, height: 820 });
    await open(page, '/checkout');
    await expect(page.getByText('Order Summary', { exact: true })).toBeVisible();
    await expect(page.getByLabel('PIN code', { exact: false }).first()).toBeVisible();
    await expect(page.getByRole('main').getByRole('link', { name: 'E2E Detail Discount', exact: true })).toBeVisible();
    await expect(page.getByText('₹799', { exact: true })).toBeVisible();
    await noDocumentOverflow(page);
    await scan(page, info);
  });

  test('invalid checkout preserves entered details and makes no order request', async ({ page }) => {
    const orderAttempts: string[] = [];
    page.on('request', request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/orders') {
        orderAttempts.push(request.method());
      }
    });
    await open(page, '/checkout');
    const firstName = page.getByLabel('First name');
    const phone = page.getByLabel('Mobile number');
    const pin = page.getByLabel('PIN code');
    await firstName.fill('Synthetic');
    await page.getByLabel('Last name').fill('');
    await phone.fill('123');
    await pin.fill('42');
    const submit = page.getByRole('button', { name: 'Place Order', exact: true });
    await submit.click();
    await expect(phone).toHaveAttribute('aria-invalid', 'true');
    await expect(pin).toHaveAttribute('aria-invalid', 'true');
    await expect(phone).toHaveAccessibleDescription(/mobile|phone|digit/i);
    await expect(pin).toHaveAccessibleDescription(/pin|digit/i);
    await expect(page.getByLabel('Last name')).toHaveAttribute('aria-invalid', 'true');
    await submit.click();
    await expect(firstName).toHaveValue('Synthetic');
    await expect(page).toHaveURL(/\/checkout$/);
    expect(orderAttempts).toEqual([]);
  });

});

test.describe('synthetic account recovery', () => {
  test.use({ detailCartOptions: { acceptanceRecovery: true, cartRegression: {} } });

  test('registration and password recovery present generic feedback, expiry and confirmation', async ({ page, catalogueSafety }) => {
    await open(page, '/register');
    await page.getByLabel('First name').fill('Synthetic');
    await page.getByLabel('Last name').fill('Customer');
    await page.getByLabel('Mobile number').fill('9000000000');
    await page.getByLabel('Email address').fill(syntheticRecovery.email);
    await page.getByRole('checkbox', { name: /agree to the hotlap terms/i }).check();
    await page.getByRole('button', { name: 'Create Account' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'If registration can proceed' })).toBeVisible();
    await expect(page).toHaveURL(/\/register$/);
    expect(catalogueSafety.decisions.filter(decision => decision.decision === 'mock-registration')).toHaveLength(1);
    await open(page, '/forgot-password');
    await page.getByLabel('Email address').fill(syntheticRecovery.email);
    await page.getByRole('button', { name: 'Send Reset Link' }).click();
    await expect(page.getByText('If an eligible account exists, password reset instructions will be sent.')).toBeVisible();

    const fillPassword = async (confirmation: string) => {
      await page.getByLabel('New password', { exact: true }).fill(syntheticRecovery.password);
      await page.getByLabel('Confirm new password', { exact: true }).fill(confirmation);
      await page.getByRole('button', { name: 'Update Password' }).click();
    };
    await open(page, `/reset-password#token=${syntheticRecovery.expiredToken}`);
    await fillPassword(syntheticRecovery.password);
    await expect(page.getByRole('alert').filter({ hasText: 'This reset link has expired.' })).toBeVisible();
    await page.goto(`/reset-password#token=${syntheticRecovery.token}`);
    await fillPassword('MismatchPassword456');
    await expect(page.getByText('Passwords do not match.')).toBeVisible();
    await fillPassword(syntheticRecovery.password);
    await expect(page.getByText('Password updated. Sign in with your new password.')).toBeVisible();
    await expect(page).toHaveURL(/\/reset-password$/);
    await page.getByRole('link', { name: 'Return to Login' }).click();
    await expect(page).toHaveURL(/\/login$/);
    expect(catalogueSafety.decisions.filter(decision => decision.decision.startsWith('mock-recovery'))
      .map(decision => decision.decision)).toEqual(['mock-recovery-request', 'mock-recovery-confirm', 'mock-recovery-confirm']);
  });
});

test.describe('authenticated account presentation', () => {
  test.use({ detailCartOptions: { ...syntheticCart, acceptanceAccount: true } });
  test('account settings offers keyboard navigation to existing account areas', async ({ page }, info) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, '/account/preferences');
    await expect(page.getByRole('heading', { name: 'Account Settings' })).toBeVisible();
    const settings = page.getByRole('region', { name: 'Account essentials' });
    const profile = settings.getByRole('link', { name: /^Open Profile/ });
    const addresses = settings.getByRole('link', { name: /^Manage Addresses/ });
    const orders = settings.getByRole('link', { name: /^View Orders/ });
    await expect(addresses).toHaveAttribute('href', '/account/addresses');
    await expect(orders).toHaveAttribute('href', '/account/orders');
    await noDocumentOverflow(page);
    await scan(page, info);
    await profile.focus();
    await page.keyboard.press('Tab');
    await expect(addresses).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(profile).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/account\/profile$/);
    await expect(page.getByLabel(/email/i)).toHaveValue('detail-fixture@example.invalid');
    await page.goBack();
    await addresses.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/account\/addresses$/);
    await expect(page.getByText('No saved addresses')).toBeVisible();
    await page.goBack();
    await orders.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/account\/orders$/);
    await expect(page.getByText(acceptanceOrder.orderNumber)).toBeVisible();
  });

  const pages = [
    ['/account', 'Welcome back, Detail'],
    ['/account/addresses', 'No saved addresses'],
    ['/account/orders', 'E2E-ACCEPTANCE-942'],
    [`/account/orders/${acceptanceOrderId}`, 'E2E-ACCEPTANCE-942'],
    ['/account/profile', 'detail-fixture@example.invalid'],
  ];
  for (const [route, content] of pages) {
    test(`synthetic account view ${route} reflows without writing`, async ({ page }, info) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await open(page, route);
      if (route === '/account/profile') await expect(page.getByLabel(/email/i)).toHaveValue(content);
      else await expect(page.getByText(content, { exact: false }).first()).toBeVisible();
      await noDocumentOverflow(page);
      await scan(page, info);
    });
  }
});

test.describe('synthetic sign-in interaction', () => {
  test.use({ detailCartOptions: { acceptanceInteraction: 'sign-in', cartRegression: syntheticCart.cartRegression } });

  test('sign-in rejects incorrect credentials then merges the guest cart once and redirects', async ({ page, catalogueSafety }) => {
    const observed = catalogueSafety.detailCart!;
    await open(page, '/cart');
    await expect(page.getByRole('main').getByText('E2E Detail Discount', { exact: true })).toBeVisible();
    await open(page, '/login?next=/cart');
    const main = page.getByRole('main');
    const email = main.getByLabel('Email address');
    const password = main.getByLabel('Password', { exact: true });
    await email.fill('detail-fixture@example.invalid');
    await password.fill('SyntheticIncorrect123!');
    await main.getByRole('button', { name: 'Sign In', exact: true }).click();
    await expect(main.getByRole('alert').filter({ hasText: 'Invalid email or password.' })).toBeVisible();
    await expect(page).toHaveURL(/\/login\?next=/);
    await password.fill('SyntheticHotlap123!');
    await main.getByRole('button', { name: 'Sign In', exact: true }).click();
    const loginOperations = () => observed.operations.filter(event => event.operation === 'login').map(event => event.status);
    try {
      await expect.poll(loginOperations).toEqual([401, 200]);
      await expect(main.getByRole('button', { name: 'Signing In...' })).toBeDisabled();
      await password.press('Enter');
    } finally {
      observed.releaseOperation('login');
    }
    await expect(page).toHaveURL(/\/cart$/);
    await expect(page.getByRole('main').getByText('E2E Detail Discount', { exact: true })).toBeVisible();
    await expect(page.getByRole('main').getByText('₹600', { exact: true }).first()).toBeVisible();
    await expect.poll(() => observed.operations.filter(event => event.operation === 'merge').map(event => event.status))
      .toEqual([200]);
    expect(loginOperations()).toEqual([401, 200]);
    await open(page, '/account');
    await expect(page.getByText('Welcome back, Detail', { exact: false }).first()).toBeVisible();
  });
});

test.describe('synthetic coupon interaction', () => {
  test.use({ detailCartOptions: { ...syntheticCart, acceptanceInteraction: 'coupon' } });

  test('coupon rejects invalid and expired codes, updates confirmed totals and can be removed', async ({ page, catalogueSafety }) => {
    const observed = catalogueSafety.detailCart!;
    await open(page, '/cart');
    const main = page.getByRole('main');
    const code = main.getByRole('textbox', { name: 'Coupon code' });
    const apply = main.getByRole('button', { name: 'Apply', exact: true });
    const total = main.locator('dt').filter({ hasText: 'Total before shipping' }).locator('..').locator('dd');
    await expect(total).toHaveText('₹600');
    for (const [rejected, message] of [
      ['INVALID', 'This coupon code is invalid.'],
      ['EXPIRED', 'This coupon has expired.'],
    ]) {
      await code.fill(rejected);
      await apply.click();
      await expect(page.getByText(message, { exact: true }).first()).toBeVisible();
      await expect(total).toHaveText('₹600');
    }
    await code.fill('hotlap100');
    await apply.click();
    const couponStatuses = () => observed.operations.filter(event => event.operation === 'coupon-add').map(event => event.status);
    try {
      await expect.poll(couponStatuses).toEqual([400, 400, 200]);
      await expect(main.getByRole('button', { name: 'Applying...' })).toBeDisabled();
      await expect(code).toBeDisabled();
      await expect(total).toHaveText('₹600');
    } finally {
      observed.releaseOperation('coupon-add');
    }
    await expect(total).toHaveText('₹500');
    await expect(main.getByText('-₹100', { exact: true }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Cart with 2 items', exact: true }).click();
    const drawer = page.getByRole('dialog', { name: 'Your Cart' });
    await expect(drawer.getByText('HOTLAP100', { exact: true })).toBeVisible();
    await expect(drawer.getByText('₹600', { exact: true }).first()).toBeVisible();
    await expect(drawer.getByText('-₹100', { exact: true })).toBeVisible();
    await drawer.getByRole('link', { name: 'Checkout', exact: true }).click();
    await expect(page).toHaveURL(/\/checkout$/);
    await expect(main.getByText('HOTLAP100', { exact: true }).first()).toBeVisible();
    await expect(main.getByText('-₹100', { exact: true }).first()).toBeVisible();
    await page.goBack();
    await expect(total).toHaveText('₹500');
    await main.getByRole('button', { name: 'Remove coupon HOTLAP100' }).click();
    await expect(total).toHaveText('₹600');
    await expect(code).toBeVisible();
    expect(couponStatuses()).toEqual([400, 400, 200]);
  });
});

function initializeMetrics() {
  const result = { lcp: 0, shifts: [] as { at: number; value: number }[], longTasks: [] as number[] };
  Object.assign(window, { acceptanceMetrics: result });
  for (const type of ['largest-contentful-paint', 'layout-shift', 'longtask']) {
    if (!PerformanceObserver.supportedEntryTypes.includes(type)) continue;
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        if (type === 'largest-contentful-paint') result.lcp = entry.startTime;
        if (type === 'layout-shift') {
          const shift = entry as PerformanceEntry & { value: number; hadRecentInput: boolean };
          if (!shift.hadRecentInput) result.shifts.push({ at: shift.startTime, value: shift.value });
        }
        if (type === 'longtask') result.longTasks.push(entry.duration);
      }
    }).observe({ type, buffered: true });
  }
}

async function measure(page: Page) {
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  return page.evaluate(() => {
    const { lcp, shifts, longTasks } = (window as unknown as {
      acceptanceMetrics: { lcp: number; shifts: { at: number; value: number }[]; longTasks: number[] };
    }).acceptanceMetrics;
    let cls = 0;
    let sessionStart = -Infinity;
    let previous = -Infinity;
    let sessionValue = 0;
    for (const shift of shifts) {
      if (shift.at - previous >= 1000 || shift.at - sessionStart >= 5000) {
        sessionStart = shift.at;
        sessionValue = 0;
      }
      sessionValue += shift.value;
      previous = shift.at;
      cls = Math.max(cls, sessionValue);
    }
    const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
    const resources = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
    const bytes = (items: PerformanceResourceTiming[]) => items.reduce((sum, item) => sum + item.transferSize, 0);
    return {
      lcp, cls, responseStart: navigation.responseStart, responseEnd: navigation.responseEnd,
      requests: resources.length + 1,
      imageBytes: bytes(resources.filter(item => item.initiatorType === 'img' || new URL(item.name).pathname.startsWith('/_next/image'))),
      jsBytes: bytes(resources.filter(item => new URL(item.name).pathname.endsWith('.js'))),
      longTasks: longTasks.length, longTaskMs: longTasks.reduce((sum, task) => sum + task, 0),
    };
  });
}

test.describe('production laboratory sampling', () => {
  test.use({ detailCartOptions: syntheticCart });
  for (const route of ['/', '/products', detail, '/cart', '/checkout']) {
    test(`measures cold then repeated production navigation for ${route}`, async ({ page }, info) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.addInitScript(initializeMetrics);
      const readings = [];
      for (const run of ['fresh-context', 'repeat-1', 'repeat-2']) {
        await open(page, route);
        if (route === '/checkout') await expect(page.getByText('Order Summary', { exact: true })).toBeVisible();
        if (route === '/cart') await expect(page.getByRole('link', { name: 'Proceed to Checkout' })).toBeVisible();
        readings.push({ run, ...await measure(page) });
      }
      await info.attach('production-lab', { body: JSON.stringify({ route, readings }, null, 2), contentType: 'application/json' });
      expect(readings.every(reading => reading.responseStart > 0 && reading.jsBytes >= 0)).toBe(true);
    });
  }
});

test.describe('operator MFA presentation', () => {
  test.use({ detailCartOptions: { ...syntheticCart, acceptanceAccount: true } });
  test('operator passkey verification refreshes the browser session', async ({ page }) => {
    const api = `${detailApiOrigin}/api/v1`;
    const origin = detailStorefrontOrigin;
    const session = createDetailCart({ authenticated: true }).auth().body;
    if (!("accessToken" in session)) throw new Error('Expected an authenticated fixture');
    const { accessToken } = session;
    const headers = {
      'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true',
      'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,POST',
    };
    let verified = false;
    let refreshes = 0;
    const id = 'AQID';
    const challengeId = '00000000-0000-4000-8000-000000000722';
    await page.addInitScript(() => {
      Object.defineProperty(navigator.credentials, 'get', { value: async () => ({
        id: 'AQID', rawId: Uint8Array.of(1, 2, 3).buffer, type: 'public-key',
        getClientExtensionResults: () => ({}),
        response: {
          authenticatorData: Uint8Array.of(1).buffer,
          clientDataJSON: Uint8Array.of(2).buffer,
          signature: Uint8Array.of(3).buffer,
        },
      }) });
    });
    await page.route(`${api}/auth/refresh`, async route => {
      expect(route.request().method()).toBe('POST');
      refreshes++;
      await route.fulfill({ headers, json: {
        accessToken, user: {
          id: '00000000-0000-4000-8000-000000000723', email: 'operator@example.invalid',
          firstName: 'Synthetic', lastName: 'Operator', role: 'STAFF', phone: null,
          emailVerifiedAt: '2026-01-01T00:00:00Z', createdAt: '2026-01-01T00:00:00Z',
        },
      } });
    });
    await page.route(url => url.origin === new URL(api).origin &&
      ['/api/v1/admin/mfa', '/api/v1/admin/mfa/options', '/api/v1/admin/mfa/finish'].includes(url.pathname), async route => {
      const request = route.request();
      if (request.method() === 'OPTIONS') {
        await route.fulfill({ status: 204, headers });
        return;
      }
      expect(request.resourceType()).toBe('fetch');
      expect(request.headers().authorization).toBe(`Bearer ${accessToken}`);
      if (request.method() === 'GET' && request.url() === `${api}/admin/mfa`) {
        await route.fulfill({ headers, json: { credentials: [{ id, createdAt: '2026-01-01T00:00:00Z' }], verified, grant: null } });
      } else if (request.method() === 'POST' && request.url() === `${api}/admin/mfa/options`) {
        expect(request.postDataJSON()).toEqual({ purpose: 'VERIFY' });
        await route.fulfill({ headers, json: { challengeId, options: {
          challenge: 'AQIDBA', rpId: '127.0.0.1', userVerification: 'required', allowCredentials: [{ id, type: 'public-key' }],
        } } });
      } else {
        expect(request.method()).toBe('POST');
        expect(request.url()).toBe(`${api}/admin/mfa/finish`);
        expect(request.postDataJSON()).toMatchObject({ challengeId, credential: { id, type: 'public-key', response: { signature: 'Aw' } } });
        expect(verified).toBe(false);
        verified = true;
        await route.fulfill({ headers, json: { verified: true } });
      }
    });
    await open(page, '/account/operator-security');
    await expect(page.getByRole('link', { name: 'Operator security' })).toHaveAttribute('aria-current', 'page');
    await page.getByRole('button', { name: 'Verify with a passkey' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'This session is verified for operator access.' })).toBeVisible();
    expect(refreshes).toBe(2);
  });
});
