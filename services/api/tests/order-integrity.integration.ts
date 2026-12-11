// Run only against the dedicated PostgreSQL cluster described in docs/order-integrity.md.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { requireOrderTestDatabase } from "./order-test-database.js";

let prisma: typeof import("../src/lib/prisma.js").prisma;
let app: Awaited<ReturnType<typeof import("../src/app.js").buildApp>>;

before(async () => {
  await requireOrderTestDatabase();
  ({ prisma } = await import("../src/lib/prisma.js"));
  const { buildApp } = await import("../src/app.js");
  app = await buildApp();
});
after(async () => {
  try {
    await app?.close();
  } finally {
    await prisma?.$disconnect();
  }
});

const address = {
  recipientName: "Synthetic Customer", phone: "9000000000",
  addressLine1: "1 Synthetic Road", city: "Pune", state: "Maharashtra",
  postalCode: "411001", country: "India",
};
const checkout = {
  deliveryAddress: address,
  paymentMethod: "CASH_ON_DELIVERY" as const,
  shippingMethod: "STANDARD" as const,
};
type Checkout = Omit<Partial<typeof checkout>, "shippingMethod" | "paymentMethod"> & {
  paymentMethod?: string;
  shippingMethod?: "STANDARD" | "EXPRESS";
  addressId?: string;
  directPurchase?: { productId: string; quantity: number; variantId?: string; quoteToken?: string; couponCode?: string };
  cartQuoteToken?: string;
  notes?: string;
};

async function customer() {
  return prisma.user.create({
    data: {
      email: `${randomUUID()}@example.invalid`,
      passwordHash: "injection-test-only", firstName: "Synthetic", lastName: "Customer",
      sessions: { create: { tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 60_000) } },
    },
    include: { sessions: true },
  });
}

async function product(quantity: number) {
  const id = randomUUID();
  return prisma.product.create({
    data: {
      name: "Synthetic Product", slug: id, sku: id, brand: "Synthetic",
      shortDescription: "Synthetic fixture", description: "Synthetic fixture",
      price: 600, stockQuantity: quantity, status: "ACTIVE",
      category: { create: { name: "Synthetic category", slug: id } },
    },
  });
}

async function coupon() {
  return prisma.coupon.create({
    data: {
      code: `T${randomUUID().replaceAll("-", "").toUpperCase()}`,
      name: "Synthetic single redemption", discountType: "FIXED", discountValue: 100,
      usageLimit: 1,
    },
  });
}

async function cart(userId: string, productId: string, code?: string) {
  return prisma.cart.create({
    data: {
      userId, appliedCouponCode: code ?? null,
      items: { create: { productId, quantity: 1 } },
    },
  });
}

function post(user: Awaited<ReturnType<typeof customer>> | undefined, key: string, payload: Checkout) {
  return app.inject({
    method: "POST", url: "/api/v1/orders", payload,
    headers: {
      "idempotency-key": key,
      ...(user ? { authorization: `Bearer ${app.jwt.sign({
        sub: user.id, sid: user.sessions[0]!.id, email: user.email, role: user.role,
      })}` } : {}),
    },
  });
}

async function stock(id: string) {
  return (await prisma.product.findUniqueOrThrow({ where: { id } })).stockQuantity;
}

test("auth, saved-address ownership, COD and user-scoped keys", async () => {
  const [first, second, item] = await Promise.all([customer(), customer(), product(2)]);
  const saved = await prisma.address.create({ data: { ...address, userId: first.id } });
  const key = randomUUID();
  const directPurchase = { productId: item.id, quantity: 1 as const };
  const input = { ...checkout, directPurchase };
  assert.equal((await post(undefined, key, input)).statusCode, 401);
  const denied = await post(second, key, {
    addressId: saved.id, shippingMethod: "STANDARD", paymentMethod: "CASH_ON_DELIVERY", directPurchase,
  });
  assert.equal(denied.statusCode, 404);
  assert.equal(denied.json().code, "ADDRESS_NOT_FOUND");
  assert.equal((await post(first, "invalid", input)).json().code, "INVALID_IDEMPOTENCY_KEY");
  assert.equal((await post(first, key, { ...input, paymentMethod: "CARD" })).statusCode, 400);
  assert.equal(await stock(item.id), 2);
  assert.equal(await prisma.orderRequest.count({ where: { key } }), 0);
  const a = await post(first, key, input);
  const b = await post(second, key, input);
  assert.equal(a.statusCode, 201);
  assert.equal(b.statusCode, 201);
  assert.notEqual(a.json().order.id, b.json().order.id);
  const anotherUsersOrder = await app.inject({
    method: "GET", url: `/api/v1/orders/${a.json().order.id}`,
    headers: { authorization: `Bearer ${app.jwt.sign({
      sub: second.id, sid: second.sessions[0]!.id, email: second.email, role: second.role,
    })}` },
  });
  assert.equal(anotherUsersOrder.statusCode, 404);
  assert.equal(await stock(item.id), 0);
  assert.equal(await prisma.orderRequest.count({ where: { key } }), 2);
});

