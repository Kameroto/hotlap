import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import type { UserRole } from "../src/generated/prisma/client.js";
import { requireOrderTestDatabase } from "./order-test-database.js";

let owner: InstanceType<typeof import("../src/generated/prisma/client.js").PrismaClient>;
let runtime: typeof import("../src/lib/prisma.js").prisma;
let app: Awaited<ReturnType<typeof import("../src/app.js").buildApp>>;
let ip = 2;

before(async () => {
  await requireOrderTestDatabase();
  const url = new URL(process.env.DATABASE_URL!);
  const { PrismaClient } = await import("../src/generated/prisma/client.js");
  owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.href }) });
  url.username = "hotlap_213_runtime";
  process.env.DATABASE_URL = url.href;
  ({ prisma: runtime } = await import("../src/lib/prisma.js"));
  assert.deepEqual(await runtime.$queryRaw`SELECT current_user AS role, inet_client_addr() IS NULL AS socket,
    pg_has_role('hotlap_4c3_owner', 'MEMBER') AS owner_member`, [{ role: "hotlap_213_runtime", socket: true, owner_member: false }]);
  const { buildApp } = await import("../src/app.js");
  app = await buildApp();
});

after(async () => {
  try { await app?.close(); } finally { await Promise.all([runtime?.$disconnect(), owner?.$disconnect()]); }
});

async function actor(role: UserRole, mfa = new Date(), claim = role) {
  const user = await owner.user.create({ data: {
    email: `${randomUUID()}@example.invalid`, firstName: "Synthetic", lastName: "Order", passwordHash: "test-only",
    emailVerifiedAt: new Date(), role: role === "STAFF" ? role : "CUSTOMER",
  } });
  if (role === "ADMIN") await owner.$executeRaw`SELECT set_bootstrap_admin(${user.id}::uuid, true, ${randomUUID()}::uuid)`;
  const session = await owner.session.create({ data: { userId: user.id, tokenHash: randomUUID(),
    expiresAt: new Date(Date.now() + 300_000), operatorMfaAt: mfa } });
  return { user, session, remoteAddress: `127.0.0.${ip++}`,
    headers: { authorization: `Bearer ${app.jwt.sign({ sub: user.id, sid: session.id, email: user.email, role: claim })}` } };
}

type Actor = Awaited<ReturnType<typeof actor>>;

function get(path: string, actor?: Actor) {
  return app.inject({ url: `/api/v1/${path}`, ...(actor && { headers: actor.headers, remoteAddress: actor.remoteAddress }) });
}
function post(path: string, actor: Actor, payload: object, key?: string) {
  return app.inject({ method: "POST", url: `/api/v1/${path}`, headers: { ...actor.headers, ...(key && { "idempotency-key": key }) },
    remoteAddress: actor.remoteAddress, payload });
}
async function product(stockQuantity: number) {
  const slug = randomUUID();
  return owner.product.create({ data: { name: `Synthetic ${slug}`, slug, sku: slug, brand: "Synthetic", price: 500,
    shortDescription: "Fixture", description: "Fixture", stockQuantity, status: "ACTIVE",
    category: { create: { name: "Synthetic category", slug } } } });
}
const checkout = {
  deliveryAddress: { recipientName: "Synthetic buyer", phone: "9000000000", addressLine1: "1 Synthetic Road",
    city: "Pune", state: "Maharashtra", postalCode: "411001", country: "India" },
  shippingMethod: "STANDARD", paymentMethod: "CASH_ON_DELIVERY",
};
async function buy(buyer: Actor, productId?: string, key = randomUUID()) {
  const payload = { ...checkout, ...(productId && { directPurchase: { productId, quantity: 1 } }) };
  const response = await post("orders", buyer, payload, key);
  assert.equal(response.statusCode, 201, response.body);
  return { order: response.json().order, payload, key };
}
function act(operator: Actor, order: { id: string; updatedAt: string }, action: string, data: object = {}) {
  return post(`admin/orders/${order.id}/actions`, operator, { action, updatedAt: order.updatedAt, ...data });
}
function request(buyer: Actor, order: { id: string; updatedAt: string }, kind: string, data: object = {}) {
  return post(`orders/${order.id}/requests`, buyer, { kind, updatedAt: order.updatedAt, reason: "Synthetic request", ...data });
}
async function read(orderId: string, buyer: Actor) {
  const response = await get(`orders/${orderId}`, buyer);
  assert.equal(response.statusCode, 200, response.body);
  return response.json().order;
}
async function step(operator: Actor, buyer: Actor, order: { id: string; updatedAt: string }, action: string, data: object = {}) {
  const response = await act(operator, order, action, data);
  assert.equal(response.statusCode, 200, response.body);
  return read(order.id, buyer);
}
async function stock(productId: string) {
  return (await owner.product.findUniqueOrThrow({ where: { id: productId } })).stockQuantity;
}

