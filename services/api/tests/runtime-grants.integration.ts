import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { EmailConfiguration } from "../src/jobs/email.js";
import { Client } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { requireOrderTestDatabase } from "./order-test-database.js";

let owner: InstanceType<typeof import("../src/generated/prisma/client.js").PrismaClient>;
let app: Awaited<ReturnType<typeof import("../src/app.js").buildApp>>;
let runtime: typeof import("../src/lib/prisma.js").prisma;
let runtimeProbe: Client;
let exporter: Client;
const deliveries = new Map<string, string>();
let runJobs: typeof import("../src/jobs/notifications.js").runNotificationJobs;
let worker: typeof runtime;
const emailConfig: EmailConfiguration = { key: Buffer.alloc(32, 19), provider: { orderEmail: false,
  async send(message) { if (message.resetUrl) deliveries.set(message.recipient, message.resetUrl); },
} };

before(async () => {
  await requireOrderTestDatabase();
  const ownerUrl = new URL(process.env.DATABASE_URL!);
  const runtimeUrl = new URL(ownerUrl);
  runtimeUrl.username = "hotlap_213_runtime";
  const exporterUrl = new URL(ownerUrl);
  exporterUrl.username = "hotlap_213_audit_export";
  runtimeProbe = new Client({ connectionString: runtimeUrl.href, connectionTimeoutMillis: 1000 });
  exporter = new Client({ connectionString: exporterUrl.href, connectionTimeoutMillis: 1000 });
  for (const [client, user] of [[runtimeProbe, runtimeUrl.username], [exporter, exporterUrl.username]] as const) {
    await client.connect();
    const { rows } = await client.query(`
      SELECT current_user AS role, session_user AS login, current_database() AS db,
        inet_client_addr() IS NULL AS socket, pg_has_role('hotlap_4c3_owner', 'MEMBER') AS owner_member,
        rolcreaterole OR rolcreatedb OR rolsuper OR rolbypassrls OR rolreplication AS elevated,
        shobj_description((SELECT oid FROM pg_database WHERE datname=current_database()), 'pg_database') AS marker
      FROM pg_roles WHERE rolname=current_user
    `);
    assert.deepEqual(rows, [{
      role: user, login: user, db: ownerUrl.pathname.slice(1), socket: true, owner_member: false, elevated: false,
      marker: `hotlap-4c3:${process.env.HOTLAP_ORDER_TEST_RUN}`,
    }]);
  }
  process.env.DATABASE_URL = runtimeUrl.href;
  const { PrismaClient } = await import("../src/generated/prisma/client.js");
  owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: ownerUrl.href }) });
  ({ prisma: runtime } = await import("../src/lib/prisma.js"));
  const { buildApp } = await import("../src/app.js");
  const workerUrl = new URL(ownerUrl);
  workerUrl.username = "hotlap_222_worker";
  worker = new PrismaClient({ adapter: new PrismaPg({ connectionString: workerUrl.href }) });
  ({ runNotificationJobs: runJobs } = await import("../src/jobs/notifications.js"));
  app = await buildApp({ email: emailConfig });
});

after(async () => {
  try { await app?.close(); } finally {
    await Promise.all([runtime?.$disconnect(), owner?.$disconnect(), runtimeProbe?.end(), exporter?.end(), worker?.$disconnect()]);
  }
});

function denied(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "42501";
}

async function setPassword(email: string, password: string) {
  await runJobs(worker, emailConfig);
  const link = deliveries.get(email);
  assert(link);
  deliveries.delete(email);
  const token = new URLSearchParams(new URL(link).hash.slice(1)).get("token");
  const response = await app.inject({
    method: "POST", url: "/api/v1/auth/password-reset/confirm", payload: { token, password },
  });
  assert.equal(response.statusCode, 200, response.body);
}

