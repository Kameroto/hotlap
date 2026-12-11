import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import type { UserRole } from "../src/generated/prisma/client.js";
import { requireOrderTestDatabase } from "./order-test-database.js";

const secret = "synthetic-cashfree-contract-key";
const apiVersion = "2026-01-01";
type RemoteOrder = {
  order_id: string; cf_order_id: string; order_amount: number; order_currency: string;
  order_expiry_time: string; order_status: string; payment_session_id: string;
};
type RemoteAttempt = {
  order_id: string; cf_payment_id: string; payment_amount: number; payment_currency: string;
  payment_status: string; is_captured: boolean; payment_completion_time: string;
};
type RemoteRefund = {
  order_id: string; refund_id: string; cf_payment_id: string; cf_refund_id: string;
  refund_amount: number; refund_currency: string; refund_status: string;
};
const remoteOrders = new Map<string, RemoteOrder>();
const attempts = new Map<string, RemoteAttempt[]>();
const remoteRefunds = new Map<string, RemoteRefund>();
const createKeys = new Map<string, string>();
const refundKeys = new Map<string, string>();
const attemptedCreate = new Map<string, string>();
let gatewayWrites = 0;
let loseCreate = false;
let failBeforeCreate = false;
let loseRefund = false;
let gatewayDown = false;
let owner: InstanceType<typeof import("../src/generated/prisma/client.js").PrismaClient>;
let runtime: typeof import("../src/lib/prisma.js").prisma;
let worker: typeof runtime;
let gateway: ReturnType<typeof import("../src/payments/cashfree.js").cashfreeGateway>;
let app: Awaited<ReturnType<typeof import("../src/app.js").buildApp>>;
let reconcile: typeof import("../src/payments/reconciliation.js").reconcilePayments;
let sweepExpiry: typeof import("../src/payments/reconciliation.js").releaseExpiredReservations;
let reconcileRefund: typeof import("../src/payments/refunds.js").reconcileRefund;
let ip = 2;
let reference = 1000;

const mockFetch: typeof fetch = async (input, init) => {
  const url = new URL(String(input));
  const headers = new Headers(init?.headers);
  assert.equal(url.origin, "https://sandbox.cashfree.com");
  assert.equal(headers.get("x-api-version"), apiVersion);
  assert.equal(headers.get("x-client-id"), "synthetic-cashfree-client");
  assert.equal(headers.get("x-client-secret"), secret);
  assert.equal(init?.redirect, "error");
  assert.match(headers.get("x-request-id") ?? "", /^[a-f0-9-]{36}$/);
  if (gatewayDown) return Response.json({}, { status: 503 });
  const segments = url.pathname.split("/");
  const [, pg, orders, orderId, resource, refundId] = segments;
  assert.deepEqual([pg, orders], ["pg", "orders"]);
  if (init?.method === "POST") {
    const key = headers.get("x-idempotency-key") ?? "";
    assert.match(key, /^[a-f0-9-]{36}$/);
    const body = JSON.parse(String(init.body));
    if (!orderId) {
      const id: string = body.order_id;
      assert.equal(body.order_currency, "INR");
      assert.equal(body.customer_details.customer_phone, "9000000000");
      assert.equal(body.order_meta.return_url, `https://store.example.invalid/account/orders/${id}?payment=return`);
      assert.equal(body.order_meta.notify_url, "https://api.example.invalid/api/v1/webhooks/cashfree");
      assert.equal(typeof body.order_amount, "number");
      if (attemptedCreate.has(id)) assert.equal(attemptedCreate.get(id), key);
      attemptedCreate.set(id, key);
      if (failBeforeCreate) { failBeforeCreate = false; throw new Error("Simulated request lost before provider receipt"); }
      if (createKeys.has(id)) assert.equal(createKeys.get(id), key);
      else {
        gatewayWrites++;
        createKeys.set(id, key);
        remoteOrders.set(id, { ...body, cf_order_id: String(++reference), order_status: "ACTIVE",
          payment_session_id: `synthetic-session-${id}` });
      }
      if (loseCreate) { loseCreate = false; throw new Error("Simulated lost create response"); }
      return Response.json(remoteOrders.get(id));
    }
    assert.equal(resource, "refunds");
    assert.equal(body.refund_speed, "STANDARD");
    assert.deepEqual(Object.keys(body).sort(), ["refund_amount", "refund_id", "refund_speed"]);
    if (refundKeys.has(body.refund_id)) assert.equal(refundKeys.get(body.refund_id), key);
    else {
      gatewayWrites++;
      refundKeys.set(body.refund_id, key);
      const paid = attempts.get(orderId)?.find(attempt => attempt.is_captured);
      assert(paid);
      remoteRefunds.set(body.refund_id, {
        order_id: orderId, refund_id: body.refund_id, cf_payment_id: paid.cf_payment_id,
        cf_refund_id: String(++reference), refund_amount: body.refund_amount, refund_currency: "INR",
        refund_status: "PENDING",
      });
    }
    if (loseRefund) { loseRefund = false; throw new Error("Simulated lost refund response"); }
    return Response.json([remoteRefunds.get(body.refund_id)]);
  }
  assert.equal(init?.method, "GET");
  if (resource === "payments" && orderId) return Response.json(attempts.get(orderId) ?? []);
  if (resource === "refunds") {
    if (!refundId) return Response.json([...remoteRefunds.values()].filter(refund => refund.order_id === orderId));
    return remoteRefunds.has(refundId) ? Response.json(remoteRefunds.get(refundId)) : Response.json({}, { status: 404 });
  }
  return orderId && remoteOrders.has(orderId) ? Response.json(remoteOrders.get(orderId)) : Response.json({}, { status: 404 });
};

