import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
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
  try { await app?.close(); } finally { await prisma?.$disconnect(); }
});

async function customer() {
  return prisma.user.create({ data: {
    email: `${randomUUID()}@example.invalid`, firstName: "Synthetic", lastName: "Customer",
    emailVerifiedAt: new Date(), passwordHash: "synthetic-only",
  } });
}

async function bearer(user: { id: string; email: string }, role: "CUSTOMER" | "ADMIN" | "STAFF" = "CUSTOMER", verified = false) {
  const session = await prisma.session.create({ data: {
    userId: user.id, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 60_000),
    operatorMfaAt: verified ? new Date() : null,
  } });
  return { authorization: `Bearer ${app.jwt.sign({ sub: user.id, sid: session.id, email: user.email, role })}` };
}

test("operator permissions deny bypass, protect role writes and revoke privileges", async () => {
  const [owner, target, other] = await Promise.all([customer(), customer(), customer()]);
  await prisma.$executeRaw`GRANT SELECT, UPDATE ON users TO hotlap_211_runtime`;
  await assert.rejects(prisma.$transaction(async transaction => {
    await transaction.$executeRaw`SET LOCAL ROLE hotlap_211_runtime`;
    await transaction.$executeRaw`UPDATE users SET role = 'ADMIN' WHERE id = ${target.id}`;
  }), /deployment owner/);
  await assert.rejects(prisma.$transaction(async transaction => {
    await transaction.$executeRaw`SET LOCAL ROLE hotlap_211_runtime`;
    await transaction.$executeRaw`SELECT set_bootstrap_admin(${target.id}::uuid, true, ${randomUUID()}::uuid)`;
  }), /permission denied/);
  await prisma.$executeRaw`SELECT set_bootstrap_admin(${owner.id}::uuid, true, ${randomUUID()}::uuid)`;
  const admin = await bearer(owner, "ADMIN", true);
  const customerToken = await bearer(target, "ADMIN"); // Even a valid stale role claim is ignored.
  const path = `/api/v1/admin/users/${target.id}/role`;
  assert.equal((await app.inject({ url: "/api/v1/database" })).statusCode, 401);
  const denied = await app.inject({ url: "/api/v1/database", headers: { ...customerToken, "request-id": "forged" } });
  assert.equal(denied.statusCode, 403);
  assert.notEqual(denied.headers["x-request-id"], "forged");
  assert.equal((await app.inject({ method: "PUT", url: path, headers: customerToken, payload: { role: "STAFF" } })).statusCode, 403);
  assert.equal((await app.inject({ method: "PUT", url: path, headers: admin, payload: { role: "ADMIN" } })).statusCode, 400);
  assert.equal((await app.inject({ method: "PUT", url: `/api/v1/admin/users/${owner.id}/role`,
    headers: admin, payload: { role: "CUSTOMER" } })).statusCode, 403);
  const profile = await app.inject({ method: "PATCH", url: "/api/v1/account/profile", headers: customerToken,
    payload: { firstName: "Synthetic", lastName: "Updated", phone: null, role: "ADMIN" } });
  assert.equal(profile.statusCode, 200);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).role, "CUSTOMER");

  const grant = await app.inject({ method: "PUT", url: path, headers: admin, payload: { role: "STAFF" } });
  assert.equal(grant.statusCode, 200);
  assert.equal((await app.inject({ url: "/api/v1/database", headers: customerToken })).statusCode, 401);
  const staff = await bearer(target, "STAFF", true);
  assert.equal((await app.inject({ url: "/api/v1/database", headers: staff })).statusCode, 200);
  assert.equal((await app.inject({ method: "PUT", url: `/api/v1/admin/users/${other.id}/role`,
    headers: staff, payload: { role: "STAFF" } })).statusCode, 403);
  assert.equal((await app.inject({ method: "PUT", url: path, headers: admin, payload: { role: "CUSTOMER" } })).statusCode, 200);
  assert.equal((await app.inject({ url: "/api/v1/database", headers: staff })).statusCode, 401);
  const grantAudit = await prisma.adminAudit.findFirstOrThrow({ where: { correlationId: String(grant.headers["x-request-id"]) } });
  assert.equal(grantAudit.actor, owner.id);
  assert.equal(grantAudit.action, "operator.change");
  assert.equal(grantAudit.outcome, "SUCCEEDED");
  assert.equal(grantAudit.resource, `user:${target.id}/role:STAFF`);
  assert.equal((await prisma.adminAudit.findFirstOrThrow({ where: {
    correlationId: String(denied.headers["x-request-id"]),
  } })).outcome, "DENIED");
  assert(!JSON.stringify(grantAudit).includes(admin.authorization));
  assert.equal((await app.inject({ method: "GET", url: "/api/v1/admin/audit", headers: admin })).statusCode, 404);
  await assert.rejects(prisma.$executeRaw`UPDATE admin_audit SET outcome = 'FAILED'`);
  await assert.rejects(prisma.$executeRaw`DELETE FROM admin_audit`);
  await assert.rejects(prisma.$executeRaw`TRUNCATE admin_audit`);
  await prisma.$executeRaw`SELECT set_bootstrap_admin(${owner.id}::uuid, false, ${randomUUID()}::uuid)`;
  assert.equal((await app.inject({ url: "/api/v1/database", headers: admin })).statusCode, 401);
});