async function notices(orderId: string) {
  return (await owner.backgroundJob.findMany({
    where: { orderId }, orderBy: { kind: "asc" }, select: { kind: true },
  })).map(row => row.kind);
}

const shipment = { carrier: "Synthetic carrier", trackingReference: "TEST-TRACKING-01" };
const collection = { collectionReference: "SYNTHETIC-COD", collectedAmount: "699.00" };
async function dispatch(operator: Actor, buyer: Actor, order: { id: string; updatedAt: string }) {
  const processing = await step(operator, buyer, order, "START_PROCESSING");
  const packed = await step(operator, buyer, processing, "PACK");
  return step(operator, buyer, packed, "DISPATCH", shipment);
}

test("operator orders enforce current role and MFA and customer requests conceal foreign orders", async () => {
  const [staff, expired, buyer, stranger, item] = await Promise.all([actor("STAFF"), actor("ADMIN", new Date(Date.now() - 16 * 60_000)),
    actor("CUSTOMER"), actor("CUSTOMER", new Date(), "ADMIN"), product(2)]);
  const { order } = await buy(buyer, item.id);
  assert.equal((await get("admin/orders")).statusCode, 401);
  assert.equal((await get("admin/orders", stranger)).statusCode, 403);
  assert.equal((await get("admin/orders", expired)).json().code, "OPERATOR_MFA_REQUIRED");
  assert.equal((await act(expired, order, "START_PROCESSING")).statusCode, 403);
  assert.equal((await get(`orders/${order.id}`, stranger)).statusCode, 404);
  assert.equal((await request(stranger, order, "CANCELLATION")).statusCode, 404);
  assert.equal((await act(staff, order, "CANCEL", { note: "Forbidden" })).statusCode, 403);
  const response = await get(`admin/orders?search=${order.orderNumber}&status=CONFIRMED&paymentStatus=PENDING&pageSize=1`, staff);
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.equal(response.json().orders[0].id, order.id);
  await buy(buyer, item.id);
  const firstPage = (await get("admin/orders?status=CONFIRMED&pageSize=1", staff)).json();
  const secondPage = (await get("admin/orders?status=CONFIRMED&pageSize=1&page=2", staff)).json();
  assert.equal(firstPage.pagination.totalItems, 2);
  assert.notEqual(firstPage.orders[0].id, secondPage.orders[0].id);
  const detail = (await get(`admin/orders/${order.id}`, staff)).json().order;
  assert.deepEqual(detail.actions, ["START_PROCESSING"]);
  await owner.session.update({ where: { id: staff.session.id }, data: { revokedAt: new Date() } });
  assert.equal((await act(staff, order, "START_PROCESSING")).statusCode, 401);
  await assert.rejects(runtime.$executeRaw`UPDATE orders SET total = 1 WHERE id = ${order.id}`, /permission denied/);
  await assert.rejects(runtime.$executeRaw`DELETE FROM shipments WHERE "orderId" = ${order.id}`, /permission denied/);
  await assert.rejects(runtime.$queryRaw`SELECT * FROM order_stock_restorations`, /permission denied/);
});

test("manual fulfilment validates revisions and collection evidence while preserving checkout snapshots", async () => {
  const [staff, buyer, item] = await Promise.all([actor("STAFF"), actor("CUSTOMER"), product(2)]);
  const { order, payload, key } = await buy(buyer, item.id);
  assert.equal((await act(staff, order, "DISPATCH", shipment)).statusCode, 409);
  const processing = await step(staff, buyer, order, "START_PROCESSING");
  assert.equal((await act(staff, order, "PACK")).statusCode, 409);
  const packed = await step(staff, buyer, processing, "PACK");
  assert.ok(packed.packedAt);
  assert.equal((await act(staff, packed, "DISPATCH", { ...shipment, carrier: " " })).statusCode, 400);
  const shipped = await step(staff, buyer, packed, "DISPATCH", shipment);
  assert.deepEqual(shipped.shipment, shipment);
  assert.equal(shipped.status, "SHIPPED");
  assert.equal(shipped.paymentStatus, "PENDING");
  assert.equal((await request(buyer, shipped, "CANCELLATION")).statusCode, 409);
  const updated = await step(staff, buyer, shipped, "UPDATE_TRACKING", { ...shipment, trackingReference: "UPDATED-01" });
  const out = await step(staff, buyer, updated, "OUT_FOR_DELIVERY");
  assert.equal((await act(staff, out, "DELIVER", { ...collection, collectedAmount: "698" })).statusCode, 409);
  assert.equal((await act(staff, out, "DELIVER", { collectedAmount: "699" })).statusCode, 400);
  const delivered = await step(staff, buyer, out, "DELIVER", collection);
  assert.deepEqual([delivered.status, delivered.paymentStatus, delivered.total, delivered.items[0].unitPrice], ["DELIVERED", "PAID", 699, 500]);
  assert.equal("codCollectionReference" in delivered, false);
  assert.equal((await get(`admin/orders/${order.id}`, staff)).json().order.codCollectionReference, collection.collectionReference);
  const replay = await post("orders", buyer, payload, key);
  assert.equal(replay.statusCode, 201, replay.body);
  assert.deepEqual([replay.json().order.id, replay.json().order.paymentStatus, await stock(item.id)], [order.id, "PAID", 1]);
  assert.deepEqual(await notices(order.id), ["ORDER_CONFIRMED", "ORDER_DISPATCHED", "ORDER_DELIVERED"]);
});

