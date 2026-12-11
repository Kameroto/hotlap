import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import type { UserRole } from "../src/generated/prisma/client.js";
import { requireOrderTestDatabase } from "./order-test-database.js";

let owner: InstanceType<typeof import("../src/generated/prisma/client.js").PrismaClient>;
let runtime: typeof import("../src/lib/prisma.js").prisma;
let app: Awaited<ReturnType<typeof import("../src/app.js").buildApp>>;

before(async () => {
  await requireOrderTestDatabase();
  const url = new URL(process.env.DATABASE_URL!);
  const { PrismaClient } = await import("../src/generated/prisma/client.js");
  owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.href }) });
  url.username = "hotlap_213_runtime";
  process.env.DATABASE_URL = url.href;
  ({ prisma: runtime } = await import("../src/lib/prisma.js"));
  const identity = await runtime.$queryRaw`
    SELECT current_user AS role, inet_client_addr() IS NULL AS socket,
      pg_has_role('hotlap_4c3_owner', 'MEMBER') AS owner_member
  `;
  assert.deepEqual(identity, [{ role: "hotlap_213_runtime", socket: true, owner_member: false }]);
  const { buildApp } = await import("../src/app.js");
  app = await buildApp();
});

after(async () => {
  try { await app?.close(); } finally { await Promise.all([owner?.$disconnect(), runtime?.$disconnect()]); }
});

async function actor(role: UserRole, mfaAt: Date | null = new Date(), claimedRole = role) {
  const user = await owner.user.create({ data: {
    email: `${randomUUID()}@example.invalid`, firstName: "Synthetic", lastName: "Operator",
    passwordHash: "synthetic-only", emailVerifiedAt: new Date(),
    role: role === "ADMIN" ? "CUSTOMER" : role,
  } });
  if (role === "ADMIN") await owner.$executeRaw`SELECT set_bootstrap_admin(${user.id}::uuid, true, ${randomUUID()}::uuid)`;
  const session = await owner.session.create({ data: {
    userId: user.id, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 300_000), operatorMfaAt: mfaAt,
  } });
  return { user, session, headers: { authorization: `Bearer ${app.jwt.sign({
    sub: user.id, sid: session.id, email: user.email, role: claimedRole,
  })}` } };
}

type Actor = Awaited<ReturnType<typeof actor>>;
function admin(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, actor?: Actor, payload?: object) {
  return app.inject({ method, url: `/api/v1/admin/${path}`, ...(actor && { headers: actor.headers }), ...(payload && { payload }) });
}

function categoryFields() {
  return { name: "Synthetic category", slug: randomUUID(), description: null, isActive: true, sortOrder: 1 };
}

function productFields(categoryId: string) {
  const slug = randomUUID();
  return { categoryId, slug, sku: slug, name: `Synthetic Product ${slug}`, brand: "Synthetic", price: "600.00",
    compareAtPrice: "750.00", shortDescription: "Synthetic summary", description: "Synthetic description",
    lowStockThreshold: 3, isFeatured: true, specifications: { Material: "Aluminium" },
    images: [{ url: "/products/fixture.webp", alt: "Synthetic product" }] };
}

async function fixture(stockQuantity: number) {
  const category = await owner.category.create({ data: categoryFields() });
  const { images, ...data } = productFields(category.id);
  return owner.product.create({ data: { ...data, stockQuantity, status: "ACTIVE", images: { create: images } } });
}

async function auditOf(response: { headers: Record<string, unknown> }) {
  return owner.adminAudit.findFirstOrThrow({ where: { correlationId: String(response.headers["x-request-id"]) } });
}

function adjust(item: { stockQuantity: number; updatedAt: Date }, delta: number, reason = "Synthetic count") {
  return { delta, reason, expectedQuantity: item.stockQuantity, updatedAt: item.updatedAt.toISOString() };
}

test("admin catalogue checks live role, recent MFA and session on every request", async () => {
  const [customer, staleAdmin, staff] = await Promise.all([
    actor("CUSTOMER", new Date(), "ADMIN"), actor("ADMIN", new Date(Date.now() - 16 * 60_000)), actor("STAFF"),
  ]);
  assert.equal((await admin("GET", "products")).statusCode, 401);
  assert.equal((await admin("GET", "products", customer)).statusCode, 403);
  assert.equal((await admin("GET", "products", staleAdmin)).json().code, "OPERATOR_MFA_REQUIRED");
  const list = await admin("GET", "products", staff);
  assert.equal(list.statusCode, 200, list.body);
  assert.equal(list.headers["cache-control"], "no-store");
  assert.equal(list.json().canManageCatalogue, false);
  const denied = await admin("POST", "categories", staff, categoryFields());
  assert.equal(denied.statusCode, 403);
  assert.equal((await auditOf(denied)).outcome, "DENIED");
  const item = await fixture(2);
  for (const [method, path, body] of [
    ["POST", "products", productFields(item.categoryId)],
    ["PUT", `products/${item.id}`, {}], ["PATCH", `products/${item.id}/status`, {}],
    ["PUT", `categories/${item.categoryId}`, {}],
  ] as const) assert.equal((await admin(method, path, staff, body)).statusCode, 403);
  await owner.session.update({ where: { id: staff.session.id }, data: { revokedAt: new Date() } });
  assert.equal((await admin("POST", `products/${item.id}/stock-adjustments`, staff, adjust(item, 1))).statusCode, 401);
});