test("transport limits and credential budgets ignore spoofed proxy and request-ID headers", async () => {
  const health = await app.inject({ url: "/api/v1/health" });
  assert.deepEqual(health.json(), { status: "ok" });
  assert.equal(health.headers["x-content-type-options"], "nosniff");
  const forged = await app.inject({ method: "POST", url: "/api/v1/auth/logout",
    headers: { origin: "https://unapproved.example.invalid" } });
  assert.equal(forged.statusCode, 403);
  assert.equal(forged.headers["access-control-allow-origin"], undefined);
  const valid = await app.inject({ method: "POST", url: "/api/v1/auth/logout",
    headers: { origin: "http://localhost:3000" } });
  assert.equal(valid.statusCode, 200);
  assert.equal(valid.headers["access-control-allow-origin"], "http://localhost:3000");
  assert.equal(valid.headers["cache-control"], "no-store");
  const oversized = await app.inject({ method: "POST", url: "/api/v1/auth/login",
    payload: { password: "x".repeat(70_000) } });
  assert.equal(oversized.statusCode, 413);
  assert(!oversized.body.includes("x".repeat(128)));
  const email = `${randomUUID()}@example.invalid`;
  for (let i = 0; i < 16; i++) {
    const response = await app.inject({ method: "POST", url: "/api/v1/auth/login",
      remoteAddress: "192.0.2.88", headers: { "x-forwarded-for": `198.51.100.${i + 1}` },
      payload: { email, password: "WrongPassword" } });
    assert.equal(response.statusCode, i === 15 ? 429 : 401);
  }
  const ipKey = createHmac("sha256", process.env.ACCESS_TOKEN_SECRET!)
    .update(JSON.stringify(["login-ip", "192.0.2.88"])).digest("hex");
  assert.equal((await prisma.authRateLimit.findUniqueOrThrow({ where: { key: ipKey } })).count, 16);
});

test("public signup ignores role fields and conceals duplicate account state", async () => {
  const owner = await customer();
  const input = { firstName: "Synthetic", lastName: "Customer", phone: "9000000000", role: "ADMIN" };
  const a = await app.inject({ method: "POST", url: "/api/v1/auth/register", payload: { ...input, email: owner.email } });
  const b = await app.inject({ method: "POST", url: "/api/v1/auth/register",
    payload: { ...input, email: `${randomUUID()}@example.invalid` } });
  assert.equal(a.statusCode, 202);
  assert.equal(a.body, b.body);
  assert.equal(a.headers["set-cookie"], undefined);
  assert.equal(b.headers["set-cookie"], undefined);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: owner.id } })).role, "CUSTOMER");
});
