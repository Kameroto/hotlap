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
  directPurchase?: { productId: string; quantity: 1 };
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
