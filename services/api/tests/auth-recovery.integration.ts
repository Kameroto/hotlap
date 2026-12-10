// Requires the verified disposable PostgreSQL environment. Never loads the app before the guard.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { EmailConfiguration } from "../src/jobs/email.js";
import { requireOrderTestDatabase } from "./order-test-database.js";

let prisma: typeof import("../src/lib/prisma.js").prisma;
let app: Awaited<ReturnType<typeof import("../src/app.js").buildApp>>;
const deliveries: { recipient: string; resetUrl: string }[] = [];
let runJobs: typeof import("../src/jobs/notifications.js").runNotificationJobs;
const email: EmailConfiguration = { key: Buffer.alloc(32, 13), provider: { orderEmail: false,
  async send(message) { if (message.resetUrl) deliveries.push({ recipient: message.recipient, resetUrl: message.resetUrl }); },
} };

before(async () => {
  await requireOrderTestDatabase();
  ({ prisma } = await import("../src/lib/prisma.js"));
  const { buildApp } = await import("../src/app.js");
  ({ runNotificationJobs: runJobs } = await import("../src/jobs/notifications.js"));
  app = await buildApp({ email });
});
after(async () => {
  try { await app?.close(); } finally { await prisma?.$disconnect(); }
});

const originalPassword = "SyntheticBefore123";
const newPassword = "SyntheticAfter456";
const credentials = () => ({
  firstName: "Synthetic", lastName: "Customer", email: `${randomUUID()}@example.invalid`,
  phone: "9000000000", password: originalPassword,
});

function post(path: string, payload: object, remoteAddress = "192.0.2.1", headers: Record<string, string> = {}) {
  return app.inject({ method: "POST", url: `/api/v1/auth${path}`, payload, headers, remoteAddress });
}

function cookie(response: { headers: Record<string, unknown> }): string {
  const header = response.headers["set-cookie"];
  assert.equal(typeof header, "string");
  return (header as string).split(";")[0]!;
}

function bearer(response: { json(): { accessToken: string } }) {
  return { authorization: `Bearer ${response.json().accessToken}` };
}

async function register() {
  const user = credentials();
  const index = deliveries.length;
  const pending = await post("/register", { ...user, role: "ADMIN" });
  assert.equal(pending.statusCode, 202);
  assert.equal(pending.headers["set-cookie"], undefined);
  const token = await tokenFor(user.email, index);
  assert.equal((await post("/login", { email: user.email, password: user.password })).statusCode, 401);
  assert.equal((await post("/password-reset/confirm", { token, password: user.password })).statusCode, 200);
  const result = await post("/login", { email: user.email, password: user.password });
  assert.equal(result.statusCode, 200);
  assert.equal(result.json().user.role, "CUSTOMER");
  return { user, result, id: result.json().user.id as string };
}

async function tokenFor(recipient: string, afterIndex: number) {
  for (let attempt = 0; attempt < 100; attempt++) {
    await runJobs(prisma, email);
    const message = deliveries.slice(afterIndex).find(entry => entry.recipient === recipient);
    if (message) {
      const url = new URL(message.resetUrl);
      assert.equal(url.origin, "http://localhost:3000");
      assert.equal(url.pathname, "/reset-password");
      assert.equal(url.search, "");
      const token = new URLSearchParams(url.hash.slice(1)).get("token");
      assert.match(token ?? "", /^[A-Za-z0-9_-]{43}$/);
      return token!;
    }
    await delay(10);
  }
  throw new Error("Synthetic reset message was not delivered");
}

test("registration, login, rotation, expiry and logout enforce current sessions", async () => {
  const { user, result, id } = await register();
  assert.equal((await post("/register", { ...user, email: user.email.toUpperCase() })).statusCode, 202);
  const invalid = await post("/login", { email: user.email, password: "wrong" });
  const absent = await post("/login", { email: credentials().email, password: "wrong" });
  assert.equal(invalid.statusCode, 401);
  assert.equal(invalid.body, absent.body);

  const access = bearer(result);
  const original = cookie(result);
  assert.match(String(result.headers["set-cookie"]), /HttpOnly/i);
  const [a, b] = await Promise.all([post("/refresh", {}, undefined, { cookie: original }),
    post("/refresh", {}, undefined, { cookie: original })]);
  assert.deepEqual([a.statusCode, b.statusCode].sort(), [200, 401]);
  const winner = a.statusCode === 200 ? a : b;
  const loser = a.statusCode === 401 ? a : b;
  assert.notEqual(cookie(winner), original);
  assert.equal(loser.headers["set-cookie"], undefined);
  assert.equal((await post("/logout", {}, undefined, { ...access, cookie: original })).statusCode, 200);
  assert.equal((await post("/refresh", {}, undefined, { cookie: cookie(winner) })).statusCode, 401);
  assert.equal((await app.inject({ url: "/api/v1/auth/me", headers: bearer(winner) })).statusCode, 401);

  const login = await post("/login", { email: user.email.toUpperCase(), password: user.password });
  assert.equal(login.statusCode, 200);
  await prisma.session.updateMany({ where: { userId: id }, data: { expiresAt: new Date(0) } });
  assert.equal((await post("/refresh", {}, undefined, { cookie: cookie(login) })).statusCode, 401);
  assert.equal((await app.inject({ url: "/api/v1/auth/me", headers: bearer(login) })).statusCode, 401);
});