before(async () => {
  await requireOrderTestDatabase();
  const url = new URL(process.env.DATABASE_URL!);
  const { PrismaClient } = await import("../src/generated/prisma/client.js");
  owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.href }) });
  url.username = "hotlap_213_runtime";
  process.env.DATABASE_URL = url.href;
  ({ prisma: runtime } = await import("../src/lib/prisma.js"));
  url.username = "hotlap_222_worker";
  worker = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.href }) });
  assert.deepEqual(await runtime.$queryRaw`SELECT current_user AS role, inet_client_addr() IS NULL AS socket,
    pg_has_role('hotlap_4c3_owner', 'MEMBER') AS owner_member`, [
    { role: "hotlap_213_runtime", socket: true, owner_member: false },
  ]);
  assert.deepEqual(await owner.$queryRaw`SELECT to_regclass('public.payment_intents')::text AS table`, [{ table: "payment_intents" }]);
  const { cashfreeGateway } = await import("../src/payments/cashfree.js");
  gateway = cashfreeGateway({ mode: "sandbox", clientId: "synthetic-cashfree-client", secret,
    webOrigin: "https://store.example.invalid", webhookOrigin: "https://api.example.invalid" }, mockFetch);
  const { buildApp } = await import("../src/app.js");
  app = await buildApp({}, { onlineEnabled: true, gateway });
  ({ reconcilePayments: reconcile, releaseExpiredReservations: sweepExpiry } = await import("../src/payments/reconciliation.js"));
  ({ reconcileRefund } = await import("../src/payments/refunds.js"));
});
after(async () => {
  try { await app?.close(); } finally { await Promise.all([runtime?.$disconnect(), owner?.$disconnect(), worker?.$disconnect()]); }
});

