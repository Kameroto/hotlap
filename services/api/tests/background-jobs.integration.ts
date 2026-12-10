import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import type { PrismaClient, UserRole } from "../src/generated/prisma/client.js";
import type { EmailConfiguration, EmailMessage } from "../src/jobs/email.js";
import { requireOrderTestDatabase } from "./order-test-database.js";

let owner: PrismaClient;
let runtime: PrismaClient;
let worker: PrismaClient;
let app: Awaited<ReturnType<typeof import("../src/app.js").buildApp>>;
let runJobs: typeof import("../src/jobs/notifications.js").runNotificationJobs;
let claim: typeof import("../src/jobs/outbox.js").claimJob;
let complete: typeof import("../src/jobs/outbox.js").completeJob;
let prune: typeof import("../src/jobs/worker.js").pruneAuth;
let nextIp = 2;
const attempted: EmailMessage[] = [];
const accepted = new Map<string, EmailMessage>();
let fail = false;
const email: EmailConfiguration = {
  key: Buffer.alloc(32, 25),
  provider: { orderEmail: true, async send(message) {
    attempted.push(message);
    if (fail) throw new Error("Synthetic private provider diagnostic");
    accepted.set(message.id, accepted.get(message.id) ?? message);
  } },
};

before(async () => {
  await requireOrderTestDatabase();
  const base = new URL(process.env.DATABASE_URL!);
  const { PrismaClient } = await import("../src/generated/prisma/client.js");
  function client(login: string) {
    const url = new URL(base);
    url.username = login;
    return new PrismaClient({ adapter: new PrismaPg({ connectionString: url.href }) });
  }
  owner = client(base.username);
  worker = client("hotlap_222_worker");
  const url = new URL(base);
  url.username = "hotlap_213_runtime";
  process.env.DATABASE_URL = url.href;
  ({ prisma: runtime } = await import("../src/lib/prisma.js"));
  assert.deepEqual(await worker.$queryRaw`
    SELECT current_user AS role, inet_client_addr() IS NULL AS socket,
    pg_has_role('hotlap_4c3_owner', 'MEMBER') AS owner_member, pg_has_role('hotlap_213_runtime', 'MEMBER') AS api_member
  `, [{ role: "hotlap_222_worker", socket: true, owner_member: false, api_member: false }]);
  ({ runNotificationJobs: runJobs } = await import("../src/jobs/notifications.js"));
  ({ claimJob: claim, completeJob: complete } = await import("../src/jobs/outbox.js"));
  ({ pruneAuth: prune } = await import("../src/jobs/worker.js"));
  const { buildApp } = await import("../src/app.js");
  app = await buildApp({ email });
});

after(async () => {
  try { await app?.close(); } finally {
    await Promise.all([owner?.$disconnect(), runtime?.$disconnect(), worker?.$disconnect()]);
  }
});

async function actor(role: UserRole = "CUSTOMER", mfa = new Date()) {
  const user = await owner.user.create({ data: {
    email: `${randomUUID()}@example.invalid`, firstName: "Synthetic", lastName: "Jobs", passwordHash: "test-only",
    emailVerifiedAt: new Date(), role: role === "STAFF" ? role : "CUSTOMER",
  } });
  if (role === "ADMIN") await owner.$executeRaw`SELECT set_bootstrap_admin(${user.id}::uuid, true, ${randomUUID()}::uuid)`;
  const session = await owner.session.create({ data: { userId: user.id, tokenHash: randomUUID(),
    expiresAt: new Date(Date.now() + 300_000), operatorMfaAt: mfa } });
  return { user, remoteAddress: `127.0.0.${nextIp++}`, headers: {
    authorization: `Bearer ${app.jwt.sign({ sub: user.id, sid: session.id, email: user.email, role })}`,
  } };
}
type Actor = Awaited<ReturnType<typeof actor>>;
function post(path: string, payload: object, account?: Actor, key?: string) {
  return app.inject({ method: "POST", url: `/api/v1/${path}`, payload,
    remoteAddress: account?.remoteAddress ?? `127.0.0.${nextIp++}`,
    headers: { ...account?.headers, ...(key && { "idempotency-key": key }) } });
}
function get(path: string, account: Actor) {
  return app.inject({ url: `/api/v1/${path}`, remoteAddress: account.remoteAddress, headers: account.headers });
}
async function product() {
  const slug = randomUUID();
  return owner.product.create({ data: {
    slug, sku: slug, brand: "Synthetic", name: "Synthetic product", price: 500,
    shortDescription: "Fixture", description: "Fixture", stockQuantity: 1, status: "ACTIVE",
    category: { create: { slug, name: "Synthetic category" } },
  } });
}
function place(account: Actor, productId: string, key = randomUUID()) {
  return post("orders", {
    deliveryAddress: { recipientName: "Synthetic Buyer", phone: "9000000000", addressLine1: "1 Fixture Lane",
      city: "Pune", state: "Maharashtra", postalCode: "411001" },
    directPurchase: { productId, quantity: 1 }, paymentMethod: "CASH_ON_DELIVERY", shippingMethod: "STANDARD",
  }, account, key);
}