test("order-write failure rolls back stock, coupon, cart changes and the key", async () => {
  const [user, item, promo] = await Promise.all([customer(), product(1), coupon()]);
  const basket = await cart(user.id, item.id, promo.code);
  const key = randomUUID();
  const notes = "synthetic-force-order-rollback";
  // Fixed SQL in the verified disposable database. Reject the order insert
  // after the transaction has issued its guarded stock and coupon writes.
  await prisma.$executeRaw`
    ALTER TABLE "orders" ADD CONSTRAINT "order_integrity_test_failure"
    CHECK ("notes" IS DISTINCT FROM 'synthetic-force-order-rollback')
  `;
  try {
    for (const path of [{}, { directPurchase: { productId: item.id, quantity: 1 as const } }]) {
      const failed = await post(user, key, { ...checkout, ...path, notes });
      assert.equal(failed.statusCode, 500);
      assert.equal(await stock(item.id), 1);
      assert.equal((await prisma.coupon.findUniqueOrThrow({ where: { id: promo.id } })).usageCount, 0);
      assert.equal(await prisma.cartItem.count({ where: { cartId: basket.id } }), 1);
      assert.equal(await prisma.order.count({ where: { userId: user.id } }), 0);
      assert.equal(await prisma.orderRequest.count({ where: { userId: user.id, key } }), 0);
    }
  } finally {
    await prisma.$executeRaw`ALTER TABLE "orders" DROP CONSTRAINT "order_integrity_test_failure"`;
  }
  assert.equal((await post(user, key, checkout)).statusCode, 201);
});

test("cart and direct purchase contend safely for the same last unit", async () => {
  const [first, second, item] = await Promise.all([customer(), customer(), product(1)]);
  await cart(first.id, item.id);
  const results = await Promise.all([
    post(first, randomUUID(), checkout),
    post(second, randomUUID(), { ...checkout, directPurchase: { productId: item.id, quantity: 1 } }),
  ]);
  assert.deepEqual(results.map(result => result.statusCode).sort(), [201, 409]);
  assert.match(results.find(result => result.statusCode === 409)?.json().code,
    /^(INSUFFICIENT_STOCK|CHECKOUT_RETRY_REQUIRED)$/);
  assert.equal(await stock(item.id), 0);
  assert.equal(await prisma.orderItem.count({ where: { productId: item.id } }), 1);
});

test("two carts contend for the last coupon redemption without extra stock deductions", async () => {
  const [first, second, a, b, promo] = await Promise.all([
    customer(), customer(), product(1), product(1), coupon(),
  ]);
  const baskets = await Promise.all([cart(first.id, a.id, promo.code), cart(second.id, b.id, promo.code)]);
  const results = await Promise.all([post(first, randomUUID(), checkout), post(second, randomUUID(), checkout)]);
  assert.deepEqual(results.map(result => result.statusCode).sort(), [201, 409]);
  const loser = results.findIndex(result => result.statusCode === 409);
  assert.match(results[loser]?.json().code, /^(CART_COUPON_INVALID|CHECKOUT_RETRY_REQUIRED)$/);
  assert.equal(await stock(a.id) + await stock(b.id), 1);
  assert.equal((await prisma.coupon.findUniqueOrThrow({ where: { id: promo.id } })).usageCount, 1);
  assert.equal(await prisma.order.count({ where: { couponId: promo.id } }), 1);
  assert.equal(await prisma.cartItem.count({ where: { cartId: baskets[loser]!.id } }), 1);
});

async function prepareOrderAttempt(direct: boolean) {
  const [user, item] = await Promise.all([customer(), product(1)]);
  const promo = direct ? null : await coupon();
  const basket = promo ? await cart(user.id, item.id, promo.code) : null;
  const input = direct
    ? { ...checkout, directPurchase: { productId: item.id, quantity: 1 as const } }
    : checkout;
  return { user, item, promo, basket, input, key: randomUUID() };
}