async function actor(role: UserRole = "CUSTOMER", mfa = new Date()) {
  const user = await owner.user.create({ data: {
    email: `${randomUUID()}@example.invalid`, firstName: "Synthetic", lastName: "Payment", passwordHash: "test-only",
    emailVerifiedAt: new Date(), role: role === "STAFF" ? role : "CUSTOMER",
  } });
  if (role === "ADMIN") await owner.$executeRaw`SELECT set_bootstrap_admin(${user.id}::uuid, true, ${randomUUID()}::uuid)`;
  const session = await owner.session.create({ data: { userId: user.id, tokenHash: randomUUID(),
    expiresAt: new Date(Date.now() + 300_000), operatorMfaAt: mfa } });
  return { user, remoteAddress: `127.0.0.${ip++}`, headers: {
    authorization: `Bearer ${app.jwt.sign({ sub: user.id, sid: session.id, email: user.email, role })}`,
  } };
}
type Actor = Awaited<ReturnType<typeof actor>>;
function get(path: string, account?: Actor) {
  return app.inject({ url: `/api/v1/${path}`, ...(account && { headers: account.headers, remoteAddress: account.remoteAddress }) });
}
function post(path: string, account: Actor, payload: object, key?: string) {
  return app.inject({ method: "POST", url: `/api/v1/${path}`, headers: { ...account.headers, ...(key && { "idempotency-key": key }) },
    remoteAddress: account.remoteAddress, payload });
}
const checkout = {
  deliveryAddress: { recipientName: "Synthetic buyer", phone: "9000000000", addressLine1: "1 Synthetic Road",
    city: "Pune", state: "Maharashtra", postalCode: "411001", country: "India" },
  shippingMethod: "STANDARD", paymentMethod: "ONLINE",
};
async function product(stockQuantity: number) {
  const slug = randomUUID();
  return owner.product.create({ data: { name: "Synthetic product", slug, sku: slug, brand: "Synthetic", price: "500.01",
    shortDescription: "Fixture", description: "Fixture", stockQuantity, status: "ACTIVE",
    category: { create: { name: "Synthetic category", slug } } } });
}
async function stock(id: string) {
  return (await owner.product.findUniqueOrThrow({ where: { id } })).stockQuantity;
}
function orderPost(account: Actor, productId?: string, key = randomUUID(), paymentMethod = "ONLINE") {
  return post("orders", account, { ...checkout, paymentMethod, ...(productId && { directPurchase: { productId, quantity: 1 } }) }, key);
}
async function buy(buyer: Actor, productId?: string) {
  const response = await orderPost(buyer, productId);
  assert.equal(response.statusCode, 201, response.body);
  return response.json().order as { id: string; status: string; paymentStatus: string; total: number; updatedAt: string };
}
function prepare(orderId: string, buyer: Actor, action = "resume") {
  return post(`orders/${orderId}/payment`, buyer, { action });
}
async function read(orderId: string, buyer: Actor) {
  const response = await get(`orders/${orderId}`, buyer);
  assert.equal(response.statusCode, 200, response.body);
  return response.json().order;
}
function attempt(orderId: string, status: string, amount?: number) {
  const order = remoteOrders.get(orderId)!;
  const captured = status === "SUCCESS";
  const record = { order_id: orderId, cf_payment_id: String(++reference), payment_status: status, is_captured: captured,
    payment_currency: "INR", payment_amount: amount ?? order.order_amount, payment_completion_time: new Date().toISOString() };
  attempts.set(orderId, [...attempts.get(orderId) ?? [], record]);
  if (captured) order.order_status = "PAID";
  return record;
}
function signedWebhook(payload: string, valid = true) {
  const time = String(Date.now());
  const signature = createHmac("sha256", secret).update(time).update(valid ? payload : JSON.stringify(JSON.parse(payload))).digest("base64");
  return app.inject({ method: "POST", url: "/api/v1/webhooks/cashfree", payload,
    headers: { "content-type": "application/json", "x-webhook-timestamp": time, "x-webhook-signature": signature } });
}
function webhook(orderId: string, paymentId: string, type: string, valid = true) {
  // The signed bytes deliberately include space and a trailing decimal zero.
  const payload = `{ "type": "${type}", "data": { "order": { "order_id": "${orderId}" }, "payment": { "cf_payment_id": "${paymentId}", "payment_amount": 699.00 } } }`;
  return signedWebhook(payload, valid);
}
const checkWarning = (message: string) => { throw new Error(message); };
async function tick() { await reconcile(gateway, checkWarning, worker); }
function submitRefund(orderId: string, admin: Actor, amountMinor: number, key = randomUUID(), externalRef?: string) {
  return post(`admin/orders/${orderId}/refunds`, admin, { amountMinor, reason: "Synthetic refund", externalRef }, key);
}

