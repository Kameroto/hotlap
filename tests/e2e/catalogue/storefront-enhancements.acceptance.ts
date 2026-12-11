import type { Locator, Page } from '@playwright/test';
import { detailProducts } from '../fixtures/catalogue-detail-data';
import { measureOverflow } from '../helpers/overflow';
import { expect, test } from './catalogue-test';

const [discount, low, soldOut] = detailProducts;
const announcements = ['Free Shipping Above ₹5,000', 'COD Available', 'Dispatch in 24 Hrs'];

function card(page: Page, name: string) {
  return page.getByRole('article').filter({ has: page.getByRole('heading', { name, exact: true }) });
}

function quantity(scope: Locator, name: string, value: number) {
  return scope.getByRole('status', { name: `${name} quantity ${value}`, exact: true });
}

function adjust(scope: Locator, direction: 'Increase' | 'Decrease', name: string) {
  return scope.getByRole('button', { name: `${direction} ${name} quantity`, exact: true });
}

function promotions(page: Page) {
  return page.getByRole('region', { name: 'Homepage promotions' });
}

test.describe('guest storefront cart', () => {
  test.use({ detailCartOptions: { cartRegression: { holdUpdates: true } } });

  test('adds, serializes updates and shares quantity and zero removal across storefront routes', async ({ page, catalogueSafety }) => {
    await page.goto('/');
    const home = card(page, discount.name);
    const add = home.getByRole('button', { name: `Add ${discount.name} to cart` });
    await expect(add).toHaveText('Add to Cart');
    await add.click();
    await expect(quantity(home, discount.name, 1)).toBeVisible();
    await adjust(home, 'Increase', discount.name).click();
    const cart = catalogueSafety.detailCart!;
    await expect.poll(() => cart.operations.filter(operation => operation.operation === 'update').length).toBe(1);
    await expect(adjust(home, 'Increase', discount.name)).toBeDisabled();
    await expect(adjust(home, 'Decrease', discount.name)).toBeDisabled();
    await expect(quantity(home, discount.name, 1)).toBeVisible();
    cart.releaseOperation(discount.id);
    await expect(quantity(home, discount.name, 2)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cart with 2 items' })).toBeVisible();

    await page.getByRole('link', { name: 'Explore the catalogue' }).click();
    const listing = card(page, discount.name);
    await expect(quantity(listing, discount.name, 2)).toBeVisible();
    await adjust(listing, 'Decrease', discount.name).click();
    await expect(quantity(listing, discount.name, 1)).toBeVisible();
    await adjust(listing, 'Decrease', discount.name).click();
    await expect(listing.getByRole('button', { name: `Add ${discount.name} to cart` })).toHaveText('Add to Cart');
    await expect(page.getByRole('button', { name: 'Cart with 0 items' })).toBeVisible();
    expect(cart.additions).toEqual([{ productId: discount.id, quantity: 1 }]);
    expect(cart.operations.filter(operation => operation.operation !== 'cart')).toEqual([
      { operation: 'update', productId: discount.id, quantity: 2, status: 200 },
      { operation: 'update', productId: discount.id, quantity: 1, status: 200 },
      { operation: 'remove', productId: discount.id, status: 200 },
    ]);
  });
});

test.describe('authenticated storefront cart', () => {
  test.use({ detailCartOptions: { authenticated: true, cartRegression: {
    items: [{ productId: low.id, quantity: 2, stock: 2 }, { productId: discount.id, quantity: 1 }],
    rejectedOperation: 'update',
  } } });

  test('respects current cart stock and reconciles a failed update before allowing removal', async ({ page, catalogueSafety }) => {
    await page.goto('/products');
    const limited = card(page, low.name);
    await expect(quantity(limited, low.name, 2)).toBeVisible();
    await expect(adjust(limited, 'Increase', low.name)).toBeDisabled();
    const listing = card(page, discount.name);
    await adjust(listing, 'Increase', discount.name).click();
    await expect(page.getByText('Synthetic stock limit reached.')).toBeVisible();
    await expect(quantity(listing, discount.name, 1)).toBeVisible();
    const cart = catalogueSafety.detailCart!;
    await expect.poll(() => cart.operations.filter(operation => operation.operation === 'cart').length).toBe(2);
    await adjust(listing, 'Decrease', discount.name).click();
    await expect(listing.getByRole('button', { name: `Add ${discount.name} to cart` })).toBeEnabled();
    expect(cart.operations.filter(operation => operation.operation !== 'cart')).toEqual([
      { operation: 'update', productId: discount.id, quantity: 2, status: 409 },
      { operation: 'remove', productId: discount.id, status: 200 },
    ]);
  });
});

test.describe('promotions and availability', () => {
  test.use({ detailCartOptions: { cartRegression: {} } });

  test('fills the viewport with a cinematic image and centres the controls', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    const hero = promotions(page);
    const background = hero.getByRole('img', { name: 'Illustrative motorsport circuit at dusk' });
    await expect(background).toHaveCSS('object-fit', 'cover');
    await expect.poll(() => background.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    const heroBox = (await hero.boundingBox())!;
    const imageBox = (await background.boundingBox())!;
    const previous = (await hero.getByRole('button', { name: 'Previous promotion' }).boundingBox())!;
    const next = (await hero.getByRole('button', { name: 'Next promotion' }).boundingBox())!;
    const dots = (await hero.getByRole('group', { name: 'Choose a promotion' }).boundingBox())!;
    const middle = heroBox.y + heroBox.height / 2;
    expect(heroBox.x).toBe(0);
    expect(heroBox.width).toBe(await page.evaluate(() => document.documentElement.clientWidth));
    expect(heroBox.width / heroBox.height).toBeCloseTo(2.4, 1);
    expect(imageBox).toEqual(heroBox);
    expect(previous.x).toBeLessThan(24);
    expect(heroBox.width - next.x - next.width).toBeLessThan(24);
    expect(previous.y + previous.height / 2).toBeCloseTo(middle, 0);
    expect(next.y + next.height / 2).toBeCloseTo(middle, 0);
    expect(dots.x + dots.width / 2).toBeCloseTo(heroBox.width / 2, 0);
    expect(heroBox.y + heroBox.height - dots.y - dots.height).toBeLessThan(24);
    await expect(hero.getByRole('button', { name: /promotion autoplay/ })).toHaveCount(0);
    await hero.getByRole('button', { name: 'Next promotion' }).click();
    await expect(hero.getByRole('group', { name: '2 of 4' })).toHaveCSS('animation-name', 'none');
    await expect(hero.getByText('Illustrative backdrop', { exact: true }).filter({ visible: true })).toBeVisible();
  });

  test('cycles after five seconds, pauses on request and focus, and supports arrows, keys and dots', async ({ page }) => {
    await page.goto('/');
    const hero = promotions(page);
    const current = hero.locator('[aria-current="true"]');
    const pause = hero.getByRole('button', { name: 'Pause promotion autoplay' });
    const resume = hero.getByRole('button', { name: 'Start promotion autoplay' });

    await expect(hero.locator('[aria-live]')).toHaveAttribute('aria-live', 'off');
    await pause.click();
    await page.mouse.move(0, 0);
    await expect(resume).toBeVisible();

    // Load and hydrate on the real clock, then restart the interval on a held clock.
    const time = Date.now();
    await page.clock.install({ time });
    await page.clock.pauseAt(time + 1000);
    await resume.press('Enter');
    await expect(hero.locator('[aria-live]')).toHaveAttribute('aria-live', 'off');
    await expect(current).toHaveAccessibleName(/Show promotion 1 of 4/);
    await page.clock.runFor(4999);
    await expect(current).toHaveAccessibleName(/Show promotion 1 of 4/);
    await page.clock.runFor(1);
    await expect(current).toHaveAccessibleName(/Show promotion 2 of 4/);
    await expect(hero.getByRole('group', { name: '2 of 4' })).toHaveCSS('animation-duration', '0.6s');

    await pause.press('Enter');
    await expect(resume).toBeVisible();
    await page.clock.runFor(5000);
    await expect(current).toHaveAccessibleName(/Show promotion 2 of 4/);
    await resume.press('Enter');

    const next = hero.getByRole('button', { name: 'Next promotion' });
    await next.focus();
    await expect(resume).toBeVisible();
    await page.clock.runFor(5000);
    await expect(current).toHaveAccessibleName(/Show promotion 2 of 4/);
    await next.press('ArrowLeft');
    await expect(current).toHaveAccessibleName(/Show promotion 1 of 4/);
    await hero.getByRole('button', { name: 'Previous promotion' }).press('Enter');
    await expect(current).toHaveAccessibleName(/Show promotion 4 of 4/);
    const featured = hero.getByRole('button', { name: new RegExp(`: ${discount.name}$`) });
    await featured.press('Enter');
    await expect(featured).toHaveAttribute('aria-current', 'true');
    await expect(hero.getByRole('link', { name: 'Shop Now' })).toHaveAttribute('href', `/products/${discount.slug}`);
    const selected = hero.getByRole('group', { name: '1 of 4', exact: true });
    await expect(selected.getByRole('heading', { name: discount.name })).toBeVisible();
    await expect(selected.getByText('E2E Detail Brand', { exact: false })).toBeVisible();
    await expect(selected.getByText('₹300', { exact: true })).toBeVisible();
    await expect(selected.getByText('₹450', { exact: true })).toBeVisible();
    await expect(hero.getByRole('button', { name: new RegExp(`: ${soldOut.name}$`) })).toHaveCount(0);
    await expect(hero.getByRole('link', { name: 'Shop Now' })).toHaveCount(1);
    await expect(hero.locator('[inert]')).toHaveCount(3);
  });

  test('exposes each announcement once, pauses by keyboard and shows static messages with reduced motion', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 820 });
    await page.goto('/');
    const banner = page.getByRole('region', { name: 'Store announcements' });
    const shipping = banner.getByRole('link');
    const pause = banner.getByRole('button', { name: 'Pause announcements' });
    const animationCount = () => shipping.evaluate(node => node.getAnimations({ subtree: true }).length);
    await expect(shipping).toHaveAttribute('href', '/shipping');
    await expect(shipping).toHaveAccessibleName(announcements.join(' '));
    await expect.poll(animationCount).toBe(1);
    const track = await shipping.evaluate(node => {
      const animation = node.getAnimations({ subtree: true })[0];
      const effect = animation.effect as KeyframeEffect;
      const groups = [...effect.target!.children].map(group => group.getBoundingClientRect().width);
      return { groups, end: effect.getKeyframes().at(-1)?.transform, iterations: effect.getTiming().iterations };
    });
    expect(track.groups).toHaveLength(2);
    expect(track.groups[0]).toBe(track.groups[1]);
    expect(track.end).toContain('-50%');
    expect(track.iterations).toBe(Infinity);
    const height = await banner.evaluate(node => node.getBoundingClientRect().height);
    await pause.press('Enter');
    await expect(banner.getByRole('button', { name: 'Resume announcements' })).toBeFocused();
    await expect.poll(animationCount).toBe(0);
    await expect.poll(() => banner.evaluate(node => node.getBoundingClientRect().height)).toBe(height);
    await banner.getByRole('button', { name: 'Resume announcements' }).press('Space');
    await expect.poll(animationCount).toBe(1);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(pause).toHaveCount(0);
    await expect.poll(animationCount).toBe(0);
    for (const message of announcements) {
      const item = banner.getByText(message, { exact: true }).filter({ visible: true });
      await expect(item).toBeVisible();
      expect(await item.evaluate(node => {
        const box = node.getBoundingClientRect();
        const link = node.closest('a')!.getBoundingClientRect();
        return box.left >= link.left && box.right <= link.right && box.top >= link.top && box.bottom <= link.bottom;
      })).toBe(true);
    }
    await expect(promotions(page).getByRole('button', { name: /promotion autoplay/ })).toHaveCount(0);
  });

  test('keeps sold-out catalogue details and wishlist available and disables purchase', async ({ page, catalogueSafety }) => {
    await page.goto('/products');
    const listing = card(page, soldOut.name);
    await expect(listing.getByText('Sold Out', { exact: true })).toBeVisible();
    await expect(listing.getByRole('img', { name: soldOut.name, exact: true })).toHaveCSS('filter', 'grayscale(1)');
    await expect(listing.getByRole('button', { name: `Add ${soldOut.name} to cart` })).toBeDisabled();
    await expect(listing.getByRole('button', { name: `Add ${soldOut.name} to wishlist` })).toBeEnabled();
    await expect(listing.getByRole('link', { name: `View ${soldOut.name}` })).toHaveAttribute('href', `/products/${soldOut.slug}`);
    expect(catalogueSafety.detailCart?.additions).toEqual([]);
  });

  test('keeps sold-out product details readable with a grayscale gallery', async ({ page, catalogueSafety }) => {
    await page.goto(`/products/${soldOut.slug}`);
    await expect(page.getByRole('heading', { name: soldOut.name, exact: true })).toBeVisible();
    await expect(page.getByText('Sold Out', { exact: true })).toBeVisible();
    await expect(page.getByRole('img', { name: soldOut.name, exact: true })).toHaveCSS('filter', 'grayscale(1)');
    await expect(page.getByRole('button', { name: `Add ${soldOut.name} to cart` }).first()).toBeDisabled();
    expect(catalogueSafety.detailCart?.additions).toEqual([]);
  });

  test('contains the homepage and catalogue at existing viewport widths', async ({ page }) => {
    test.setTimeout(60_000);
    for (const route of ['/', '/products']) {
      await page.goto(route);
      await page.evaluate(() => document.fonts.ready);
      for (const width of [320, 375, 390, 430, 768, 844, 1024, 1440, 1920]) {
        await page.setViewportSize({ width, height: width === 844 ? 390 : 900 });
        const root = await page.evaluate(() => ({
          scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth,
        }));
        expect(root.scroll, `${route} at ${width}px`).toBe(root.client);
        const overflow = await page.evaluate(measureOverflow);
        expect(overflow.overflowingElements, `${route} at ${width}px`).toEqual([]);
        expect(overflow.horizontalScrollers.filter(scroller => !scroller.isBeginnerGuide)).toEqual([]);
      }
    }
  });
});

