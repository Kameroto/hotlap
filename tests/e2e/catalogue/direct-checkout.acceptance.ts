import type { Locator, Page } from '@playwright/test';
import { detailProducts, detailSlug } from '../fixtures/catalogue-detail-data';
import { syntheticCheckoutAddress } from '../fixtures/detail-cart-mock';
import { measureOverflow } from '../helpers/overflow';
import { test, expect } from './catalogue-test';

const product = detailProducts[0];
const directUrl = `/checkout?buyNow=${detailSlug}`;
const authenticated = { authenticated: true, cartRegression: { items: [{ productId: product.id, quantity: 120 }] } };

function summary(page: Page) {
  return page.locator('aside').filter({ has: page.getByRole('heading', { name: 'Order Summary' }) });
}

function adjust(page: Page, direction: 'Increase' | 'Decrease') {
  return summary(page).getByRole('button', { name: `${direction} ${product.name} quantity` });
}

function quantity(page: Page, amount: number) {
  return summary(page).getByRole('status', { name: `${product.name} quantity ${amount}` });
}

function placeOrder(page: Page) {
  return summary(page).getByRole('button', { name: 'Place Order' });
}

async function confirmDelivery(page: Page) {
  const address = syntheticCheckoutAddress;
  await page.getByLabel('First name').fill('Detail');
  await page.getByLabel('Last name').fill('Fixture');
  await page.getByLabel('Mobile number').fill(address.phone);
  await page.getByLabel('Street address').fill(address.addressLine1);
  await page.getByLabel('City').fill(address.city);
  await page.getByLabel('State / Union Territory').selectOption(address.state);
  await page.getByLabel('PIN code').fill(address.postalCode);
  await page.getByRole('checkbox', { name: 'I confirm that my delivery and order details are correct.' }).check();
}

test.describe('shared detail cart controls', () => {
  test.use({ detailCartOptions: { cartRegression: { holdUpdates: true } } });

  test('uses a single visible stepper across layouts and removes the item at zero', async ({ page, catalogueSafety }) => {
    const product = 'E2E Detail Low Stock';
    const productId = '00000000-0000-4000-8000-000000000702';
    await page.goto('/products/e2e-detail-low');
    const panel = page.getByRole('region', { name: 'Product purchase' });
    const bar = page.getByRole('complementary', { name: 'Mobile purchase controls' });
    const add = (scope: Locator) => scope.getByRole('button', { name: `Add ${product} to cart` });
    await expect(panel.getByRole('textbox', { name: 'Quantity' })).toHaveCount(0);
    await add(panel).click();
    const groupName = `Cart quantity controls for ${product}`;
    const stepper = page.getByRole('group', { name: groupName });
    const increase = stepper.getByRole('button', { name: `Increase ${product} quantity` });
    const decrease = stepper.getByRole('button', { name: `Decrease ${product} quantity` });
    const quantity = (amount: number) => stepper.getByRole('status', { name: `${product} quantity ${amount}` });
    await expect(quantity(1)).toBeVisible();
    await increase.press('Enter');
    await expect(increase).toBeDisabled();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(bar.getByRole('group', { name: groupName })).toBeVisible();
    await expect(stepper).toHaveCount(1);
    expect((await page.evaluate(measureOverflow)).overflowingElements).toEqual([]);
    await expect(decrease).toBeDisabled();
    catalogueSafety.detailCart!.releaseOperation(productId);
    await expect(quantity(2)).toBeVisible();
    await increase.click();
    await expect(quantity(3)).toBeVisible();
    await expect(increase).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Cart with 3 items' })).toBeVisible();
    await decrease.click();
    await expect(quantity(2)).toBeVisible();
    await decrease.click();
    await expect(quantity(1)).toBeVisible();
    await decrease.click();
    await expect(add(bar)).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Cart with 0 items' })).toBeVisible();
    expect(catalogueSafety.detailCart?.additions).toEqual([{ productId, quantity: 1 }]);
    expect(catalogueSafety.detailCart?.operations.filter(entry => entry.operation !== 'cart').map(entry => entry.operation))
      .toEqual(['update', 'update', 'update', 'update', 'remove']);
  });
});