test("online is disabled by default with compatible COD and no gateway traffic", async () => {
  const buyer = await actor();
  const item = await product(1);
  const { buildApp } = await import("../src/app.js");
  const disabled = await buildApp();
  try {
    const key = randomUUID();
    const order = () => disabled.inject({ method: "POST", url: "/api/v1/orders", headers: { ...buyer.headers, "idempotency-key": key },
      payload: { ...checkout, directPurchase: { productId: item.id, quantity: 1 } } });
    assert.deepEqual((await disabled.inject("/api/v1/payment-options")).json(), { online: false });
    assert.equal((await order()).json().code, "ONLINE_PAYMENT_UNAVAILABLE");
    assert.equal(await stock(item.id), 1);
  } finally { await disabled.close(); }
  const cod = await orderPost(buyer, item.id, randomUUID(), "CASH_ON_DELIVERY");
  assert.equal(cod.statusCode, 201, cod.body);
  assert.deepEqual([cod.json().order.status, cod.json().order.paymentStatus, await stock(item.id), gatewayWrites],
    ["CONFIRMED", "PENDING", 0, 0]);
});

test("lost order and gateway responses recover the same reservation, then signed events verify once", async () => {
  const [buyer, stranger, item] = await Promise.all([actor(), actor(), product(2)]);
  const key = randomUUID();
  const first = await orderPost(buyer, item.id, key);
  const replay = await orderPost(buyer, item.id, key);
  assert.equal(first.statusCode, 201, first.body);
  const id = first.json().order.id;
  assert.equal(replay.json().order.id, id);
  assert.equal(first.json().order.total, 699.01);
  assert.equal(first.json().order.status, "PENDING");
  assert.equal((await prepare(id, stranger)).statusCode, 404);
  loseCreate = true;
  const session = (await prepare(id, buyer)).json().checkout;
  assert.equal(session.paymentSessionId, `synthetic-session-${id}`);
  assert.deepEqual((await prepare(id, buyer)).json().checkout, session);
  assert.equal(createKeys.size, 1);
  const declined = attempt(id, "FAILED");
  const success = attempt(id, "SUCCESS");
  const type = "PAYMENT_SUCCESS_WEBHOOK";
  assert.equal((await webhook(id, success.cf_payment_id, type, false)).statusCode, 401);
  assert.equal(await owner.paymentEvent.count({ where: { orderId: id } }), 0);
  assert.equal((await read(id, buyer)).paymentStatus, "PENDING");
  const deliveries = await Promise.all([webhook(id, success.cf_payment_id, type), webhook(id, success.cf_payment_id, type)]);
  for (const response of deliveries) assert.equal(response.statusCode, 200, response.body);
  assert.equal(await owner.paymentEvent.count({ where: { orderId: id } }), 1);
  await tick();
  assert.equal((await webhook(id, declined.cf_payment_id, "PAYMENT_FAILED_WEBHOOK")).statusCode, 200);
  await tick();
  const order = await read(id, buyer);
  assert.deepEqual([order.status, order.paymentStatus, await stock(item.id)], ["CONFIRMED", "PAID", 1]);
  assert.equal(order.payment.captureId, undefined);
  assert(!JSON.stringify(order).includes(session.paymentSessionId));
  assert.equal(await owner.paymentAttempt.count({ where: { orderId: id } }), 2);
  assert.equal(await owner.adminAudit.count({ where: { action: "payment.capture", resource: `order:${id}` } }), 1);
});