test("restricted runtime manages validated categories and products without deleting references", async () => {
  const operator = await actor("ADMIN");
  const categoryData = categoryFields();
  const createdCategory = await admin("POST", "categories", operator, categoryData);
  assert.equal(createdCategory.statusCode, 201, createdCategory.body);
  const category = createdCategory.json();
  assert.equal((await admin("POST", "categories", operator, categoryData)).statusCode, 409);
  const data = productFields(category.id);
  for (const payload of [{ ...data, stockQuantity: 9 }, { ...data, compareAtPrice: "599.99" },
    { ...data, images: [{ url: "https://example.invalid/a.jpg", alt: "Invalid" }] }]) {
    const invalid = await admin("POST", "products", operator, payload);
    assert.equal(invalid.statusCode, 400);
    assert.equal(invalid.json().code, "VALIDATION_ERROR");
    assert.ok(invalid.json().details.length);
  }
  assert.equal((await admin("POST", "products", operator, { ...data, categoryId: randomUUID() })).statusCode, 400);
  const created = await admin("POST", "products", operator, data);
  assert.equal(created.statusCode, 201, created.body);
  const { id } = created.json();
  assert.equal((await auditOf(created)).resource, `product:${id}`);
  assert.equal((await admin("POST", "products", operator, { ...data, slug: randomUUID() })).statusCode, 409);
  const second = await admin("POST", "products", operator, productFields(category.id));
  assert.equal(second.statusCode, 201, second.body);
  const query = `products?search=Synthetic&categoryId=${category.id}&status=DRAFT&stock=out&pageSize=1`;
  const first = (await admin("GET", query, operator)).json();
  const next = (await admin("GET", `${query}&page=2`, operator)).json();
  assert.equal(first.pagination.totalItems, 2);
  assert.notEqual(first.products[0].id, next.products[0].id);
  assert.equal((await admin("GET", `products?search=${data.slug}&featured=true`, operator)).json().products[0].id, id);
  const path = `products/${id}`;
  const draft = (await admin("GET", path, operator)).json().product;
  assert.equal(draft.status, "DRAFT");
  const edit = { ...data, price: "620.00", images: [{ url: "/images/replacement.png", alt: "Replacement" }], updatedAt: draft.updatedAt };
  const edited = await admin("PUT", path, operator, edit);
  assert.equal(edited.statusCode, 200, edited.body);
  assert.equal((await admin("PUT", path, operator, edit)).statusCode, 409);
  const current = (await admin("GET", path, operator)).json().product;
  assert.equal(current.images[0].url, "/images/replacement.png");
  assert.equal(current.price, 620);
  const published = await admin("PATCH", `${path}/status`, operator, { active: true, updatedAt: current.updatedAt });
  assert.equal(published.statusCode, 200, published.body);
  assert.equal((await app.inject({ url: `/api/v1/products/${data.slug}` })).statusCode, 200);
  const disableCategory = { ...categoryData, isActive: false, updatedAt: category.updatedAt };
  assert.equal((await admin("PUT", `categories/${category.id}`, operator, disableCategory)).statusCode, 409);
  const archived = await admin("PATCH", `${path}/status`, operator, {
    active: false, updatedAt: (await admin("GET", path, operator)).json().product.updatedAt,
  });
  assert.equal(archived.statusCode, 200, archived.body);
  assert.equal((await app.inject({ url: `/api/v1/products/${data.slug}` })).statusCode, 404);
  assert.equal((await admin("PUT", `categories/${category.id}`, operator, disableCategory)).statusCode, 200);
  assert.equal((await admin("PATCH", `${path}/status`, operator, {
    active: true, updatedAt: (await admin("GET", path, operator)).json().product.updatedAt,
  })).statusCode, 400);
  await assert.rejects(runtime.$executeRaw`DELETE FROM products WHERE id = ${id}`, /permission denied/);
  await assert.rejects(runtime.$executeRaw`DELETE FROM categories WHERE id = ${category.id}`, /permission denied/);
});