test("duplicate cancellation requests and approvals restore every linked line exactly once", async () => {
  const [admin, buyer, itemA, itemB] = await Promise.all([actor("ADMIN"), actor("CUSTOMER"), product(3), product(4)]);
  await owner.cart.create({ data: { userId: buyer.user.id, items: { create: [
    { productId: itemA.id, quantity: 2 }, { productId: itemB.id, quantity: 1 },
  ] } } });
  const { order } = await buy(buyer);
  assert.deepEqual([await stock(itemA.id), await stock(itemB.id)], [1, 3]);
  const requests = await Promise.all([request(buyer, order, "CANCELLATION"), request(buyer, order, "CANCELLATION")]);
  assert.deepEqual(requests.map(result => result.statusCode).sort(), [201, 409]);
  const waiting = await read(order.id, buyer);
  assert.equal((await act(admin, waiting, "START_PROCESSING")).statusCode, 409);
  const requestId = waiting.supportRequests[0].id;
  const list = (await get("admin/orders?requestKind=CANCELLATION&requestStatus=REQUESTED&pageSize=1", admin)).json();
  assert.equal(list.orders[0].id, order.id);
  const attempt = () => act(admin, waiting, "APPROVE", { requestId, note: "Synthetic approval" });
  const approvals = await Promise.all([attempt(), attempt()]);
  assert.deepEqual(approvals.map(result => result.statusCode).sort(), [200, 409]);
  const completed = await read(order.id, buyer);
  assert.deepEqual([completed.status, completed.paymentStatus, completed.total, completed.supportRequests[0].status],
    ["CANCELLED", "PENDING", order.total, "APPROVED"]);
  assert.deepEqual([await stock(itemA.id), await stock(itemB.id)], [3, 4]);
  const correlationId = String(approvals.find(result => result.statusCode === 200)!.headers["x-request-id"]);
  assert.equal(await owner.orderStockRestoration.count({ where: { correlationId, kind: "CANCELLATION" } }), 2);
  assert.equal(await owner.adminAudit.count({ where: { correlationId, action: "order.review", outcome: "SUCCEEDED" } }), 1);
  assert.equal((await act(admin, completed, "APPROVE", { requestId, note: "Repeat" })).statusCode, 409);
  assert.deepEqual(await notices(order.id), ["ORDER_CONFIRMED", "ORDER_CANCELLED"]);
});