test("contention holds stock and coupon once, expiry releases atomically, late capture stays cancelled", async () => {
  const [buyer, other, item, second] = await Promise.all([actor(), actor(), product(1), product(1)]);
  const coupon = await owner.coupon.create({ data: {
    code: "SYNTH" + randomUUID(), name: "Synthetic coupon", discountType: "PERCENTAGE", discountValue: "10.25", usageLimit: 1,
  } });
  for (const [account, productId] of [[buyer, item.id], [other, second.id]] as const) {
    await owner.cart.create({ data: { userId: account.user.id, appliedCouponCode: coupon.code,
      items: { create: { productId, quantity: 1 } } } });
  }
  const stockItem = await product(1);
  const stockRace = await Promise.all([orderPost(buyer, stockItem.id), orderPost(other, stockItem.id)]);
  assert.deepEqual(stockRace.map(result => result.statusCode).sort(), [201, 409]);
  assert.equal(await stock(stockItem.id), 0);

  const competing = await Promise.all([orderPost(buyer), orderPost(other)]);
  assert.deepEqual(competing.map(result => result.statusCode).sort(), [201, 409]);
  const winner = competing[0]!.statusCode === 201 ? buyer : other;
  const winningItem = winner === buyer ? item.id : second.id;
  const orderId = competing.find(result => result.statusCode === 201)!.json().order.id;
  assert.equal((await read(orderId, winner)).total, 647.76);
  assert.equal((await owner.coupon.findUniqueOrThrow({ where: { id: coupon.id } })).usageCount, 1);
  assert.equal((await orderPost(await actor(), winningItem)).statusCode, 409);
  assert.equal((await prepare(orderId, winner)).statusCode, 200);
  const expiredAt = new Date(Date.now() - 1000);
  remoteOrders.get(orderId)!.order_expiry_time = expiredAt.toISOString();
  await owner.paymentIntent.update({ where: { orderId }, data: { expiresAt: expiredAt } });
  gatewayDown = true;
  try { await Promise.all([sweepExpiry(worker, checkWarning), sweepExpiry(worker, checkWarning)]); } finally { gatewayDown = false; }
  assert.equal(await stock(winningItem), 1);
  assert.equal((await owner.coupon.findUniqueOrThrow({ where: { id: coupon.id } })).usageCount, 0);
  assert.equal((await read(orderId, winner)).payment.status, "EXPIRED");
  assert.equal((await orderPost(await actor(), winningItem)).statusCode, 201);
  attempt(orderId, "SUCCESS");
  assert.equal((await prepare(orderId, winner, "verify")).statusCode, 200);
  const late = await read(orderId, winner);
  assert.deepEqual([late.status, late.payment.status, late.paymentStatus, await stock(winningItem)],
    ["CANCELLED", "LATE_CAPTURE", "PAID", 0]);
});

test("amount mismatch opens review while a failed reservation transaction leaves no financial writes", async () => {
  const [buyer, item, another] = await Promise.all([actor(), product(1), product(1)]);
  const order = await buy(buyer, item.id);
  assert.equal((await prepare(order.id, buyer)).statusCode, 200);
  attempt(order.id, "SUCCESS", 699);
  assert.equal((await prepare(order.id, buyer, "verify")).statusCode, 200);
  const view = await read(order.id, buyer);
  assert.deepEqual([view.status, view.paymentStatus, view.payment.status], ["PENDING", "PENDING", "REVIEW"]);
  const fn = "synthetic_fail_reservation_audit";
  await owner.$executeRawUnsafe(`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.action = 'payment.reserve' THEN RAISE EXCEPTION 'synthetic rollback'; END IF; RETURN NEW; END $$`);
  await owner.$executeRawUnsafe(`CREATE TRIGGER ${fn} BEFORE INSERT ON admin_audit FOR EACH ROW EXECUTE FUNCTION ${fn}()`);
  const key = randomUUID();
  try {
    const result = await orderPost(buyer, another.id, key);
    assert.equal(result.statusCode, 500, result.body);
    assert(!result.body.includes("synthetic rollback"));
    assert.equal(await stock(another.id), 1);
    assert.equal(await owner.orderRequest.count({ where: { userId: buyer.user.id, key } }), 0);
  } finally {
    await owner.$executeRawUnsafe(`DROP TRIGGER ${fn} ON admin_audit`);
    await owner.$executeRawUnsafe(`DROP FUNCTION ${fn}()`);
  }
  assert.equal((await orderPost(buyer, another.id, key)).statusCode, 201);
});