async function assertSingleOrder(attempt: Awaited<ReturnType<typeof prepareOrderAttempt>>) {
  const { user, item, promo, basket, key } = attempt;
  const [order, ...duplicates] = await prisma.order.findMany({ where: { userId: user.id } });
  assert(order);
  assert.equal(duplicates.length, 0);
  assert.equal(await stock(item.id), 0);
  assert.equal(await prisma.orderItem.count({ where: { productId: item.id } }), 1);
  const claim = await prisma.orderRequest.findUniqueOrThrow({
    where: { userId_key: { key, userId: user.id } },
  });
  assert.equal(claim.orderId, order.id);
  if (promo && basket) {
    assert.equal((await prisma.coupon.findUniqueOrThrow({ where: { id: promo.id } })).usageCount, 1);
    assert.equal(await prisma.cartItem.count({ where: { cartId: basket.id } }), 0);
    assert.equal((await prisma.cart.findUniqueOrThrow({ where: { id: basket.id } })).appliedCouponCode, null);
  }
  return order;
}

for (const direct of [false, true]) {
  const path = direct ? "direct" : "cart";
  test(`${path} concurrent identical requests commit one order`, async () => {
    const attempt = await prepareOrderAttempt(direct);
    const { user, key, input } = attempt;
    const responses = await Promise.all([post(user, key, input), post(user, key, input)]);
    assert.deepEqual(responses.map(response => response.statusCode), [201, 201]);
    const order = await assertSingleOrder(attempt);
    assert.deepEqual(responses.map(response => response.json().order.id), [order.id, order.id]);
  });

  test(`${path} lost-response retry replays the committed order and rejects modified input`, async () => {
    const attempt = await prepareOrderAttempt(direct);
    const { user, key, input } = attempt;
    // Discard the first response. Use the independently committed row as the oracle.
    await post(user, key, input);
    const order = await assertSingleOrder(attempt);
    const retry = await post(user, key, input);
    assert.equal(retry.statusCode, 201);
    assert.equal(retry.json().order.id, order.id);
    assert.equal(retry.json().order.orderNumber, order.orderNumber);
    const conflict = await post(user, key, { ...input, shippingMethod: "EXPRESS" });
    assert.equal(conflict.statusCode, 409);
    assert.equal(conflict.json().code, "ORDER_IDEMPOTENCY_CONFLICT");
    await assertSingleOrder(attempt);
  });
}

function buyerHeaders(user: Awaited<ReturnType<typeof customer>>) {
  return { authorization: `Bearer ${app.jwt.sign({ sub: user.id, sid: user.sessions[0]!.id, email: user.email, role: user.role })}` };
}

async function directQuote(user: Awaited<ReturnType<typeof customer>>, payload: object) {
  const response = await app.inject({ method: "POST", url: "/api/v1/orders/direct-quote", headers: buyerHeaders(user), payload });
  assert.equal(response.statusCode, 200, response.body);
  return response.json();
}

async function variantFixture(stockQuantity: number, whiteStock = 2) {
  const base = await product(0);
  const { variants: [blue, white] } = await prisma.product.update({ where: { id: base.id }, data: {
    hasVariants: true, variants: { create: [
      { sku: `${base.sku}-B`, colourName: "Blue", colourHex: "#2458DB", stockQuantity, priceOverride: "2500.00",
        images: [{ url: "/products/synthetic-blue.png", alt: "Synthetic blue" }] },
      { sku: `${base.sku}-W`, colourName: "White", colourHex: "#FFFFFF", stockQuantity: whiteStock },
    ] },
  }, include: { variants: { orderBy: { sku: "asc" } } } });
  assert(blue && white);
  return { base, blue, white };
}

async function variantStock(id: string) {
  return (await prisma.productVariant.findUniqueOrThrow({ where: { id } })).stockQuantity;
}