test("recovery is generic, hashed, expiring and single-use, and invalidates both devices", async () => {
  const { user, result, id } = await register();
  const unrelated = await register();
  const second = await post("/login", { email: user.email, password: user.password });
  assert.equal(second.statusCode, 200);
  const beforeRequest = deliveries.length;
  const absentEmail = credentials().email;
  const absent = await post("/password-reset/request", { email: absentEmail });
  const known = await post("/password-reset/request", { email: user.email.toUpperCase() });
  assert.equal(known.statusCode, 202);
  assert.equal(known.body, absent.body);
  const expired = await tokenFor(user.email, beforeRequest);
  assert.equal(deliveries.some(message => message.recipient === absentEmail), false);
  assert.equal((await prisma.passwordReset.findUniqueOrThrow({ where: { userId: id } })).tokenHash,
    createHash("sha256").update(expired).digest("hex"));
  await prisma.passwordReset.update({ where: { userId: id }, data: { expiresAt: new Date(0) } });
  assert.equal((await post("/password-reset/confirm", { token: expired, password: newPassword })).statusCode, 400);

  const nextDelivery = deliveries.length;
  assert.equal((await post("/password-reset/request", { email: user.email })).statusCode, 202);
  const fresh = await tokenFor(user.email, nextDelivery);
  const input = { token: fresh, password: newPassword };
  const results = await Promise.all([post("/password-reset/confirm", input), post("/password-reset/confirm", input)]);
  assert.deepEqual(results.map(response => response.statusCode).sort(), [200, 400]);
  assert.equal(await prisma.passwordReset.count({ where: { userId: id } }), 0);
  assert.equal((await post("/password-reset/confirm", input)).statusCode, 400);
  for (const session of [result, second]) {
    assert.equal((await app.inject({ url: "/api/v1/auth/me", headers: bearer(session) })).statusCode, 401);
    assert.equal((await post("/refresh", {}, undefined, { cookie: cookie(session) })).statusCode, 401);
  }
  assert.equal((await app.inject({ url: "/api/v1/auth/me", headers: bearer(unrelated.result) })).statusCode, 200);
  assert.equal((await post("/login", { email: user.email, password: originalPassword })).statusCode, 401);
  assert.equal((await post("/login", { email: user.email, password: newPassword })).statusCode, 200);
});

test("recovery limits requests across IPs and confirmation guesses per IP", async () => {
  const { user } = await register();
  for (let i = 0; i < 3; i++) {
    const beforeRequest = deliveries.length;
    assert.equal((await post("/password-reset/request", { email: user.email }, `198.51.100.${i + 1}`)).statusCode, 202);
    await tokenFor(user.email, beforeRequest);
  }
  const allowed = deliveries.length;
  assert.equal((await post("/password-reset/request", { email: user.email }, "198.51.100.5")).statusCode, 202);
  // The bypass attempt exhausted the address budget without extending it.
  const budgets = await prisma.authRateLimit.count({ where: { count: 3 } });
  assert(budgets > 0);
  assert.equal(deliveries.length, allowed);
  for (let i = 0; i < 20; i++) {
    assert.equal((await post("/password-reset/confirm", { token: "x".repeat(43), password: newPassword }, "203.0.113.10")).statusCode, 400);
  }
  assert.equal((await post("/password-reset/confirm", { token: "x".repeat(43), password: newPassword }, "203.0.113.10")).statusCode, 429);
});

test("profile, default address and logout-all remain account-scoped", async () => {
  const owner = await register();
  const another = await register();
  const payload = { recipientName: "Synthetic Customer", phone: "9000000000", addressLine1: "1 Synthetic Road",
    city: "Pune", state: "Maharashtra", postalCode: "411001", country: "India" };
  const headers = bearer(owner.result);
  async function addAddress(label: string) {
    const response = await app.inject({ method: "POST", url: "/api/v1/account/addresses", headers, payload: { ...payload, label } });
    assert.equal(response.statusCode, 201);
    return response.json().address.id as string;
  }
  const first = await addAddress("Home");
  const second = await addAddress("Office");
  const route = `/api/v1/account/addresses/${second}/default`;
  assert.equal((await app.inject({ method: "PATCH", url: route, headers: bearer(another.result) })).statusCode, 404);
  assert.equal((await app.inject({ method: "PATCH", url: route, headers })).statusCode, 200);
  assert.equal((await prisma.address.findUniqueOrThrow({ where: { id: second } })).isDefault, true);
  assert.equal((await prisma.address.findUniqueOrThrow({ where: { id: first } })).isDefault, false);
  const profile = await app.inject({ method: "PATCH", url: "/api/v1/account/profile", headers,
    payload: { firstName: "Updated", lastName: "Customer", phone: null, email: another.user.email } });
  assert.equal(profile.statusCode, 200);
  assert.equal(profile.json().email, owner.user.email);
  assert.equal((await post("/logout-all", {}, undefined, headers)).statusCode, 200);
  assert.equal((await app.inject({ url: "/api/v1/account/profile", headers })).statusCode, 401);
  assert.equal((await app.inject({ url: "/api/v1/account/profile", headers: bearer(another.result) })).statusCode, 200);
});