test("return review, inspection and resolution guard item ownership, quantities and duplicate restocking", async () => {
  const [admin, staff, buyer, item] = await Promise.all([actor("ADMIN"), actor("STAFF"), actor("CUSTOMER"), product(2)]);
  const { order } = await buy(buyer, item.id);
  const shipped = await dispatch(staff, buyer, order);
  const line = order.items[0].id;
  assert.equal((await request(buyer, shipped, "RETURN", { items: [{ orderItemId: line, quantity: 1 }] })).statusCode, 409);
  const delivered = await step(staff, buyer, shipped, "DELIVER", collection);
  for (const items of [[{ orderItemId: line, quantity: 2 }], [{ orderItemId: randomUUID(), quantity: 1 }]]) {
    assert.equal((await request(buyer, delivered, "RETURN", { items })).statusCode, 409);
  }
  const send = () => request(buyer, delivered, "RETURN", { items: [{ orderItemId: line, quantity: 1 }] });
  const submissions = await Promise.all([send(), send()]);
  assert.deepEqual(submissions.map(result => result.statusCode).sort(), [201, 409]);
  const waiting = await read(order.id, buyer);
  const requestId = waiting.supportRequests[0].id;
  assert.equal((await act(staff, waiting, "APPROVE", { requestId, note: "Forbidden" })).statusCode, 403);
  const approved = await step(admin, buyer, waiting, "APPROVE", { requestId, note: "Return authorised" });
  assert.equal((await act(admin, approved, "RESOLVE", { requestId, note: "Too early" })).statusCode, 409);
  assert.equal((await act(staff, approved, "INSPECT", { requestId, note: "Invalid inspection", items: [
    { orderItemId: line, acceptedQuantity: 0, restockQuantity: 1 },
  ] })).statusCode, 409);
  const inspected = await step(staff, buyer, approved, "INSPECT", { requestId, note: "Received and sellable", items: [
    { orderItemId: line, acceptedQuantity: 1, restockQuantity: 1 },
  ] });
  assert.equal(await stock(item.id), 1);
  assert.equal((await act(staff, inspected, "RESOLVE", { requestId, note: "Forbidden" })).statusCode, 403);
  const resolve = () => act(admin, inspected, "RESOLVE", { requestId, note: "Inspection accepted" });
  await owner.$executeRaw`ALTER TABLE admin_audit ADD CONSTRAINT test_return_rollback
    CHECK (action <> 'order.resolve' OR outcome <> 'SUCCEEDED') NOT VALID`;
  try {
    const failure = await resolve();
    assert.equal(failure.statusCode, 500, failure.body);
    assert.equal((await read(order.id, buyer)).supportRequests[0].status, "INSPECTED");
    assert.equal(await stock(item.id), 1);
    assert.equal(await owner.orderStockRestoration.count({ where: { orderItemId: line } }), 0);
    assert(!(await notices(order.id)).includes("RETURN_RESOLVED"));
  } finally { await owner.$executeRaw`ALTER TABLE admin_audit DROP CONSTRAINT test_return_rollback`; }
  const results = await Promise.all([resolve(), resolve()]);
  assert.deepEqual(results.map(result => result.statusCode).sort(), [200, 409]);
  const final = await read(order.id, buyer);
  assert.deepEqual([final.status, final.paymentStatus, final.supportRequests[0].status, final.supportRequests[0].refundPending, await stock(item.id)],
    ["DELIVERED", "PAID", "RESOLVED", true, 2]);
  assert.equal("inspectionNote" in final.supportRequests[0], false);
  assert.equal(await owner.orderStockRestoration.count({ where: { orderItemId: line, kind: "RETURN" } }), 1);
  await assert.rejects(owner.$executeRaw`TRUNCATE order_stock_restorations`, /append-only/);
  assert.deepEqual(await notices(order.id), ["ORDER_CONFIRMED", "ORDER_DISPATCHED", "ORDER_DELIVERED",
    "RETURN_APPROVED", "RETURN_RESOLVED"]);
});

test("rejection reopens fulfilment and old deliveries cannot start returns", async () => {
  const [admin, buyer, item] = await Promise.all([actor("ADMIN"), actor("CUSTOMER"), product(2)]);
  const { order } = await buy(buyer, item.id);
  const created = await request(buyer, order, "CANCELLATION");
  assert.equal(created.statusCode, 201, created.body);
  const awaiting = await read(order.id, buyer);
  const rejected = await step(admin, buyer, awaiting, "REJECT", { requestId: created.json().id, note: "Synthetic rejection" });
  assert.equal(rejected.status, "CONFIRMED");
  assert.equal(rejected.supportRequests[0].status, "REJECTED");
  assert.equal((await request(buyer, rejected, "CANCELLATION")).statusCode, 409);
  const shipped = await dispatch(admin, buyer, rejected);
  await step(admin, buyer, shipped, "DELIVER", collection);
  const aged = await owner.order.update({ where: { id: order.id }, data: { deliveredAt: new Date(Date.now() - 15 * 86_400_000) } });
  assert.equal((await request(buyer, { id: aged.id, updatedAt: aged.updatedAt.toISOString() }, "RETURN", {
    items: [{ orderItemId: order.items[0].id, quantity: 1 }],
  })).statusCode, 409);
  assert.equal(await stock(item.id), 1);
});