test("Step 228 direct quantity, shipping and coupon thresholds, price changes, retry and rollback", async () => {
  const [buyer, item, promo] = await Promise.all([customer(), product(4), coupon()]);
  await prisma.product.update({ where: { id: item.id }, data: { price: "2499.99" } });
  await prisma.coupon.update({ where: { id: promo.id }, data: { minimumSubtotal: 5000 } });
  const selection = { productId: item.id, quantity: 2, couponCode: promo.code };
  const old = await directQuote(buyer, selection);
  assert.deepEqual([old.quantity, old.subtotal, old.shipping.STANDARD.cost, old.shipping.EXPRESS.cost, old.coupon.isValid],
    [2, 4999.98, 199, 499, false]);
  const key = randomUUID();
  assert.equal((await post(buyer, key, { ...checkout, directPurchase: { ...selection, quoteToken: old.quoteToken } })).json().code,
    "DIRECT_COUPON_INVALID");
  await prisma.product.update({ where: { id: item.id }, data: { price: "2500.00" } });
  assert.equal((await post(buyer, key, { ...checkout, directPurchase: { ...selection, quoteToken: old.quoteToken } })).json().code,
    "DIRECT_QUOTE_CHANGED");
  const quote = await directQuote(buyer, selection);
  assert.deepEqual([quote.subtotal, quote.shipping.STANDARD.cost, quote.shipping.STANDARD.total, quote.shipping.EXPRESS.total, quote.coupon.isValid],
    [5000, 0, 4900, 5399, true]);
  const payload = { ...checkout, directPurchase: { ...selection, quoteToken: quote.quoteToken } };
  await prisma.$executeRaw`ALTER TABLE orders ADD CONSTRAINT "test_228_direct" CHECK ("notes" IS DISTINCT FROM 'synthetic-step-228')`;
  try {
    assert.equal((await post(buyer, key, { ...payload, notes: "synthetic-step-228" })).statusCode, 500);
    assert.equal(await stock(item.id), 4);
    assert.equal(await prisma.orderRequest.count({ where: { key } }), 0);
    assert.equal((await prisma.coupon.findUniqueOrThrow({ where: { id: promo.id } })).usageCount, 0);
  } finally { await prisma.$executeRaw`ALTER TABLE orders DROP CONSTRAINT "test_228_direct"`; }
  const order = await post(buyer, key, payload);
  assert.equal(order.statusCode, 201, order.body);
  assert.equal(order.json().order.items[0].quantity, 2);
  assert.equal(order.json().order.total, 4900);
  assert.equal((await post(buyer, key, payload)).json().order.id, order.json().order.id);
  assert.equal(await stock(item.id), 2);
  assert.equal((await prisma.coupon.findUniqueOrThrow({ where: { id: promo.id } })).usageCount, 1);
});

test("Step 228 simultaneous reviewed multi-quantity direct checkouts use current stock", async () => {
  const [buyer, second, item] = await Promise.all([customer(), customer(), product(3)]);
  const purchase = { productId: item.id, quantity: 2 };
  const quote = await directQuote(buyer, purchase);
  const payload = { ...checkout, directPurchase: { ...purchase, quoteToken: quote.quoteToken } };
  const responses = await Promise.all([post(buyer, randomUUID(), payload), post(second, randomUUID(), payload)]);
  assert.deepEqual(responses.map(response => response.statusCode).sort(), [201, 409]);
  assert.equal(await stock(item.id), 1);
  assert.equal((await directQuote(second, purchase)).quantity, 1);
});

test("variant checkout binds the reviewed SKU and wins same-colour contention without consuming siblings", async () => {
  const [first, second, { base, blue, white }] = await Promise.all([customer(), customer(), variantFixture(2)]);
  const input = { productId: base.id, variantId: blue.id, quantity: 2 };
  const quote = await directQuote(first, input);
  const key = randomUUID();
  const payload = { ...checkout, directPurchase: { ...input, quoteToken: quote.quoteToken } };
  assert.equal((await post(first, key, { ...payload, directPurchase: { ...payload.directPurchase, variantId: white.id } })).json().code,
    "DIRECT_QUOTE_CHANGED");
  const responses = await Promise.all([post(first, key, payload), post(second, key, payload)]);
  assert.deepEqual(responses.map(response => response.statusCode).sort(), [201, 409]);
  const index = responses.findIndex(response => response.statusCode === 201);
  const winner = index === 0 ? first : second;
  const order = responses[index]!.json().order;
  assert.deepEqual([order.items[0].variantId, order.items[0].sku, order.items[0].variantColour, order.items[0].productImageUrl],
    [blue.id, blue.sku, "Blue", "/products/synthetic-blue.png"]);
  assert.equal((await post(winner, key, payload)).json().order.id, order.id);
  assert.equal((await post(winner, key, { ...payload, directPurchase: { ...payload.directPurchase, variantId: white.id } })).json().code,
    "ORDER_IDEMPOTENCY_CONFLICT");
  await prisma.productVariant.update({ where: { id: blue.id }, data: { colourName: "Navy", images: [], isActive: false } });
  const history = await app.inject({ url: "/api/v1/orders", headers: buyerHeaders(winner) });
  assert.equal(history.json().orders[0].items[0].variantColour, "Blue");
  assert.equal(history.json().orders[0].items[0].currentProductSlug, null);
  assert.deepEqual([await stock(base.id), await variantStock(blue.id), await variantStock(white.id)], [0, 0, 2]);
});