test("inventory contention yields one adjustment and rolls back when success auditing fails", async () => {
  const [operator, item] = await Promise.all([actor("STAFF"), fixture(3)]);
  const path = `products/${item.id}/stock-adjustments`;
  assert.equal((await admin("POST", path, operator, adjust(item, -1, "  "))).statusCode, 400);
  assert.equal((await admin("POST", path, operator, adjust(item, -4))).statusCode, 409);
  const result = await Promise.all([admin("POST", path, operator, adjust(item, -2)), admin("POST", path, operator, adjust(item, -2))]);
  assert.deepEqual(result.map(response => response.statusCode).sort(), [200, 409]);
  const saved = result.find(response => response.statusCode === 200)!;
  const event = await auditOf(saved);
  assert.equal(event.outcome, "SUCCEEDED");
  assert.equal(event.actor, operator.user.id);
  const entries = await owner.inventoryAdjustment.findMany({ where: { productId: item.id } });
  assert.equal(entries.length, 1);
  assert.deepEqual([entries[0]!.previous, entries[0]!.quantity, entries[0]!.delta, entries[0]!.reason, entries[0]!.correlationId],
    [3, 1, -2, "Synthetic count", event.correlationId]);
  const current = await owner.product.findUniqueOrThrow({ where: { id: item.id } });
  assert.equal(current.stockQuantity, 1);
  assert.equal((await admin("GET", `products?stock=low&categoryId=${item.categoryId}`, operator)).json().products[0].id, item.id);
  await owner.$executeRaw`ALTER TABLE admin_audit ADD CONSTRAINT test_inventory_rollback
    CHECK (action <> 'inventory.adjust' OR outcome <> 'SUCCEEDED') NOT VALID`;
  try {
    const failed = await admin("POST", path, operator, adjust(current, 1));
    assert.equal(failed.statusCode, 500, failed.body);
    assert.equal(failed.json().message, "An unexpected error occurred.");
    assert.equal((await auditOf(failed)).outcome, "FAILED");
    assert.equal((await owner.product.findUniqueOrThrow({ where: { id: item.id } })).stockQuantity, 1);
    assert.equal(await owner.inventoryAdjustment.count({ where: { productId: item.id } }), 1);
  } finally { await owner.$executeRaw`ALTER TABLE admin_audit DROP CONSTRAINT test_inventory_rollback`; }
  await assert.rejects(runtime.$executeRaw`UPDATE products SET "stockQuantity" = -1 WHERE id = ${item.id}`, /products_nonnegative_stock/);
  await assert.rejects(runtime.$executeRaw`UPDATE inventory_adjustments SET reason = 'Changed'`, /permission denied/);
  await assert.rejects(owner.$executeRaw`TRUNCATE inventory_adjustments`, /append-only/);
});

test("checkout races manual inventory and retains order snapshots across catalogue edits", async () => {
  const [operator, customer, item] = await Promise.all([actor("ADMIN"), actor("CUSTOMER", null), fixture(1)]);
  const path = `products/${item.id}`;
  const adjustPath = `${path}/stock-adjustments`;
  const purchase = () => app.inject({ method: "POST", url: "/api/v1/orders",
    headers: { ...customer.headers, "idempotency-key": randomUUID() }, payload: {
      deliveryAddress: { recipientName: "Synthetic Customer", phone: "9000000000", addressLine1: "1 Synthetic Road",
        city: "Pune", state: "Maharashtra", postalCode: "411001", country: "India" },
      paymentMethod: "CASH_ON_DELIVERY", shippingMethod: "STANDARD", directPurchase: { productId: item.id, quantity: 1 },
    },
  });
  const [stockResult, checkoutResult] = await Promise.all([admin("POST", adjustPath, operator, adjust(item, -1)), purchase()]);
  assert([[200, 409], [409, 201]].some(([stock, checkout]) => stock === stockResult.statusCode && checkout === checkoutResult.statusCode),
    `${stockResult.statusCode} / ${checkoutResult.statusCode}`);
  const depleted = await owner.product.findUniqueOrThrow({ where: { id: item.id } });
  assert.equal(depleted.stockQuantity, 0);
  const added = await admin("POST", adjustPath, operator, adjust(depleted, 1));
  assert.equal(added.statusCode, 200, added.body);
  const restocked = await owner.product.findUniqueOrThrow({ where: { id: item.id } });
  const order = await purchase();
  assert.equal(order.statusCode, 201, order.body);
  assert.equal((await admin("POST", adjustPath, operator, adjust(restocked, 1))).statusCode, 409);
  const current = await owner.product.findUniqueOrThrow({ where: { id: item.id } });
  const renamed = { ...productFields(item.categoryId), name: "Renamed synthetic product", price: "700.00", updatedAt: current.updatedAt.toISOString() };
  const editResult = await admin("PUT", path, operator, renamed);
  assert.equal(editResult.statusCode, 200, editResult.body);
  const orderId = order.json().order.id;
  const readOrder = async () => (await app.inject({ url: `/api/v1/orders/${orderId}`, headers: customer.headers })).json().order.items[0];
  const line = await readOrder();
  assert.deepEqual([line.productName, line.productSlug, line.unitPrice, line.currentProductSlug], [item.name, item.slug, 600, renamed.slug]);
  const revision = (await admin("GET", path, operator)).json().product.updatedAt;
  assert.equal((await admin("PATCH", `${path}/status`, operator, { active: false, updatedAt: revision })).statusCode, 200);
  assert.equal((await readOrder()).currentProductSlug, null);
  assert.equal((await owner.orderItem.findFirstOrThrow({ where: { orderId } })).productId, item.id);
});

