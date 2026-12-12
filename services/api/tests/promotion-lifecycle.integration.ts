import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { after, before, test } from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import type { Prisma, PrismaClient, PromotionalBanner, PromotionalBannerStatus, UserRole } from "../src/generated/prisma/client.js";
import { approvedBannerImages } from "../src/promotions/artwork.js";
import { requireOrderTestDatabase } from "./order-test-database.js";

const storefront = "http://127.0.0.1:3100";
const oldRevision = new Date("2025-01-01T00:00:00.000Z");
let owner: PrismaClient;
let runtime: PrismaClient;
let worker: PrismaClient;
let app: Awaited<ReturnType<typeof import("../src/app.js").buildApp>>;
let productId: string;
let admin: Awaited<ReturnType<typeof operator>>;

before(async () => {
  await requireOrderTestDatabase();
  const url = new URL(process.env.DATABASE_URL!);
  url.port = process.env.HOTLAP_ORDER_TEST_PORT!;
  url.searchParams.delete("port");
  const { PrismaClient } = await import("../src/generated/prisma/client.js");
  const client = () => new PrismaClient({ adapter: new PrismaPg({ connectionString: url.href }) });
  owner = client();
  assert.equal(await owner.promotionalBanner.count(), 0, "Use a fresh disposable fixture database.");
  const category = await owner.category.create({ data: { name: "Lifecycle fixtures", slug: "lifecycle-fixtures" } });
  const product = await owner.product.create({ data: {
    name: "Fixture car", slug: "fixture-car", sku: "LIFECYCLE-FIXTURE", brand: "Fixture",
    shortDescription: "Illustrative car", description: "Illustrative car", price: 1200,
    categoryId: category.id, stockQuantity: 5, status: "ACTIVE",
  } });
  productId = product.id;
  url.username = "hotlap_222_worker";
  worker = client();
  url.username = "hotlap_213_runtime";
  process.env.DATABASE_URL = url.href;
  process.env.WEB_ORIGIN = storefront;
  delete process.env.WORKER_DATABASE_URL;
  ({ prisma: runtime } = await import("../src/lib/prisma.js"));
  const { buildApp } = await import("../src/app.js");
  app = await buildApp({}, { onlineEnabled: false });
  admin = await operator("ADMIN");
});

after(async () => {
  try { await app?.close(); }
  finally { await Promise.all([owner?.$disconnect(), runtime?.$disconnect(), worker?.$disconnect()]); }
});

async function operator(role: UserRole, minutesSinceMfa = 0) {
  const user = await owner.user.create({ data: {
    email: `${randomUUID()}@example.invalid`, firstName: "Fixture", lastName: "User", passwordHash: "fixture-only",
    emailVerifiedAt: new Date(), role: role === "ADMIN" ? "CUSTOMER" : role,
  } });
  if (role === "ADMIN") {
    await owner.$executeRaw`SELECT set_bootstrap_admin(${user.id}::uuid, true, ${randomUUID()}::uuid)`;
  }
  const session = await owner.session.create({ data: { userId: user.id, tokenHash: randomUUID(),
    expiresAt: new Date(Date.now() + 300_000), operatorMfaAt: new Date(Date.now() - minutesSinceMfa * 60_000) } });
  const token = app.jwt.sign({ sub: user.id, sid: session.id, email: user.email, role });
  return { userId: user.id, sessionId: session.id, headers: { authorization: `Bearer ${token}`, origin: storefront } };
}

function fixture(status: PromotionalBannerStatus) {
  const [imageUrl] = approvedBannerImages;
  assert.ok(imageUrl);
  return owner.promotionalBanner.create({ data: {
    productId, imageUrl, heading: `${status} fixture`, description: "Illustrative promotion",
    ctaLabel: "See details", priority: 42, status, createdAt: oldRevision, updatedAt: oldRevision,
    startsAt: new Date("2030-01-01T10:00:00.000Z"), endsAt: new Date("2030-01-01T12:00:00.000Z"),
  } });
}

function content({ productId, imageUrl, heading, description, ctaLabel, priority }: PromotionalBanner) {
  return { productId, imageUrl, heading, description, ctaLabel, priority };
}

function action(kind: "restore" | "duplicate", banner: PromotionalBanner,
  headers: Record<string, string> = admin.headers,
  payload = { updatedAt: banner.updatedAt, ...(kind === "restore" && { confirmed: true }) }) {
  return app.inject({ method: "POST", url: `/api/v1/admin/promotions/${banner.id}/${kind}`, headers, payload });
}

function update(banner: PromotionalBanner) {
  return app.inject({ method: "PUT", url: `/api/v1/admin/promotions/${banner.id}`, headers: admin.headers,
    payload: { ...content(banner), status: "ACTIVE", updatedAt: banner.updatedAt, startsAt: null, endsAt: null } });
}