test("variant cart lines merge by colour, keep quantities isolated and use a reviewed cart quote", async () => {
  const [buyer, { base, blue, white }, foreign] = await Promise.all([customer(), variantFixture(4), variantFixture(3)]);
  const token = randomUUID();
  const guest = { "x-cart-token": token };
  const user = buyerHeaders(buyer);
  const add = (headers: Record<string, string>, variantId: string, quantity: number) =>
    app.inject({ method: "POST", url: "/api/v1/cart/items", headers, payload: { productId: base.id, variantId, quantity } });
  assert.equal((await add(guest, foreign.blue.id, 1)).statusCode, 409);
  for (const response of await Promise.all([add(guest, blue.id, 1), add(guest, white.id, 1), add(user, blue.id, 1)])) {
    assert.equal(response.statusCode, 201, response.body);
  }
  const merged = await app.inject({ method: "POST", url: "/api/v1/cart/merge", headers: user, payload: { guestCartToken: token } });
  assert.equal(merged.statusCode, 200, merged.body);
  assert.deepEqual(Object.fromEntries(merged.json().items.map(line => [line.variantId, line.quantity])), { [blue.id]: 2, [white.id]: 1 });
  const path = `/api/v1/cart/items/${base.id}?variantId=${white.id}`;
  const changed = await app.inject({ method: "PATCH", url: path, headers: user, payload: { quantity: 2 } });
  assert.equal(changed.statusCode, 200, changed.body);
  assert.deepEqual(changed.json().items.map(line => line.quantity), [2, 2]);
  const key = randomUUID();
  assert.equal((await post(buyer, key, { ...checkout, cartQuoteToken: merged.json().checkoutQuoteToken })).json().code, "CART_QUOTE_CHANGED");
  const removed = await app.inject({ method: "DELETE", url: path, headers: user });
  assert.equal(removed.statusCode, 200, removed.body);
  assert.deepEqual(removed.json().items.map(line => line.variantId), [blue.id]);
  const basket = await add(user, white.id, 2);
  assert.equal(basket.statusCode, 201, basket.body);
  assert.equal(basket.json().checkoutQuoteToken, changed.json().checkoutQuoteToken);
  const payload = { ...checkout, cartQuoteToken: changed.json().checkoutQuoteToken };
  const order = await post(buyer, key, payload);
  assert.equal(order.statusCode, 201, order.body);
  assert.equal(order.json().order.subtotal, 6200);
  assert.equal((await post(buyer, key, payload)).json().order.id, order.json().order.id);
  assert.deepEqual([await stock(base.id), await variantStock(blue.id), await variantStock(white.id)], [0, 2, 0]);
  assert.equal((await app.inject({ url: "/api/v1/cart", headers: guest })).json().items.length, 0);
});

test("variant catalogue matches stock and price on the same offer with dynamic product facets", async () => {
  const { base, blue, white } = await variantFixture(5, 0);
  const category = await prisma.category.findUniqueOrThrow({ where: { id: base.categoryId } });
  const get = async (query: string) => {
    const res = await app.inject(`/api/v1/products?category=${category.slug}&${query}`);
    assert.equal(res.statusCode, 200, res.body);
    return res.json();
  };
  const unfiltered = await get("sort=price-asc");
  assert.deepEqual(unfiltered.facets, { minimumPrice: 600, maximumPrice: 2500, inStock: 1, outOfStock: 1 });
  assert.equal(unfiltered.products[0].selectedVariantId, blue.id);
  const empty = await get("maximumPrice=600&inStock=true");
  assert.equal(empty.pagination.totalItems, 0);
  assert.deepEqual(empty.facets, { minimumPrice: 2500, maximumPrice: 2500, inStock: 0, outOfStock: 1 });
  const sold = await get("maximumPrice=600&inStock=false");
  assert.equal(sold.products[0].selectedVariantId, white.id);
  assert.deepEqual(sold.products[0].images, []);
  await prisma.productVariant.updateMany({ where: { productId: base.id }, data: { isActive: false } });
  assert.equal((await get("")).pagination.totalItems, 0);
});
