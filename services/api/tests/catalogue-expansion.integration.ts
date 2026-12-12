import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import { requireOrderTestDatabase } from "./order-test-database.js";

const ownerRole = "hotlap_4c3_owner";
const runtimeRole = "hotlap_213_runtime";
const workerRole = "hotlap_222_worker";
const reason = "Step 235 initial development stock";
let owner: InstanceType<typeof import("../src/generated/prisma/client.js").PrismaClient>;
let worker: typeof owner;
let runtime: typeof owner;
let app: Awaited<ReturnType<typeof import("../src/app.js").buildApp>>;
let listPromotions: typeof import("../src/routes/promotions.js").listPromotions;
let target: string;
let database: string;

const loader = fileURLToPath(new URL("../node_modules/tsx/dist/loader.mjs", import.meta.url));
const seed = fileURLToPath(new URL("../prisma/seed.ts", import.meta.url));
const installer = fileURLToPath(new URL("../prisma/ops/expand-themed-catalogue.ts", import.meta.url));

before(async () => {
  await requireOrderTestDatabase();
  const url = new URL(process.env.DATABASE_URL!);
  assert.equal(url.username, ownerRole);
  const { PrismaClient } = await import("../src/generated/prisma/client.js");
  owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.href }) });
  database = decodeURIComponent(url.pathname.slice(1));
  assert.equal(await owner.product.count(), 0, "Use a fresh disposable fixture database.");
  const migrations = await owner.$queryRaw<{ count: number }[]>`
    SELECT count(*)::int FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
  `;
  assert.equal(migrations[0]?.count, 13);
  execFileSync(process.execPath, ["--import", loader, seed], { env: process.env });
  const socket = url.searchParams.get("host")!;
  url.port = process.env.HOTLAP_ORDER_TEST_PORT!;
  url.search = new URLSearchParams({ host: socket }).toString();
  target = url.href;

  url.username = workerRole;
  worker = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.href }) });
  url.username = runtimeRole;
  process.env.DATABASE_URL = url.href;
  ({ prisma: runtime } = await import("../src/lib/prisma.js"));
  ({ listPromotions } = await import("../src/routes/promotions.js"));
  const { buildApp } = await import("../src/app.js");
  app = await buildApp();
});

after(async () => {
  try { await app?.close(); }
  finally { await Promise.all([owner?.$disconnect(), worker?.$disconnect(), runtime?.$disconnect()]); }
});

type Plan = { products: { action: string }[]; banners: { action: string; entries?: unknown[] } };
function expand(apply: boolean, failure?: RegExp): Plan {
  const args = apply ? ["--apply", "--confirm", database, "--actor", "expansion.fixture"] : ["--dry-run"];
  const child = spawnSync(process.execPath, ["--import", loader, installer, "--database", database, ...args], {
    encoding: "utf8",
    env: { ...process.env, HOTLAP_CATALOGUE_REFRESH_URL: target, HOTLAP_CATALOGUE_REFRESH_EXPECTED_SERVER_ADDRESS: undefined },
  });
  if (failure) {
    assert.equal(child.status, 1, child.stderr);
    assert.match(child.stderr, failure);
    return { products: [], banners: { action: "failed" } };
  }
  assert.equal(child.status, 0, child.stderr);
  return JSON.parse(child.stdout) as Plan;
}

async function snapshot() {
  const records = ["products", "product_images", "product_variants", "catalogue_skus",
    "promotional_banners", "inventory_adjustments", "admin_audit"];
  const result: unknown[] = [];
  for (const table of records) {
    result.push(await owner.$queryRawUnsafe(`SELECT to_jsonb(item) AS row FROM "${table}" item ORDER BY to_jsonb(item)::text`));
  }
  return result;
}

test("expansion rolls back across the ninth banner and refuses incomplete colour identities", async () => {
  assert.deepEqual(await listPromotions(), { initialized: false, banners: [] });
  const baseline = await snapshot();
  const preview = expand(false);
  assert.equal(preview.banners.entries?.length, 9);
  assert.deepEqual(await snapshot(), baseline);

  await owner.$executeRaw`ALTER TABLE promotional_banners ADD CONSTRAINT fail_final_banner CHECK (priority <> 80)`;
  try {
    expand(true, /fail_final_banner/);
    assert.deepEqual(await snapshot(), baseline);
  } finally {
    await owner.$executeRaw`ALTER TABLE promotional_banners DROP CONSTRAINT fail_final_banner`;
  }
  assert.equal(expand(true).banners.action, "initialize");
  assert.equal(await owner.product.count(), 9);
  assert.equal(await owner.product.count({ where: { hasVariants: true, stockQuantity: 0 } }), 4);
  assert.equal(await owner.productVariant.count(), 8);
  assert.equal((await owner.product.aggregate({ _sum: { stockQuantity: true } }))._sum.stockQuantity, 50);
  assert.equal((await owner.productVariant.aggregate({ _sum: { stockQuantity: true } }))._sum.stockQuantity, 40);
  assert.equal(await owner.inventoryAdjustment.count({ where: { reason } }), 9);
  assert.equal(await owner.adminAudit.count({ where: { action: "promotion.initialize" } }), 9);
  const variant = await owner.productVariant.findUniqueOrThrow({ where: { sku: "HL-UDI-1601-WHITE" } });
  await owner.productVariant.update({ where: { id: variant.id }, data: { sku: "CHANGED-BY-FIXTURE" } });
  const incomplete = await snapshot();
  expand(true, /partially installed.*HL-UDI-1601/);
  assert.deepEqual(await snapshot(), incomplete);
  await owner.productVariant.update({ where: { id: variant.id }, data: { sku: variant.sku, stockQuantity: 2 } });
  const edited = await snapshot();
  assert.ok(expand(true).products.every(product => product.action === "skip"));
  assert.deepEqual(await snapshot(), edited);
});

