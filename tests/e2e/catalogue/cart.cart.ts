import type { Locator, Page } from '@playwright/test';
import { measureOverflow } from '../helpers/overflow';
import { test, expect } from './catalogue-test';

const discount = 'E2E Detail Discount';
const low = 'E2E Detail Low Stock';
const out = 'E2E Detail Sold Out';
const discountId = '00000000-0000-4000-8000-000000000701';
const lowId = '00000000-0000-4000-8000-000000000702';
const outId = '00000000-0000-4000-8000-000000000703';
const items = [{ productId: discountId, quantity: 2 }, { productId: lowId, quantity: 1 }];
test.use({ detailCartOptions: { cartRegression: { items } } });
test.describe.configure({ timeout: 60_000 });

function headerCart(page: Page, count: number) {
  return page.getByRole('button', { name: `Cart with ${count} items`, exact: true });
}

function drawer(page: Page) {
  return page.getByRole('dialog', { name: 'Your Cart', exact: true });
}

function line(scope: Locator, name: string) {
  return scope.getByRole('article').filter({ hasText: name });
}

function quantity(scope: Locator, name: string, value: number) {
  return scope.getByLabel(`${name} quantity ${value}`, { exact: true });
}

function adjust(scope: Locator, direction: 'Increase' | 'Decrease', name = discount) {
  return scope.getByRole('button', { name: `${direction} ${name} quantity`, exact: true });
}

function remove(scope: Locator, name = discount) {
  return scope.getByRole('button', { name: `Remove ${name} from cart`, exact: true });
}

async function cartPage(page: Page) {
  await page.goto('/cart');
  return page.getByRole('main');
}

test('drawer shares confirmed quantities, pricing and removal with the header and full cart', async ({ page, catalogueSafety }) => {
  const main = await cartPage(page);
  await headerCart(page, 3).click();
  const panel = drawer(page);
  await expect(panel.getByRole('img', { name: 'Fictional primary angle' })).toBeVisible();
  await expect(line(panel, discount)).toContainText('₹300 each');
  await expect(line(panel, discount)).toContainText('₹600');
  await expect(panel.getByText('₹800', { exact: true })).toBeVisible();
  await adjust(panel, 'Increase').click();
  await expect(quantity(panel, discount, 3)).toBeVisible();
  await expect(panel.getByText('₹1,100', { exact: true })).toBeVisible();
  await adjust(panel, 'Decrease').click();
  await expect(quantity(panel, discount, 2)).toBeVisible();
  await remove(panel, low).click();
  await expect(line(panel, low)).toHaveCount(0);
  await panel.getByRole('link', { name: 'View Cart' }).click();
  await expect(panel).toBeHidden();
  await expect(headerCart(page, 2)).toBeVisible();
  await expect(quantity(main, discount, 2)).toBeVisible();
  expect(catalogueSafety.detailCart?.operations.filter(entry => entry.operation !== 'cart')).toEqual([
    { operation: 'update', productId: discountId, quantity: 3, status: 200 },
    { operation: 'update', productId: discountId, quantity: 2, status: 200 },
    { operation: 'remove', productId: lowId, status: 200 },
  ]);
});