test("order outbox creation is atomic and replay and competing worker claims deliver once", async () => {
  const [buyer, item] = await Promise.all([actor(), product()]);
  const key = randomUUID();
  await owner.$executeRaw`CREATE FUNCTION reject_order_email() RETURNS trigger LANGUAGE plpgsql AS
    $$ BEGIN RAISE EXCEPTION 'synthetic outbox failure'; END $$`;
  await owner.$executeRaw`CREATE TRIGGER reject_order_email BEFORE INSERT ON background_jobs
    FOR EACH ROW EXECUTE FUNCTION reject_order_email()`;
  try {
    assert.equal((await place(buyer, item.id, key)).statusCode, 500);
    assert.equal((await owner.product.findUniqueOrThrow({ where: { id: item.id } })).stockQuantity, 1);
    assert.equal(await owner.orderRequest.count({ where: { key } }), 0);
  } finally {
    await owner.$executeRaw`DROP TRIGGER reject_order_email ON background_jobs`;
    await owner.$executeRaw`DROP FUNCTION reject_order_email()`;
  }
  const order = await place(buyer, item.id, key);
  assert.equal(order.statusCode, 201, order.body);
  const id = order.json().order.id;
  assert.equal((await place(buyer, item.id, key)).json().order.id, id);
  assert.equal(await owner.backgroundJob.count({ where: { orderId: id } }), 1);
  await Promise.all([runJobs(worker, email), runJobs(worker, email), runJobs(worker, email)]);
  const [job] = await owner.backgroundJob.findMany({ where: { orderId: id } });
  assert(job);
  assert.deepEqual([job.status, job.attempts, accepted.get(job.id)?.recipient], ["SUCCEEDED", 1, buyer.user.email]);
  assert.equal(attempted.filter(message => message.id === job.id).length, 1);
  assert(accepted.get(job.id)?.text.includes(`/account/orders/${id}`));
});

test("encrypted registration and reset jobs are durable before response, redact payloads and keep links single-use", async () => {
  const recipient = `${randomUUID()}@example.invalid`;
  const signUp = await post("auth/register", { email: recipient, firstName: "Synthetic", lastName: "Buyer", phone: "9000000000" });
  assert.equal(signUp.statusCode, 202, signUp.body);
  const acceptedRequest = await owner.backgroundJob.findFirstOrThrow({ where: { kind: "REGISTER_REQUEST", status: "READY" } });
  assert(!acceptedRequest.encryptedPayload?.includes(recipient));
  assert.equal(await owner.user.count({ where: { email: recipient } }), 0);
  await Promise.all([runJobs(worker, email), runJobs(worker, email)]);
  await runJobs(worker, email);
  const user = await owner.user.findUniqueOrThrow({ where: { email: recipient } });
  assert(user.registrationPending);
  const delivered = [...accepted.values()].find(message => message.recipient === recipient);
  assert(delivered?.resetUrl);
  const linkToken = new URLSearchParams(new URL(delivered.resetUrl).hash.slice(1)).get("token")!;
  const hash = createHash("sha256").update(linkToken).digest("hex");
  assert.equal((await owner.passwordReset.findUniqueOrThrow({ where: { userId: user.id } })).tokenHash, hash);
  assert.equal((await owner.backgroundJob.findUniqueOrThrow({ where: { id: delivered.id } })).encryptedPayload, null);
  const confirm = { token: linkToken, password: "SyntheticPassword456" };
  assert.equal((await post("auth/password-reset/confirm", confirm)).statusCode, 200);
  assert.equal((await post("auth/password-reset/confirm", confirm)).statusCode, 400);
  const known = await post("auth/password-reset/request", { email: recipient });
  const unknown = await post("auth/password-reset/request", { email: `${randomUUID()}@example.invalid` });
  assert.deepEqual([known.statusCode, known.body], [unknown.statusCode, unknown.body]);
  await runJobs(worker, email);
  assert.equal([...accepted.values()].filter(message => message.recipient === recipient).length, 2);
  await assert.rejects(runtime.$queryRaw`SELECT "encryptedPayload" FROM background_jobs`, /permission denied/i);
  await assert.rejects(worker.$queryRaw`SELECT "passwordHash" FROM users`, /permission denied/i);
  await assert.rejects(worker.$executeRaw`UPDATE users SET role = 'ADMIN' WHERE id = ${user.id}`, /permission denied/i);
});