async function publicIds() {
  const response = await app.inject({ method: "GET", url: "/api/v1/promotions" });
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.headers["cache-control"], "no-store");
  return response.json<{ banners: { id: string }[] }>().banners.map(banner => banner.id);
}

async function auditFor(reply: { headers: Record<string, unknown> }) {
  const correlationId = String(reply.headers["x-request-id"]);
  const audits = await owner.adminAudit.findMany({ where: { correlationId } });
  assert.equal(audits.length, 1);
  return audits[0]!;
}

test("restore requires confirmation, rejects archived edits and preserves identity until explicit activation", async () => {
  const source = await fixture("ARCHIVED");
  const edit = await update(source);
  assert.equal(edit.statusCode, 409, edit.body);
  assert.match(edit.json().message, /read-only/);
  assert.equal((await action("restore", source, admin.headers, { updatedAt: source.updatedAt })).statusCode, 400);
  assert.equal((await action("restore", source, admin.headers, { updatedAt: source.updatedAt, confirmed: false })).statusCode, 400);
  assert.deepEqual(await owner.promotionalBanner.findUnique({ where: { id: source.id } }), source);
  assert.ok(!(await publicIds()).includes(source.id));

  const response = await action("restore", source);
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.json().id, source.id);
  const restored = await owner.promotionalBanner.findUniqueOrThrow({ where: { id: source.id } });
  assert.deepEqual(restored, { ...source, status: "INACTIVE", startsAt: null, endsAt: null, updatedAt: restored.updatedAt });
  assert.ok(restored.updatedAt > source.updatedAt);
  const audit = await auditFor(response);
  assert.equal(audit.action, "promotion.restore");
  assert.equal(audit.resource, `banner:${source.id}`);
  assert.equal(audit.outcome, "SUCCEEDED");
  assert.equal(audit.actor, admin.userId);
  assert.equal((await action("restore", restored)).statusCode, 409);
  assert.ok(!(await publicIds()).includes(source.id));
  assert.equal((await update(restored)).statusCode, 200);
  assert.ok((await publicIds()).includes(source.id));
});

for (const status of ["ACTIVE", "INACTIVE", "ARCHIVED"] as const) {
  test(`duplicate ${status} copies content into a fresh inactive record and audits both IDs`, async () => {
    const source = await fixture(status);
    const response = await action("duplicate", source);
    assert.equal(response.statusCode, 201, response.body);
    const id = response.json().id;
    assert.notEqual(id, source.id);
    const copy = await owner.promotionalBanner.findUniqueOrThrow({ where: { id } });
    assert.deepEqual(content(copy), content(source));
    assert.equal(copy.status, "INACTIVE");
    assert.equal(copy.startsAt, null);
    assert.equal(copy.endsAt, null);
    assert.ok(copy.createdAt > source.createdAt);
    assert.ok(copy.updatedAt > source.updatedAt);
    assert.deepEqual(await owner.promotionalBanner.findUnique({ where: { id: source.id } }), source);
    const audit = await auditFor(response);
    assert.equal(audit.action, "promotion.duplicate");
    assert.equal(audit.resource, `banner:${id} source=banner:${source.id}`);
    assert.equal(audit.outcome, "SUCCEEDED");
    assert.equal(audit.actor, admin.userId);
    assert.ok(!(await publicIds()).includes(id));
    assert.equal((await update(copy)).statusCode, 200);
    assert.ok((await publicIds()).includes(id));
  });
}

test("stale restore, duplicate and edit revisions cannot change a banner", async () => {
  const source = await fixture("ARCHIVED");
  const before = await owner.promotionalBanner.count();
  const responses = await Promise.all([action("restore", source), action("restore", source)]);
  assert.deepEqual(responses.map(reply => reply.statusCode).sort(), [200, 409]);
  const duplicate = await action("duplicate", source);
  assert.equal(duplicate.statusCode, 409, duplicate.body);
  assert.match(duplicate.json().message, /record changed/);
  assert.equal((await update(source)).statusCode, 409);
  assert.equal(await owner.promotionalBanner.count(), before);
});