test('drawer traps document focus, closes on Escape and restores the header opener and scroll', async ({ page }) => {
  await cartPage(page);
  const opener = headerCart(page, 3);
  await opener.press('Enter');
  const panel = drawer(page);
  await expect(panel.getByRole('button', { name: 'Close cart drawer' })).toBeFocused();
  await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe('hidden');
  for (const key of ['Tab', 'Shift+Tab', 'Shift+Tab']) {
    await page.keyboard.press(key);
    const focus = await panel.evaluate(node => ({
      inside: node.contains(document.activeElement),
      browserChrome: !document.hasFocus() && document.activeElement === document.body,
    }));
    if (focus.browserChrome) await page.keyboard.press(key);
    else expect(focus.inside).toBe(true);
    await expect.poll(() => panel.evaluate(node => node.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(opener).toBeFocused();
  await expect.poll(() => page.evaluate(() => document.body.style.overflow)).not.toBe('hidden');
});

test('cart page displays independent line totals and clears through confirmation', async ({ page }) => {
  const main = await cartPage(page);
  await expect(line(main, discount)).toContainText('Unit price ₹300');
  await expect(line(main, discount)).toContainText('₹600');
  await expect(line(main, low)).toContainText('Unit price ₹200');
  await expect(main).toContainText('Calculated at checkout');
  await expect(main).toContainText('₹800');
  const clear = main.getByRole('button', { name: 'Clear Cart', exact: true });
  await clear.click();
  const confirmation = page.getByRole('dialog', { name: 'Clear your cart?' });
  await expect(confirmation.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(clear).toBeFocused();
  await clear.click();
  await confirmation.getByRole('button', { name: 'Clear All' }).click();
  await expect(confirmation).toBeHidden();
  await expect(main.getByRole('heading', { name: 'Your cart is empty' })).toBeVisible();
  await expect(main.getByRole('link', { name: 'Proceed to Checkout' })).toHaveCount(0);
});

test.describe('empty cart', () => {
  test.use({ detailCartOptions: { cartRegression: {} } });
  test('shows an empty drawer and navigates via Continue Shopping', async ({ page }) => {
    const main = await cartPage(page);
    await expect(main.getByRole('heading', { name: 'Your cart is empty' })).toBeVisible();
    await headerCart(page, 0).click();
    const panel = drawer(page);
    await expect(panel.getByText('Your cart is empty.')).toBeVisible();
    await expect(panel.getByRole('link', { name: 'Checkout', exact: true })).toHaveCount(0);
    await Promise.all([
      page.waitForURL('**/products'),
      panel.getByRole('link', { name: 'Continue Shopping' }).click(),
    ]);
    await expect(panel).toBeHidden();
  });
});

test.describe('changed stock', () => {
  test.use({ detailCartOptions: { cartRegression: { items: [
    { productId: discountId, quantity: 99 },
    { productId: lowId, quantity: 3, stock: 2 },
    { productId: outId, quantity: 1 },
  ] } } });
  test('blocks checkout until stock is reconciled and respects the absolute API limit', async ({ page }) => {
    const main = await cartPage(page);
    await expect(adjust(main, 'Increase')).toBeDisabled();
    await expect(main.getByRole('button', { name: 'Proceed to Checkout' })).toBeDisabled();
    await expect(line(main, out)).toContainText('currently out of stock');
    await expect(line(main, low)).toContainText('Only 2 units');
    await line(main, low).getByRole('button', { name: 'Adjust to 2' }).click();
    await expect(quantity(main, low, 2)).toBeVisible();
    await expect(adjust(main, 'Increase', low)).toBeDisabled();
    await expect(main.getByRole('button', { name: 'Proceed to Checkout' })).toBeDisabled();
    await remove(main, out).click();
    await expect(main.getByRole('link', { name: 'Proceed to Checkout' })).toHaveAttribute('href', '/checkout');
  });
});

test.describe('overlapping writes', () => {
  test.use({ detailCartOptions: { cartRegression: { items, holdUpdates: true } } });
  test('holds confirmed totals during overlap and reconciles after reversed response order', async ({ page, catalogueSafety }) => {
    const main = await cartPage(page);
    const cart = catalogueSafety.detailCart!;
    await adjust(main, 'Increase').click();
    await expect.poll(() => cart.operations.filter(entry => entry.operation === 'update')).toHaveLength(1);
    await expect(adjust(main, 'Increase')).toBeDisabled();
    await expect(adjust(main, 'Decrease')).toBeDisabled();
    await expect(remove(main)).toBeDisabled();
    await page.keyboard.press('Enter');
    await adjust(main, 'Increase', low).click();
    await expect.poll(() => cart.operations.filter(entry => entry.operation === 'update').map(entry => [entry.productId, entry.quantity]))
      .toEqual([[discountId, 3], [lowId, 2]]);
    const accepted = page.waitForResponse(response =>
      response.request().method() === 'PATCH' && response.url().endsWith(lowId));
    cart.releaseOperation(lowId);
    expect((await accepted).status()).toBe(200);
    await expect(quantity(main, low, 1)).toBeVisible();
    await expect(adjust(main, 'Increase', low)).toBeDisabled();
    await expect(quantity(main, discount, 2)).toBeVisible();
    cart.releaseOperation(discountId);
    await expect(quantity(main, discount, 3)).toBeVisible();
    await expect(quantity(main, low, 2)).toBeVisible();
    await expect(headerCart(page, 5)).toBeVisible();
    await expect(main).toContainText('₹1,300');
    expect(cart.operations.filter(entry => entry.operation === 'cart')).toHaveLength(2);
  });
});

for (const operation of ['update', 'remove'] as const) {
  test.describe(`rejected ${operation}`, () => {
    test.use({ detailCartOptions: { cartRegression: { items, rejectedOperation: operation } } });
    test('reports the error and preserves the confirmed item, total and count', async ({ page, catalogueSafety }) => {
      const main = await cartPage(page);
      const action = operation === 'update' ? adjust(main, 'Increase') : remove(main);
      await action.click();
      const message = operation === 'update' ? 'Synthetic stock limit reached.' : 'Synthetic removal rejected.';
      await expect(page.getByText(message, { exact: true })).toBeVisible();
      await expect(quantity(main, discount, 2)).toBeVisible();
      await expect(main).toContainText('₹800');
      await expect(headerCart(page, 3)).toBeVisible();
      await expect(action).toBeEnabled();
      expect(catalogueSafety.detailCart?.operations.filter(entry => entry.operation === operation)).toHaveLength(1);
    });
  });
}

test('guest cart persists through checkout sign-in handoff, Back and reload', async ({ page, catalogueSafety }) => {
  const main = await cartPage(page);
  await adjust(main, 'Increase').click();
  await expect(headerCart(page, 4)).toBeVisible();
  await Promise.all([
    page.waitForURL('**/checkout'),
    main.getByRole('link', { name: 'Proceed to Checkout' }).click(),
  ]);
  await expect(page.getByRole('heading', { name: 'Sign in to checkout' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign In', exact: true }).last()).toHaveAttribute('href', '/login?next=%2Fcheckout');
  await page.goBack();
  await expect(quantity(main, discount, 3)).toBeVisible();
  await page.reload();
  await expect(headerCart(page, 4)).toBeVisible();
  expect(catalogueSafety.detailCart?.operations.filter(entry => entry.operation === 'cart').at(-1))
    .toMatchObject({ guestTokenPresent: true });
  await expect(quantity(main, discount, 3)).toBeVisible();
});

test.describe('authenticated checkout', () => {
  test.use({ detailCartOptions: { authenticated: true, cartRegression: { items } } });
  test('shows accepted cart items and totals at checkout via the drawer', async ({ page }) => {
    await cartPage(page);
    await headerCart(page, 3).click();
    await drawer(page).getByRole('link', { name: 'Checkout', exact: true }).click();
    await expect(page).toHaveURL('http://127.0.0.1:3100/checkout');
    const main = page.getByRole('main');
    await expect(main.getByText('Order Summary', { exact: true })).toBeVisible();
    await expect(main.getByText(discount, { exact: true })).toBeVisible();
    await expect(main.getByText(low, { exact: true })).toBeVisible();
    await expect(main.getByText('₹800', { exact: true })).toBeVisible();
    await expect(main.getByText('₹999', { exact: true })).toBeVisible();
  });
});

test.describe('expired session', () => {
  test.use({ detailCartOptions: { authenticated: true, cartRegression: { items, expireOnUpdate: true } } });
  test('preserves confirmed cart and returns checkout to sign-in', async ({ page }) => {
    const main = await cartPage(page);
    await adjust(main, 'Increase').click();
    await expect(page.getByText('A valid refresh session is required.', { exact: true })).toBeVisible();
    await expect(quantity(main, discount, 2)).toBeVisible();
    await main.getByRole('link', { name: 'Proceed to Checkout' }).click();
    await expect(page.getByRole('heading', { name: 'Sign in to checkout' })).toBeVisible();
  });
});

test.describe('load failure and recovery', () => {
  test.use({ detailCartOptions: { cartRegression: { items, failFirstRead: true, holdFirstRead: true } } });
  test('shows loading, identifies the failed fetch and retries without discarding items', async ({ page, catalogueSafety }) => {
    const main = await cartPage(page);
    await expect(main.getByRole('status').filter({ hasText: 'Loading your cart' })).toBeVisible();
    catalogueSafety.detailCart?.releaseOperation('cart');
    await expect(main.getByRole('heading', { name: "We couldn't load your cart." })).toBeVisible();
    await main.getByRole('button', { name: 'Try Again' }).click();
    await expect(headerCart(page, 3)).toBeVisible();
    await expect(quantity(main, discount, 2)).toBeVisible();
  });
});

for (const width of [375, 390, 430, 768, 1024, 1440]) {
  test(`cart and drawer fit at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const main = await cartPage(page);
    await expect(adjust(main, 'Increase')).toBeEnabled();
    await expect(main.getByRole('link', { name: 'Proceed to Checkout' })).toBeVisible();
    await expect.poll(async () => (await page.evaluate(measureOverflow)).overflowingElements).toEqual([]);
    if (width < 768) {
      await page.getByRole('button', { name: 'Open navigation menu' }).click();
      await page.getByRole('button', { name: 'Open cart with 3 items', exact: true }).click();
    } else await headerCart(page, 3).click();
    const panel = drawer(page);
    await expect(panel.getByRole('link', { name: 'Checkout', exact: true })).toBeInViewport();
    await expect(remove(panel)).toBeVisible();
    await expect.poll(async () => (await page.evaluate(measureOverflow)).overflowingElements).toEqual([]);
  });
}