test("MFA, concurrent refund limits, lost provider response, partial and full refund reconciliation", async () => {
  const [buyer, admin, expired, staff, item] = await Promise.all([actor(), actor("ADMIN"),
    actor("ADMIN", new Date(Date.now() - 16 * 60_000)), actor("STAFF"), product(1)]);
  const order = await buy(buyer, item.id);
  await prepare(order.id, buyer);
  attempt(order.id, "SUCCESS");
  await prepare(order.id, buyer, "verify");
  assert.equal((await submitRefund(order.id, expired, 100)).json().code, "OPERATOR_MFA_REQUIRED");
  assert.equal((await submitRefund(order.id, staff, 100)).statusCode, 403);
  const keys = [randomUUID(), randomUUID()];
  const results = await Promise.all(keys.map(key => submitRefund(order.id, admin, 40_000, key)));
  assert.deepEqual(results.map(result => result.statusCode).sort(), [202, 409]);
  const index = results.findIndex(result => result.statusCode === 202);
  const id = results[index]!.json().refund.id;
  assert.equal((await submitRefund(order.id, admin, 40_000, keys[index])).json().refund.id, id);
  assert.equal((await submitRefund(order.id, admin, 10_000, keys[index])).statusCode, 409);
  loseRefund = true;
  await assert.rejects(reconcileRefund(gateway, id, worker), /temporarily unavailable/);
  assert.equal((await read(order.id, buyer)).refunds, undefined);
  await reconcileRefund(gateway, id, worker);
  assert.equal(remoteRefunds.get(id)?.refund_amount, 400);
  assert.equal((await read(order.id, buyer)).payment.refunds[0].status, "PENDING");
  const providerRefund = remoteRefunds.get(id)!;
  providerRefund.refund_status = "SUCCESS";
  const refundEvent = JSON.stringify({ type: "REFUND_STATUS_WEBHOOK", data: { refund: providerRefund } });
  assert.equal((await signedWebhook(refundEvent)).statusCode, 200);
  assert.equal((await signedWebhook(refundEvent)).statusCode, 200);
  await tick();
  assert.equal(await owner.paymentEvent.count({ where: { refundId: providerRefund.cf_refund_id, processedAt: { not: null } } }), 1);
  assert.equal((await read(order.id, buyer)).paymentStatus, "PARTIALLY_REFUNDED");
  const balance = await submitRefund(order.id, admin, 29_901);
  assert.equal(balance.statusCode, 202, balance.body);
  const secondId = balance.json().refund.id;
  await tick();
  const balanceRemote = remoteRefunds.get(secondId);
  assert(balanceRemote);
  balanceRemote.refund_status = "SUCCESS";
  await owner.paymentRefund.update({ where: { id: secondId }, data: { nextCheckAt: new Date(0) } });
  await tick();
  const view = await read(order.id, buyer);
  assert.equal(view.paymentStatus, "REFUNDED");
  assert.equal(view.payment.refunds.length, 2);
  assert.equal(view.payment.refunds[0].reason, undefined);
  assert.equal(await owner.backgroundJob.count({ where: { orderId: order.id, kind: "REFUND_SUCCEEDED" } }), 2);
  assert.equal((await submitRefund(order.id, admin, 1)).statusCode, 409);
  const cancellation = await post(`admin/orders/${order.id}/actions`, admin, {
    action: "CANCEL", note: "Refund verified", updatedAt: view.updatedAt,
  });
  assert.equal(cancellation.statusCode, 200, cancellation.body);
  assert.equal(await stock(item.id), 1);
  await assert.rejects(runtime.$executeRaw`UPDATE payment_intents SET "amountMinor" = 1 WHERE "orderId" = ${order.id}`, /permission denied/);
  await assert.rejects(runtime.$executeRaw`DELETE FROM payment_refunds WHERE id = ${id}`, /permission denied/);
  await assert.rejects(worker.$queryRaw`SELECT reason, "externalRef" FROM payment_refunds WHERE id = ${id}`, /permission denied/);
  await assert.rejects(runtime.$executeRaw`UPDATE payment_attempts SET currency = 'USD' WHERE "orderId" = ${order.id}`, /permission denied/);
});

test("COD refunds record external evidence without a Cashfree call", async () => {
  const [buyer, admin, item] = await Promise.all([actor(), actor("ADMIN"), product(1)]);
  const placed = await orderPost(buyer, item.id, randomUUID(), "CASH_ON_DELIVERY");
  assert.equal(placed.statusCode, 201, placed.body);
  const { id } = placed.json().order;
  assert.equal((await submitRefund(id, admin, 100, randomUUID(), "SYNTHETIC-COD-REF")).statusCode, 409);
  await owner.order.update({ where: { id }, data: { status: "DELIVERED", paymentStatus: "PAID",
    deliveredAt: new Date(), codCollectionReference: "SYNTHETIC-COLLECTION" } });
  const beforeWrites = gatewayWrites;
  const key = randomUUID();
  const result = await submitRefund(id, admin, 69901, key, "SYNTHETIC-COD-REF");
  assert.equal(result.statusCode, 202, result.body);
  assert.deepEqual([result.json().refund.method, result.json().refund.status], ["COD", "SUCCEEDED"]);
  assert.equal((await submitRefund(id, admin, 69901, key, "SYNTHETIC-COD-REF")).json().refund.id, result.json().refund.id);
  assert.equal((await read(id, buyer)).paymentStatus, "REFUNDED");
  assert.equal(gatewayWrites, beforeWrites);
});