test("worker crash after relay acceptance reuses delivery ID and cannot finalize a replaced lease", async () => {
  const [buyer, item] = await Promise.all([actor(), product()]);
  const response = await place(buyer, item.id);
  assert.equal(response.statusCode, 201, response.body);
  const job = await claim(worker, ["ORDER_CONFIRMED"]);
  assert(job);
  await email.provider.send({ id: job.id, kind: "ORDER_CONFIRMED", recipient: buyer.user.email, subject: "Synthetic", text: "Synthetic" });
  await owner.backgroundJob.update({ where: { id: job.id }, data: { leaseUntil: new Date(0) } });
  const retry = await claim(worker, ["ORDER_CONFIRMED"]);
  assert(retry && retry.id === job.id && retry.leaseId !== job.leaseId);
  assert.equal((await complete(worker, job)).count, 0);
  await owner.backgroundJob.update({ where: { id: job.id }, data: { leaseUntil: new Date(0) } });
  await runJobs(worker, email);
  assert.equal((await owner.backgroundJob.findUniqueOrThrow({ where: { id: job.id } })).status, "SUCCEEDED");
  assert.equal(attempted.filter(message => message.id === job.id).length, 2);
  assert.equal([...accepted.values()].filter(message => message.id === job.id).length, 1);
  const another = await product();
  assert.equal((await place(buyer, another.id)).statusCode, 201);
  const finalLease = await claim(worker, ["ORDER_CONFIRMED"]);
  assert(finalLease);
  await owner.backgroundJob.update({ where: { id: finalLease.id }, data: { attempts: 6, leaseUntil: new Date(0) } });
  await runJobs(worker);
  const terminal = await owner.backgroundJob.findUniqueOrThrow({ where: { id: finalLease.id } });
  assert.deepEqual([terminal.status, terminal.failureCode], ["FAILED", "LEASE_EXHAUSTED"]);
});

test("bounded retries, operator visibility, recent MFA and one audited requeue", async () => {
  const [buyer, item, staff, admin, stale] = await Promise.all([
    actor(), product(), actor("STAFF"), actor("ADMIN"), actor("ADMIN", new Date(Date.now() - 16 * 60_000)),
  ]);
  const order = (await place(buyer, item.id)).json().order;
  const job = await owner.backgroundJob.findFirstOrThrow({ where: { orderId: order.id } });
  const path = `admin/jobs/${job.id}/retry`;
  fail = true;
  try {
    for (let attempt = 1; attempt <= 6; attempt++) {
      const before = new Date();
      await runJobs(worker, email);
      const current = await owner.backgroundJob.findUniqueOrThrow({ where: { id: job.id } });
      assert.equal(current.attempts, attempt);
      assert(current.availableAt.getTime() >= before.getTime() + 5000 * 2 ** (attempt - 1));
      if (attempt < 6) {
        await runJobs(worker, email);
        assert.equal((await owner.backgroundJob.findUniqueOrThrow({ where: { id: job.id } })).attempts, attempt);
        await owner.backgroundJob.update({ where: { id: job.id }, data: { availableAt: new Date(0) } });
      }
    }
  } finally { fail = false; }
  assert.equal((await get("admin/jobs/failed", buyer)).statusCode, 403);
  assert.equal((await get("admin/jobs/failed", stale)).json().code, "OPERATOR_MFA_REQUIRED");
  const listing = await get("admin/jobs/failed", staff);
  assert.equal(listing.statusCode, 200, listing.body);
  assert.equal(listing.json().canRetry, false);
  assert.equal(listing.json().jobs[0].failureCode, "DELIVERY_FAILED");
  assert(!/credential|encryptedPayload|recipient|diagnostic|@example/i.test(listing.body));
  assert.equal((await post(path, {}, staff)).statusCode, 403);
  assert.equal((await post(path, {}, stale)).statusCode, 403);
  const retries = await Promise.all([post(path, {}, admin), post(path, {}, admin)]);
  assert.deepEqual(retries.map(response => response.statusCode).sort(), [200, 409]);
  assert.equal(await owner.adminAudit.count({ where: {
    action: "jobs.retry", resource: `job:${job.id}`, outcome: "SUCCEEDED",
  } }), 1);
  await runJobs(worker, email);
  assert.equal(accepted.get(job.id)?.recipient, buyer.user.email);
  await assert.rejects(worker.$queryRaw`SELECT public.retry_background_job(${job.id}::uuid)`, /permission denied/i);
  await assert.rejects(runtime.$queryRaw`SELECT public.prune_expired_auth()`, /permission denied/i);
});