test.describe('direct quote and cart isolation', () => {
  test.use({ detailCartOptions: { ...authenticated, directCheckout: { failFirstQuote: true, holdQuantityChange: true } } });

  test('starts at one even with a full cart and reprices discounts and shipping across thresholds', async ({ page, catalogueSafety }) => {
    await page.goto(`/products/${detailSlug}`);
    await expect(page.getByRole('button', { name: 'Cart with 120 items' })).toBeVisible();
    const buy = page.getByRole('button', { name: `Buy ${product.name} now` });
    await expect(buy).toBeEnabled();
    await buy.click();
    await expect(page).toHaveURL(/checkout\?buyNow=e2e-detail-discount$/);
    await expect(summary(page).getByText('Synthetic quote temporarily unavailable.')).toBeVisible();
    await expect(placeOrder(page)).toBeDisabled();
    await summary(page).getByRole('button', { name: 'Refresh order summary' }).click();
    await expect(quantity(page, 1)).toBeVisible();
    await expect(adjust(page, 'Decrease')).toBeDisabled();
    await expect(summary(page).getByText('₹2,699', { exact: true })).toBeVisible();

    await summary(page).getByLabel('Coupon code').fill('hotlap100');
    await summary(page).getByRole('button', { name: 'Apply' }).click();
    await expect(summary(page).getByText(/Add ₹2,500 more/)).toBeVisible();
    await expect(placeOrder(page)).toBeDisabled();
    await adjust(page, 'Increase').press('Enter');
    const mock = catalogueSafety.detailCart!;
    await expect.poll(() => mock.quotes.at(-1)?.quantity).toBe(2);
    await expect(adjust(page, 'Increase')).toBeDisabled();
    await expect(placeOrder(page)).toBeDisabled();
    await expect(summary(page).getByText('₹2,699', { exact: true })).toHaveCount(0);
    mock.releaseOperation('direct-quote');
    await expect(quantity(page, 2)).toBeVisible();
    await expect(adjust(page, 'Increase')).toBeDisabled();
    await expect(summary(page).getByText('Free', { exact: true })).toBeVisible();
    await expect(summary(page).getByText('-₹100', { exact: true })).toBeVisible();
    await expect(summary(page).getByText('₹4,900', { exact: true })).toBeVisible();
    await page.getByText('Express Delivery', { exact: true }).click();
    await expect(page.getByRole('radio', { name: /Express Delivery/ })).toBeChecked();
    await expect(summary(page).getByText('₹5,399', { exact: true })).toBeVisible();
    await adjust(page, 'Decrease').click();
    await expect(quantity(page, 1)).toBeVisible();
    await expect(summary(page).getByText('₹2,999', { exact: true })).toBeVisible();
    await expect(placeOrder(page)).toBeDisabled();
    await summary(page).getByRole('button', { name: 'Remove coupon' }).click();
    await expect(placeOrder(page)).toBeEnabled();
    await page.setViewportSize({ width: 320, height: 820 });
    expect((await page.evaluate(measureOverflow)).overflowingElements).toEqual([]);
    await expect(page.getByRole('button', { name: 'Cart with 120 items' })).toBeVisible();
    expect(mock.operations.every(operation => operation.operation === 'cart')).toBe(true);
    expect(mock.additions).toEqual([]);
  });

  test('disables direct checkout for a sold-out product', async ({ page, catalogueSafety }) => {
    await page.goto('/checkout?buyNow=e2e-detail-soldout');
    await expect(summary(page).getByText('Synthetic quote temporarily unavailable.')).toBeVisible();
    await summary(page).getByRole('button', { name: 'Refresh order summary' }).click();
    await expect(summary(page).getByText('This product is sold out.')).toBeVisible();
    await expect(placeOrder(page)).toBeDisabled();
    expect(catalogueSafety.detailCart?.checkoutAttempts).toEqual([]);
  });
});

for (const stage of ['preflight', 'transaction'] as const) {
  test.describe(`stock changes during ${stage}`, () => {
    test.use({ detailCartOptions: { ...authenticated, directCheckout: { stockConflict: stage }, acceptanceCheckout: 'conflict' } });

    test('refreshes the stock and requires review when quantity can no longer be fulfilled', async ({ page, catalogueSafety }) => {
      await page.goto(directUrl);
      await adjust(page, 'Increase').click();
      await expect(quantity(page, 2)).toBeVisible();
      await confirmDelivery(page);
      await placeOrder(page).click();

      const mock = catalogueSafety.detailCart!;
      if (stage === 'preflight') {
        await expect(page.getByRole('alert').filter({ hasText: 'Stock or pricing changed.' })).toBeVisible();
        await expect(quantity(page, 1)).toBeVisible();
        expect(mock.checkoutAttempts).toEqual([]);
      } else {
        await expect(summary(page).getByText('This product is sold out.')).toBeVisible();
        await expect(placeOrder(page)).toBeDisabled();
        expect(mock.checkoutAttempts.map(attempt => [attempt.quantity, attempt.status])).toEqual([[2, 409]]);
      }
      await expect(adjust(page, 'Increase')).toBeDisabled();
      await expect(page.getByRole('button', { name: 'Cart with 120 items' })).toBeVisible();
      expect(await page.evaluate(() => Object.keys(sessionStorage).some(key => key.startsWith('hotlap-checkout-attempt:')))).toBe(false);
    });
  });
}

test.describe('uncertain direct checkout', () => {
  test.use({ detailCartOptions: { ...authenticated, directCheckout: {}, acceptanceCheckout: 'uncertain' } });

  test('locks the quoted purchase across reload and retries with the same key and quantity', async ({ page, catalogueSafety }) => {
    await page.goto(directUrl);
    await adjust(page, 'Increase').click();
    await expect(quantity(page, 2)).toBeVisible();
    await confirmDelivery(page);
    await placeOrder(page).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Unable to place your order.' })).toBeVisible();
    const mock = catalogueSafety.detailCart!;
    const original = mock.checkoutAttempts[0];
    const originalQuoteCount = mock.quotes.length;
    expect(original).toMatchObject({ status: 0, quantity: 2 });
    await expect(adjust(page, 'Decrease')).toBeDisabled();

    await page.reload();
    await expect(quantity(page, 2)).toBeVisible();
    await expect(adjust(page, 'Decrease')).toBeDisabled();
    await expect(summary(page).getByLabel('Coupon code')).toHaveCount(0);
    await confirmDelivery(page);
    await placeOrder(page).click();
    await expect(page.getByText('Order placed successfully', { exact: true })).toBeVisible();
    expect(mock.checkoutAttempts).toEqual([original, { ...original, status: 201 }]);
    expect(mock.quotes).toHaveLength(originalQuoteCount);
    await expect(page.getByRole('button', { name: 'Cart with 120 items' })).toBeVisible();
  });
});