test("variant catalogue checks revisions, shared SKUs, authorization and transactional stock auditing", async () => {
  const [operator, staff, item, occupied] = await Promise.all([actor("ADMIN"), actor("STAFF"), fixture(0), fixture(3)]);
  const fields = { sku: `${item.sku}-BLUE`, colourName: "Blue", colourHex: "#2855b5", priceOverride: "700",
    images: [], updatedAt: item.updatedAt.toISOString() };
  const path = `products/${item.id}/variants`;
  assert.equal((await admin("POST", path, staff, fields)).statusCode, 403);
  assert.equal((await admin("POST", path, operator, { ...fields, sku: item.sku })).statusCode, 409);
  assert.equal((await admin("POST", `products/${occupied.id}/variants`, operator,
    { ...fields, updatedAt: occupied.updatedAt.toISOString() })).statusCode, 409);
  const created = await admin("POST", path, operator, fields);
  assert.equal(created.statusCode, 201, created.body);
  assert.equal((await auditOf(created)).action, "catalogue.variant.create");
  const variant = created.json();
  assert.equal(variant.stockQuantity, 0);
  assert.equal(variant.colourHex, "#2855B5");
  assert.equal((await admin("POST", path, operator, fields)).statusCode, 409);
  assert.equal((await admin("POST", "products", operator, { ...productFields(item.categoryId), sku: variant.sku })).statusCode, 409);
  const variantPath = `${path}/${variant.id}`;
  const adjustment = { delta: 3, expectedQuantity: 0, updatedAt: variant.updatedAt, reason: "Synthetic count" };
  await owner.$executeRaw`ALTER TABLE admin_audit ADD CONSTRAINT test_variant_stock_audit
    CHECK (action <> 'inventory.adjust' OR outcome <> 'SUCCEEDED') NOT VALID`;
  try {
    assert.equal((await admin("POST", `${variantPath}/stock-adjustments`, staff, adjustment)).statusCode, 500);
    assert.equal((await owner.productVariant.findUniqueOrThrow({ where: { id: variant.id } })).stockQuantity, 0);
    assert.equal(await owner.inventoryAdjustment.count({ where: { variantId: variant.id } }), 0);
  } finally { await owner.$executeRaw`ALTER TABLE admin_audit DROP CONSTRAINT test_variant_stock_audit`; }
  const adjusted = await admin("POST", `${variantPath}/stock-adjustments`, staff, adjustment);
  assert.equal(adjusted.statusCode, 200, adjusted.body);
  assert.equal(adjusted.json().variantId, variant.id);
  assert.equal((await admin("PUT", variantPath, operator, { ...fields, updatedAt: variant.updatedAt })).statusCode, 409);
  const current = await owner.productVariant.findUniqueOrThrow({ where: { id: variant.id } });
  const edited = await admin("PUT", variantPath, operator, { ...fields, priceOverride: null, updatedAt: current.updatedAt.toISOString() });
  assert.equal(edited.statusCode, 200, edited.body);
  const fresh = await owner.productVariant.findUniqueOrThrow({ where: { id: variant.id } });
  assert.equal((await admin("PATCH", `${variantPath}/status`, operator, { active: false, updatedAt: fresh.updatedAt.toISOString() })).statusCode, 200);
  const detail = (await admin("GET", `products/${item.id}`, staff)).json();
  assert.deepEqual([detail.product.stockQuantity, detail.variants[0].stockQuantity, detail.variants[0].isActive,
    detail.variants[0].priceOverride], [0, 3, false, null]);
});