test("separate database identities reject unauthorized audit access, DDL and administrator provisioning", async () => {
  const user = await owner.user.create({ data: {
    email: `${randomUUID()}@example.invalid`, firstName: "Synthetic", lastName: "Customer",
    passwordHash: "test-only", emailVerifiedAt: new Date(),
  } });
  const rejectStatements = [
    ["SELECT * FROM public.admin_audit"],
    ["INSERT INTO public.operator_mfa_grants (\"userId\", purpose, \"expiresAt\") VALUES ($1, 'ENROLL', NOW())", [user.id]],
    ["UPDATE public.operator_mfa_grants SET purpose = 'RECOVER'"],
    ["SELECT public.issue_operator_mfa_grant($1, 'ENROLL', $2)", [user.id, randomUUID()]],
    ["UPDATE public.admin_audit SET outcome = 'FAILED'"],
    ["DELETE FROM public.admin_audit"],
    ["TRUNCATE public.admin_audit"],
    ["CREATE TABLE public.runtime_forbidden (id text)"],
    ["CREATE TEMP TABLE runtime_forbidden (id text)"],
    ["ALTER TABLE public.users DISABLE TRIGGER ALL"],
    ["SET ROLE hotlap_4c3_owner"],
    ["SELECT public.set_bootstrap_admin($1, true, $2)", [user.id, randomUUID()]],
  ] as const;
  for (const [statement, params] of rejectStatements) {
    await assert.rejects(runtimeProbe.query(statement, params ? [...params] : []), denied, statement);
  }
  await assert.rejects(runtimeProbe.query("UPDATE public.users SET role = 'ADMIN' WHERE id = $1", [user.id]),
    /Administrator changes require the deployment owner/);
  await assert.rejects(runtimeProbe.query("UPDATE public.users SET email = 'unauthorized@example.invalid' WHERE id = $1", [user.id]), denied);
  await assert.rejects(exporter.query("SELECT * FROM public.users"), denied);
  await assert.rejects(exporter.query("INSERT INTO public.admin_audit (id) VALUES ('test')"), denied);
  assert.equal((await owner.user.findUniqueOrThrow({ where: { id: user.id } })).role, "CUSTOMER");
  const response = await app.inject({ url: "/api/v1/database" });
  assert.equal(response.statusCode, 401, response.body);
  const events = await exporter.query("SELECT action, outcome FROM public.admin_audit WHERE \"correlationId\" = $1",
    [response.headers["x-request-id"]]);
  assert.deepEqual(events.rows, [{ action: "database.read", outcome: "DENIED" }]);
});

test("restricted runtime supports activation, password recovery, profile updates and COD checkout replay", async () => {
  const email = `${randomUUID()}@example.invalid`;
  const password = "SyntheticPassword123";
  const registration = await app.inject({
    method: "POST", url: "/api/v1/auth/register",
    payload: { email, firstName: "Synthetic", lastName: "Customer", phone: "9000000000" },
  });
  assert.equal(registration.statusCode, 202, registration.body);
  await setPassword(email, password);
  const requestReset = await app.inject({
    method: "POST", url: "/api/v1/auth/password-reset/request", payload: { email },
  });
  assert.equal(requestReset.statusCode, 202);
  const changed = "SyntheticNewPassword456";
  await setPassword(email, changed);
  const login = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email, password: changed } });
  assert.equal(login.statusCode, 200, login.body);
  const cookie = String(login.headers["set-cookie"]).split(";")[0]!;
  const refresh = await app.inject({ method: "POST", url: "/api/v1/auth/refresh", headers: { cookie } });
  assert.equal(refresh.statusCode, 200, refresh.body);
  const headers = { authorization: `Bearer ${refresh.json().accessToken}` };
  const profile = await app.inject({ method: "PATCH", url: "/api/v1/account/profile", headers,
    payload: { firstName: "Updated", lastName: "Synthetic", phone: null } });
  assert.equal(profile.statusCode, 200, profile.body);

  const id = randomUUID();
  const item = await owner.product.create({ data: {
    name: "Synthetic", slug: id, sku: id, brand: "Synthetic", shortDescription: "Synthetic",
    description: "Synthetic", price: 600, stockQuantity: 1, status: "ACTIVE",
    category: { create: { name: "Synthetic", slug: id } },
  } });
  const coupon = await owner.coupon.create({ data: {
    code: "RUNTIME213", name: "Synthetic", discountType: "FIXED", discountValue: 100, usageLimit: 1,
  } });
  const add = await app.inject({ method: "POST", url: "/api/v1/cart/items", headers,
    payload: { productId: item.id, quantity: 1 } });
  assert.equal(add.statusCode, 201, add.body);
  const redeem = await app.inject({ method: "POST", url: "/api/v1/cart/coupon", headers, payload: { code: coupon.code } });
  assert.equal(redeem.statusCode, 200, redeem.body);
  const payload = {
    deliveryAddress: { recipientName: "Updated Synthetic", phone: "9000000000", addressLine1: "1 Synthetic Road",
      city: "Pune", state: "Maharashtra", postalCode: "411001", country: "India" },
    paymentMethod: "CASH_ON_DELIVERY", shippingMethod: "STANDARD",
  };
  const request = { method: "POST" as const, url: "/api/v1/orders",
    headers: { ...headers, "idempotency-key": randomUUID() }, payload };
  const result = await app.inject(request);
  assert.equal(result.statusCode, 201, result.body);
  const replay = await app.inject(request);
  assert.equal(replay.statusCode, 201, replay.body);
  assert.equal(replay.json().order.id, result.json().order.id);
  assert.equal((await owner.product.findUniqueOrThrow({ where: { id: item.id } })).stockQuantity, 0);
  assert.equal((await owner.coupon.findUniqueOrThrow({ where: { id: coupon.id } })).usageCount, 1);
});