async function operator(role: "ADMIN" | "STAFF", minutesSinceMfa = 0) {
  const user = await owner.user.create({ data: { email: `${randomUUID()}@example.invalid`,
    firstName: "Synthetic", lastName: "Operator", passwordHash: "fixture-only",
    emailVerifiedAt: new Date(), role: role === "ADMIN" ? "CUSTOMER" : role } });
  if (role === "ADMIN") {
    await owner.$executeRaw`SELECT set_bootstrap_admin(${user.id}::uuid, true, ${randomUUID()}::uuid)`;
  }
  const session = await owner.session.create({ data: { userId: user.id, tokenHash: randomUUID(),
    expiresAt: new Date(Date.now() + 300_000), operatorMfaAt: new Date(Date.now() - minutesSinceMfa * 60_000) } });
  return { authorization: `Bearer ${app.jwt.sign({ sub: user.id, sid: session.id, email: user.email, role })}` };
}

test("promotional state applies UTC boundaries and stays initialized when all banners are off", async () => {
  const banner = await owner.promotionalBanner.findFirstOrThrow({ orderBy: { priority: "asc" } });
  const start = new Date("2030-01-01T10:00:00.000Z");
  const end = new Date("2030-01-01T12:00:00.000Z");
  const fields = { status: "ACTIVE", productId: banner.productId, imageUrl: banner.imageUrl, heading: banner.heading,
    description: banner.description, ctaLabel: banner.ctaLabel, priority: banner.priority,
    startsAt: start.toISOString(), endsAt: end.toISOString(), updatedAt: banner.updatedAt.toISOString() };
  const [admin, staff, staleAdmin] = await Promise.all([operator("ADMIN"), operator("STAFF"), operator("ADMIN", 16)]);
  const write = (headers: typeof admin, payload: typeof fields) => app.inject({
    method: "PUT", url: `/api/v1/admin/promotions/${banner.id}`, headers, payload,
  });
  assert.equal((await write(staff, fields)).statusCode, 403);
  assert.equal((await write(staleAdmin, fields)).json().code, "OPERATOR_MFA_REQUIRED");
  const thirdParty = { ...admin, origin: "https://example.invalid" };
  assert.equal((await write(thirdParty, fields)).json().code, "ORIGIN_FORBIDDEN");
  assert.equal((await write(admin, { ...fields, imageUrl: "/images/hero/../external.webp" })).statusCode, 400);
  const writes = await Promise.all([write(admin, fields), write(admin, { ...fields, heading: "Second edit" })]);
  assert.deepEqual(writes.map(reply => reply.statusCode).sort(), [200, 409]);
  const success = writes.find(reply => reply.statusCode === 200)!;
  assert.equal((await owner.adminAudit.findFirstOrThrow({
    where: { correlationId: String(success.headers["x-request-id"]) },
  })).resource, `banner:${banner.id}`);
  const visible = async (date: Date) => (await listPromotions(date)).banners.some(row => row.id === banner.id);
  assert.equal(await visible(new Date(start.getTime() - 1)), false);
  assert.equal(await visible(start), true);
  assert.equal(await visible(new Date(end.getTime() - 1)), true);
  assert.equal(await visible(end), false);
  await assert.rejects(worker.promotionalBanner.count());
  await assert.rejects(runtime.$executeRaw`DELETE FROM promotional_banners`);
  await assert.rejects(worker.$executeRaw`DELETE FROM admin_audit`);
  await owner.promotionalBanner.updateMany({ data: { status: "INACTIVE" } });
  assert.deepEqual(await listPromotions(), { initialized: true, banners: [] });
  const disabled = await snapshot();
  assert.equal(expand(true).banners.action, "skip");
  assert.deepEqual(await snapshot(), disabled);
});