test.describe('touch promotions', () => {
  test.use({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    detailCartOptions: { cartRegression: {} },
  });

  test('swipes in both directions with stable, contained mobile composition', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    const hero = promotions(page);
    const current = hero.locator('[aria-current="true"]');
    await expect(current).toHaveAccessibleName(/Show promotion 1 of 4/);
    await page.setViewportSize({ width: 320, height: 820 });
    await page.evaluate(() => document.fonts.ready);
    const before = (await hero.boundingBox())!;
    const arrow = (await hero.getByRole('button', { name: 'Previous promotion' }).boundingBox())!;
    expect(arrow.y + arrow.height / 2).toBeCloseTo(before.y + before.height / 2, 0);
    const image = await hero.getByRole('img').boundingBox();
    const y = Math.max(180, image!.y + 32);
    const session = await page.context().newCDPSession(page);
    try {
      for (const [start, end, slide] of [[290, 75, 2], [75, 290, 1]]) {
        await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: start, y }] });
        await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: (start + end) / 2, y }] });
        await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: end, y }] });
        await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await expect(current).toHaveAccessibleName(new RegExp(`Show promotion ${slide} of 4`));
        expect((await hero.boundingBox())?.height).toBe(before.height);
        const heading = (await hero.getByRole('heading', { level: 1 }).boundingBox())!;
        const cta = (await hero.getByRole('link', { name: 'Shop Now' }).boundingBox())!;
        const dots = (await hero.getByRole('group', { name: 'Choose a promotion' }).boundingBox())!;
        expect(heading.x).toBeGreaterThan(0);
        expect(heading.x + heading.width).toBeLessThanOrEqual(320);
        expect(cta.y + cta.height).toBeLessThan(dots.y);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
      }
    } finally {
      await session.detach();
    }
  });
});