test("cleanup removes expired authentication material and preserves audit, purchases and active sessions", async () => {
  const [buyer, item] = await Promise.all([actor(), product()]);
  const purchase = (await place(buyer, item.id)).json().order;
  const ancient = new Date(0);
  const old = await owner.session.create({ data: { userId: buyer.user.id, tokenHash: randomUUID(), expiresAt: ancient } });
  await owner.operatorChallenge.create({ data: { sessionId: old.id, purpose: "VERIFY", challenge: "synthetic", expiresAt: ancient } });
  await owner.operatorMfaGrant.create({ data: { userId: buyer.user.id, purpose: "ENROLL", expiresAt: ancient } });
  await owner.passwordReset.create({ data: { userId: buyer.user.id, tokenHash: "0".repeat(64), expiresAt: ancient } });
  await owner.authRateLimit.create({ data: { key: "1".repeat(64), count: 1, expiresAt: ancient } });
  const pending = await owner.user.create({ data: {
    email: `${randomUUID()}@example.invalid`, firstName: "Expired", lastName: "Signup",
    registrationPending: true, isActive: false, passwordHash: "pending-email-verification", updatedAt: ancient,
  } });
  const audit = await owner.adminAudit.create({ data: {
    action: "fixture.retained", actor: buyer.user.id, resource: `order:${purchase.id}`, outcome: "SUCCEEDED", correlationId: randomUUID(),
  } });
  assert.equal((await post("auth/password-reset/request", { email: buyer.user.email })).statusCode, 202);
  const oldIntake = await owner.backgroundJob.findFirstOrThrow({ where: { kind: "RESET_REQUEST", status: "READY" } });
  await owner.backgroundJob.update({ where: { id: oldIntake.id }, data: { expiresAt: ancient } });
  await runJobs(worker);
  const expired = await owner.backgroundJob.findUniqueOrThrow({ where: { id: oldIntake.id } });
  assert.deepEqual([expired.status, expired.encryptedPayload], ["EXPIRED", null]);
  const result = await prune(worker);
  assert(result[0]!.pruned >= 6);
  assert.equal(await owner.user.count({ where: { id: pending.id } }), 0);
  assert.equal(await owner.session.count({ where: { userId: buyer.user.id } }), 1);
  assert.equal(await owner.passwordReset.count({ where: { userId: buyer.user.id } }), 0);
  assert.equal(await owner.operatorMfaGrant.count({ where: { userId: buyer.user.id } }), 0);
  assert.equal(await owner.adminAudit.count({ where: { id: audit.id } }), 1);
  assert.equal(await owner.order.count({ where: { id: purchase.id } }), 1);
});

test("legacy and general relay provider preserve deterministic IDs and disallow redirects", async () => {
  const { relayEmailProvider } = await import("../src/jobs/email.js");
  const seen: { body: unknown; id: string | null }[] = [];
  const relay = "https://mail.example.invalid/hotlap";
  const transport: typeof fetch = async (input, options) => {
    assert.equal(input, relay);
    assert.equal(options?.redirect, "error");
    assert(options?.signal);
    seen.push({ body: JSON.parse(String(options.body)), id: new Headers(options.headers).get("idempotency-key") });
    return new Response(null, { status: 202 });
  };
  const message: EmailMessage = {
    id: randomUUID(), recipient: "fixture@example.invalid", kind: "RESET_LINK",
    resetUrl: "https://store.example.invalid/reset-password#token=fixture", subject: "Reset link", text: "Fixture link",
  };
  await relayEmailProvider(relay, "synthetic-secret", true, transport).send(message);
  await relayEmailProvider(relay, "synthetic-secret", false, transport).send(message);
  assert.deepEqual(seen, [
    { body: { recipient: message.recipient, resetUrl: message.resetUrl }, id: message.id },
    { body: { recipient: message.recipient, subject: message.subject, text: message.text, kind: message.kind }, id: message.id },
  ]);
});

test("notification drain finishes its in-flight delivery and stops claiming after shutdown begins", { timeout: 5000 }, async () => {
  const [buyer, first, next] = await Promise.all([actor(), product(), product()]);
  await runJobs(worker, email);
  const orders = await Promise.all([place(buyer, first.id), place(buyer, next.id)]);
  for (const response of orders) assert.equal(response.statusCode, 201, response.body);
  let markEntered!: (jobId: string) => void;
  let allowFinish!: () => void;
  const entered = new Promise<string>(resolve => { markEntered = resolve; });
  const delivery = new Promise<void>(resolve => { allowFinish = resolve; });
  let stopping = false;
  const slowRelay: EmailConfiguration = {
    key: email.key, provider: { orderEmail: true, async send(message) {
      markEntered(message.id);
      await delivery;
    } },
  };
  const processing = runJobs(worker, slowRelay, () => stopping);
  const activeId = await entered;
  stopping = true;
  allowFinish();
  await processing;
  assert.equal((await owner.backgroundJob.findUniqueOrThrow({ where: { id: activeId } })).status, "SUCCEEDED");
  const queued = await owner.backgroundJob.count({ where: {
    orderId: { in: orders.map(response => response.json().order.id) }, status: "READY",
  } });
  assert.equal(queued, 1);
});