async function waitForBlockedRequest(tx: Prisma.TransactionClient) {
  const deadline = Date.now() + 2500;
  while (Date.now() < deadline) {
    const [probe] = await tx.$queryRaw<{ blocked: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid))) AS blocked
    `;
    if (probe?.blocked) return;
    await delay(20);
  }
  assert.fail("Request did not wait on the fixture transaction.");
}

test("duplication waits for an in-flight source edit and rejects the old revision", async () => {
  const source = await fixture("ACTIVE");
  const count = await owner.promotionalBanner.count();
  let request!: ReturnType<typeof action>;
  await owner.$transaction(async tx => {
    await tx.promotionalBanner.update({ where: { id: source.id }, data: { heading: "Concurrent fixture edit" } });
    request = action("duplicate", source).then(response => response);
    await waitForBlockedRequest(tx);
  });
  const response = await request;
  assert.equal(response.statusCode, 409, response.body);
  assert.equal(await owner.promotionalBanner.count(), count);
});

test("restore and duplicate reject unauthorized roles, stale MFA and cross-origin requests", async () => {
  const source = await fixture("ARCHIVED");
  const count = await owner.promotionalBanner.count();
  const [staff, customer, expiredMfa] = await Promise.all([operator("STAFF"), operator("CUSTOMER"), operator("ADMIN", 16)]);
  for (const kind of ["restore", "duplicate"] as const) {
    assert.equal((await action(kind, source, {})).statusCode, 401);
    for (const { headers } of [staff, customer]) {
      assert.equal((await action(kind, source, headers)).json().code, "FORBIDDEN");
    }
    assert.equal((await action(kind, source, expiredMfa.headers)).json().code, "OPERATOR_MFA_REQUIRED");
    const { authorization } = admin.headers;
    const crossOrigin = await action(kind, source, { authorization, origin: "http://127.0.0.1:3999" });
    assert.equal(crossOrigin.json().code, "ORIGIN_FORBIDDEN");
    const crossSite = await action(kind, source, { authorization, "sec-fetch-site": "cross-site" });
    assert.equal(crossSite.json().code, "ORIGIN_FORBIDDEN");
  }
  assert.equal(await owner.promotionalBanner.count(), count);
  assert.deepEqual(await owner.promotionalBanner.findUnique({ where: { id: source.id } }), source);
});

test("mutation rechecks a session revoked between its outer guard and transaction", async () => {
  const source = await fixture("ARCHIVED");
  const operatorSession = await operator("ADMIN");
  let request!: ReturnType<typeof action>;
  await owner.$transaction(async tx => {
    await tx.session.update({ where: { id: operatorSession.sessionId }, data: { revokedAt: new Date() } });
    request = action("restore", source, operatorSession.headers).then(response => response);
    await waitForBlockedRequest(tx);
  });
  const response = await request;
  assert.equal(response.statusCode, 403, response.body);
  assert.match(response.json().message, /authorization changed/);
  assert.equal((await auditFor(response)).outcome, "DENIED");
  assert.deepEqual(await owner.promotionalBanner.findUnique({ where: { id: source.id } }), source);
});

test("an audit insert failure rolls back restore and duplicate", async () => {
  const source = await fixture("ARCHIVED");
  const count = await owner.promotionalBanner.count();
  await owner.$executeRaw`ALTER TABLE admin_audit ADD CONSTRAINT lifecycle_fixture_reject_success
    CHECK (outcome <> 'SUCCEEDED' OR action NOT IN ('promotion.restore', 'promotion.duplicate')) NOT VALID`;
  try {
    for (const kind of ["restore", "duplicate"] as const) {
      const response = await action(kind, source);
      assert.equal(response.statusCode, 500, response.body);
      const audit = await auditFor(response);
      assert.equal(audit.outcome, "FAILED");
      assert.equal(audit.resource, `banner:${source.id}`);
      assert.equal(await owner.promotionalBanner.count(), count);
      assert.deepEqual(await owner.promotionalBanner.findUnique({ where: { id: source.id } }), source);
    }
  } finally {
    await owner.$executeRaw`ALTER TABLE admin_audit DROP CONSTRAINT lifecycle_fixture_reject_success`;
  }
});

test("runtime grants preserve banner identity and prohibit hard deletion", async () => {
  const source = await fixture("ARCHIVED");
  const response = await app.inject({ method: "DELETE", url: `/api/v1/admin/promotions/${source.id}`, headers: admin.headers });
  assert.equal(response.statusCode, 404, response.body);
  await assert.rejects(runtime.$executeRaw`DELETE FROM promotional_banners WHERE id = ${source.id}`, /permission denied/i);
  await assert.rejects(runtime.$executeRaw`UPDATE promotional_banners SET "createdAt" = now() WHERE id = ${source.id}`, /permission denied/i);
  await assert.rejects(runtime.$executeRaw`UPDATE promotional_banners SET id = ${randomUUID()} WHERE id = ${source.id}`, /permission denied/i);
  await assert.rejects(worker.promotionalBanner.count(), /permission denied/i);
  assert.deepEqual(await owner.promotionalBanner.findUnique({ where: { id: source.id } }), source);
});