test("audit failure rolls back cancellation and a later checkout can race a valid restoration", async () => {
  const [admin, buyer, second, item] = await Promise.all([actor("ADMIN"), actor("CUSTOMER"), actor("CUSTOMER"), product(2)]);
  const { order } = await buy(buyer, item.id);
  await owner.$executeRaw`ALTER TABLE admin_audit ADD CONSTRAINT test_order_rollback
    CHECK (action <> 'order.cancel' OR outcome <> 'SUCCEEDED') NOT VALID`;
  try {
    const failure = await act(admin, order, "CANCEL", { note: "Synthetic rollback" });
    assert.equal(failure.statusCode, 500, failure.body);
    assert.equal(failure.json().message, "An unexpected error occurred.");
    assert.equal((await read(order.id, buyer)).status, "CONFIRMED");
    assert.equal(await stock(item.id), 1);
    assert.equal(await owner.orderStockRestoration.count({ where: { orderItemId: order.items[0].id } }), 0);
    assert.deepEqual(await notices(order.id), ["ORDER_CONFIRMED"]);
  } finally { await owner.$executeRaw`ALTER TABLE admin_audit DROP CONSTRAINT test_order_rollback`; }
  const [cancelled] = await Promise.all([act(admin, order, "CANCEL", { note: "Synthetic cancellation" }), buy(second, item.id)]);
  assert.equal(cancelled.statusCode, 200, cancelled.body);
  assert.equal(await stock(item.id), 1);
});

test("variant COD cancellation and return restore the purchased colour exactly once after archival", async () => {
  const [admin, staff, buyer, base] = await Promise.all([actor("ADMIN"), actor("STAFF"), actor("CUSTOMER"), product(1)]);
  const { order: legacyOrder } = await buy(buyer, base.id);
  const { variants: [blue, white] } = await owner.product.update({ where: { id: base.id }, data: {
    hasVariants: true, variants: { create: [
      { sku: `${base.sku}-BLUE`, colourName: "Blue", colourHex: "#295AB2", stockQuantity: 2 },
      { sku: `${base.sku}-WHITE`, colourName: "White", colourHex: "#FFFFFF", stockQuantity: 4 },
    ] },
  }, include: { variants: { orderBy: { sku: "asc" } } } });
  assert(blue && white);
  const quantities = async () => [await stock(base.id), ...await Promise.all([blue, white].map(async variant =>
    (await owner.productVariant.findUniqueOrThrow({ where: { id: variant.id } })).stockQuantity))];
  const choose = async () => {
    const selection = { productId: base.id, variantId: blue.id, quantity: 1 };
    const quote = await post("orders/direct-quote", buyer, selection);
    assert.equal(quote.statusCode, 200, quote.body);
    const response = await post("orders", buyer, { ...checkout, directPurchase: { ...selection, quoteToken: quote.json().quoteToken } }, randomUUID());
    assert.equal(response.statusCode, 201, response.body);
    return response.json().order;
  };
  const cancellable = await choose();
  const returnable = await choose();
  assert.deepEqual(await quantities(), [0, 0, 4]);

  await owner.productVariant.update({ where: { id: blue.id }, data: { isActive: false } });
  await step(admin, buyer, cancellable, "CANCEL", { note: "Synthetic cancellation" });
  assert.equal((await act(admin, cancellable, "CANCEL", { note: "Duplicate cancellation" })).statusCode, 409);
  assert.deepEqual(await quantities(), [0, 1, 4]);

  const shipped = await dispatch(staff, buyer, returnable);
  const delivered = await step(staff, buyer, shipped, "DELIVER", collection);
  const orderItemId = delivered.items[0].id;
  const submitted = await request(buyer, delivered, "RETURN", { items: [{ orderItemId, quantity: 1 }] });
  assert.equal(submitted.statusCode, 201, submitted.body);
  const requestId = submitted.json().id;
  const approved = await step(admin, buyer, await read(delivered.id, buyer), "APPROVE", { requestId, note: "Accepted" });
  const inspected = await step(staff, buyer, approved, "INSPECT", { requestId, note: "Sellable",
    items: [{ orderItemId, acceptedQuantity: 1, restockQuantity: 1 }] });
  const resolved = await step(admin, buyer, inspected, "RESOLVE", { requestId, note: "Restored" });
  assert.equal((await act(admin, resolved, "RESOLVE", { requestId, note: "Duplicate resolution" })).statusCode, 409);
  assert.deepEqual(await quantities(), [0, 2, 4]);
  const ledger = await owner.orderStockRestoration.findMany({
    where: { variantId: blue.id }, orderBy: { kind: "asc" },
  });
  assert.deepEqual(ledger.map(entry => [entry.kind, entry.productId, entry.quantity, entry.previous, entry.resulting]),
    [["CANCELLATION", base.id, 1, 0, 1], ["RETURN", base.id, 1, 1, 2]]);
  await step(admin, buyer, await read(legacyOrder.id, buyer), "CANCEL", { note: "Legacy stock restoration" });
  assert.deepEqual(await quantities(), [1, 2, 4]);
});