test("multiple successful attempts enter review and an automatic refund cannot reduce a different capture", async () => {
  const [buyer, admin, item] = await Promise.all([actor(), actor("ADMIN"), product(1)]);
  const order = await buy(buyer, item.id);
  await prepare(order.id, buyer);
  attempt(order.id, "SUCCESS");
  await prepare(order.id, buyer, "verify");
  const additional = attempt(order.id, "SUCCESS");
  const autoRefund = { order_id: order.id, cf_payment_id: additional.cf_payment_id,
    cf_refund_id: String(++reference), refund_id: "", refund_amount: 699.01,
    refund_currency: "INR", refund_status: "SUCCESS" };
  remoteRefunds.set(autoRefund.cf_refund_id, autoRefund);
  assert.equal((await signedWebhook(JSON.stringify({
    type: "AUTO_REFUND_STATUS_WEBHOOK", data: { auto_refund: autoRefund },
  }))).statusCode, 200);
  await tick();
  const operator = (await get(`admin/orders/${order.id}`, admin)).json().order;
  assert.equal(operator.payment.reviewReason, "MULTIPLE_CAPTURES");
  assert.deepEqual(operator.actions, []);
  assert.equal(operator.payment.refunds.length, 0);
  assert.equal(operator.paymentStatus, "PAID");
  assert.equal((await submitRefund(order.id, admin, 69901)).statusCode, 409);
  const refresh = await post(`admin/orders/${order.id}/payment/reconcile`, admin, {});
  assert.equal(refresh.statusCode, 200, refresh.body);
  const queued = await owner.paymentEvent.findFirstOrThrow({ where: { orderId: order.id, kind: "OPERATOR_RECONCILE" } });
  assert.equal(queued.processedAt, null);
  await tick();
  assert((await owner.paymentEvent.findUniqueOrThrow({ where: { id: queued.id } })).processedAt);
});

test("worker recovers uncertain Cashfree creation, preserves expiry, and queues payment email once", async () => {
  const [buyer, item, other] = await Promise.all([actor(), product(1), product(1)]);
  const order = await buy(buyer, item.id);
  const unopened = await buy(buyer, other.id);
  failBeforeCreate = true;
  assert.equal((await prepare(order.id, buyer)).statusCode, 503);
  const firstKey = attemptedCreate.get(order.id);
  assert(firstKey);
  await owner.paymentIntent.update({ where: { orderId: order.id }, data: { nextCheckAt: new Date(0) } });
  await Promise.all([tick(), tick()]);
  assert.equal(createKeys.get(order.id), firstKey);
  assert.equal(createKeys.has(unopened.id), false);
  assert.equal((await prepare(order.id, buyer)).json().checkout.paymentSessionId, `synthetic-session-${order.id}`);
  attempt(order.id, "SUCCESS");
  await owner.paymentIntent.update({ where: { orderId: order.id }, data: { nextCheckAt: new Date(0) } });
  await Promise.all([tick(), tick()]);
  assert.equal((await read(order.id, buyer)).paymentStatus, "PAID");
  assert.equal(await owner.backgroundJob.count({ where: { orderId: order.id, kind: "PAYMENT_CONFIRMED" } }), 1);
});

test("worker reconciles a verified provider refund without accessing operator notes", async () => {
  const [buyer, item] = await Promise.all([actor(), product(1)]);
  const order = await buy(buyer, item.id);
  await prepare(order.id, buyer);
  const payment = attempt(order.id, "SUCCESS");
  await prepare(order.id, buyer, "verify");
  const remote = { order_id: order.id, cf_payment_id: payment.cf_payment_id,
    cf_refund_id: String(++reference), refund_id: "external-refund-synthetic", refund_amount: 12.34,
    refund_currency: "INR", refund_status: "SUCCESS" };
  remoteRefunds.set(remote.refund_id, remote);
  await owner.paymentIntent.update({ where: { orderId: order.id }, data: { nextCheckAt: new Date(0) } });
  await tick();
  assert.equal((await read(order.id, buyer)).paymentStatus, "PARTIALLY_REFUNDED");
  assert.equal(await owner.backgroundJob.count({ where: { orderId: order.id, kind: "REFUND_SUCCEEDED" } }), 1);
});

test("variant Cashfree reserves the selected colour, expires through worker grants and refunds without resetting inventory", async () => {
  const [first, second, admin, base] = await Promise.all([actor(), actor(), actor("ADMIN"), product(0)]);
  const { variants: [blue, white] } = await owner.product.update({ where: { id: base.id }, data: {
    hasVariants: true, variants: { create: [
      { sku: `${base.sku}-BLUE`, colourName: "Blue", colourHex: "#2855B5", stockQuantity: 1 },
      { sku: `${base.sku}-WHITE`, colourName: "White", colourHex: "#FFFFFF", stockQuantity: 5 },
    ] },
  }, include: { variants: { orderBy: { sku: "asc" } } } });
  assert(blue && white);
  const quantities = async () => [await stock(base.id), ...await Promise.all([blue, white].map(async variant =>
    (await owner.productVariant.findUniqueOrThrow({ where: { id: variant.id } })).stockQuantity))];
  const selection = { productId: base.id, variantId: blue.id, quantity: 1 };
  const quoteResponse = await post("orders/direct-quote", first, selection);
  assert.equal(quoteResponse.statusCode, 200, quoteResponse.body);
  const payload = { ...checkout, directPurchase: { ...selection, quoteToken: quoteResponse.json().quoteToken } };
  const key = randomUUID();
  const outcomes = await Promise.all([post("orders", first, payload, key), post("orders", second, payload, key)]);
  assert.deepEqual(outcomes.map(response => response.statusCode).sort(), [201, 409]);
  const winner = outcomes[0]!.statusCode === 201 ? first : second;
  const reserved = outcomes.find(response => response.statusCode === 201)!.json().order;
  assert.equal((await post("orders", winner, payload, key)).json().order.id, reserved.id);
  assert.equal(reserved.items[0].variantId, blue.id);
  assert.deepEqual(await quantities(), [0, 0, 5]);
  assert.equal((await prepare(reserved.id, winner)).statusCode, 200);
  const expiresAt = new Date(Date.now() - 1000);
  await owner.paymentIntent.update({ where: { orderId: reserved.id }, data: { expiresAt } });
  await owner.productVariant.update({ where: { id: blue.id }, data: { isActive: false } });
  await Promise.all([sweepExpiry(worker, checkWarning), sweepExpiry(worker, checkWarning)]);
  assert.equal((await read(reserved.id, winner)).payment.status, "EXPIRED");
  assert.deepEqual(await quantities(), [0, 1, 5]);
  await owner.productVariant.update({ where: { id: blue.id }, data: { isActive: true } });

  const response = await post("orders", winner, payload, randomUUID());
  assert.equal(response.statusCode, 201, response.body);
  const paid = response.json().order;
  assert.equal((await prepare(paid.id, winner)).statusCode, 200);
  attempt(paid.id, "SUCCESS");
  assert.equal((await prepare(paid.id, winner, "verify")).statusCode, 200);
  const refund = await submitRefund(paid.id, admin, Math.round(paid.total * 100));
  assert.equal(refund.statusCode, 202, refund.body);
  const refundId = refund.json().refund.id;
  await reconcileRefund(gateway, refundId, worker);
  const remote = remoteRefunds.get(refundId);
  assert(remote);
  remote.refund_status = "SUCCESS";
  await reconcileRefund(gateway, refundId, worker);
  const refunded = await read(paid.id, winner);
  assert.equal(refunded.paymentStatus, "REFUNDED");
  assert.deepEqual(await quantities(), [0, 0, 5]);
  const cancelled = await post(`admin/orders/${paid.id}/actions`, admin, {
    action: "CANCEL", note: "Synthetic full refund", updatedAt: refunded.updatedAt,
  });
  assert.equal(cancelled.statusCode, 200, cancelled.body);
  assert.deepEqual(await quantities(), [0, 1, 5]);
});
