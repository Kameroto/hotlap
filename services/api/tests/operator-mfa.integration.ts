import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { after, before, test } from "node:test";
import type { EmailConfiguration } from "../src/jobs/email.js";
import { PrismaPg } from "@prisma/adapter-pg";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { requireOrderTestDatabase } from "./order-test-database.js";

let owner: InstanceType<typeof import("../src/generated/prisma/client.js").PrismaClient>;
let runtime: typeof import("../src/lib/prisma.js").prisma;
let app: Awaited<ReturnType<typeof import("../src/app.js").buildApp>>;
let hashPassword: typeof import("../src/auth/password.js").hashPassword;
const delivered: string[] = [];
let runJobs: typeof import("../src/jobs/notifications.js").runNotificationJobs;
const emailConfig: EmailConfiguration = { key: Buffer.alloc(32, 23), provider: { orderEmail: false,
  async send(message) { delivered.push(message.recipient); },
} };
const password = "SyntheticOperator123";
const origin = "http://localhost:3000";
const base = "/api/v1/admin/mfa";
const database = "/api/v1/database";

before(async () => {
  await requireOrderTestDatabase();
  const ownerUrl = new URL(process.env.DATABASE_URL!);
  const runtimeUrl = new URL(ownerUrl);
  runtimeUrl.username = "hotlap_213_runtime";
  process.env.DATABASE_URL = runtimeUrl.href;
  const { PrismaClient } = await import("../src/generated/prisma/client.js");
  owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: ownerUrl.href }) });
  ({ prisma: runtime } = await import("../src/lib/prisma.js"));
  ({ hashPassword } = await import("../src/auth/password.js"));
  const [identity] = await runtime.$queryRaw<{ role: string; socket: boolean; db: string }[]>`
    SELECT current_user AS role, inet_client_addr() IS NULL AS socket, current_database() AS db
  `;
  assert.deepEqual(identity, { role: "hotlap_213_runtime", socket: true, db: ownerUrl.pathname.slice(1) });
  const { buildApp } = await import("../src/app.js");
  ({ runNotificationJobs: runJobs } = await import("../src/jobs/notifications.js"));
  app = await buildApp({ email: emailConfig });
});
after(async () => {
  try { await app?.close(); } finally { await Promise.all([owner?.$disconnect(), runtime?.$disconnect()]); }
});

function hash(bytes: Buffer | string) { return createHash("sha256").update(bytes).digest(); }
function b64(bytes: Uint8Array) { return Buffer.from(bytes).toString("base64url"); }
function testAuthenticator() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = publicKey.export({ format: "jwk" });
  const key = isoCBOR.encode(new Map<number, number | Uint8Array>([
    [1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x!, "base64url")], [-3, Buffer.from(jwk.y!, "base64url")],
  ]));
  const idBytes = randomBytes(24);
  const id = b64(idBytes);
  const credential = { id, rawId: id, type: "public-key", clientExtensionResults: {} };
  const data = (type: string, challenge: string, site = origin) => Buffer.from(JSON.stringify({ type, challenge, origin: site }));
  return {
    id,
    attest(challenge: string, site = origin) {
      const idLength = Buffer.alloc(2);
      idLength.writeUInt16BE(idBytes.length);
      const authData = Buffer.concat([hash("localhost"), Buffer.from([0x45]), Buffer.alloc(20), idLength, idBytes, key]);
      const attestationObject = isoCBOR.encode(new Map<string, string | Map<string, never> | Uint8Array>([
        ["fmt", "none"], ["attStmt", new Map<string, never>()], ["authData", authData],
      ]));
      return { ...credential, response: {
        clientDataJSON: b64(data("webauthn.create", challenge, site)), attestationObject: b64(attestationObject),
      } };
    },
    assert(challenge: string, counter: number, uv = true) {
      const count = Buffer.alloc(4);
      count.writeUInt32BE(counter);
      const authenticatorData = Buffer.concat([hash("localhost"), Buffer.from([uv ? 0x05 : 0x01]), count]);
      const clientDataJSON = data("webauthn.get", challenge);
      const signature = sign("sha256", Buffer.concat([authenticatorData, hash(clientDataJSON)]), privateKey);
      return { ...credential, response: { authenticatorData: b64(authenticatorData), clientDataJSON: b64(clientDataJSON), signature: b64(signature) } };
    },
  };
}

async function user(role: "CUSTOMER" | "STAFF" = "STAFF") {
  return owner.user.create({ data: {
    email: `${randomUUID()}@example.invalid`, firstName: "Synthetic", lastName: "Operator",
    role, emailVerifiedAt: new Date(), passwordHash: await hashPassword(password),
  } });
}
function cookie(response: { headers: Record<string, unknown> }) {
  const value = response.headers["set-cookie"];
  assert.equal(typeof value, "string");
  return String(value).split(";")[0]!;
}
function auth(response: { json(): { accessToken: string } }) {
  return { authorization: `Bearer ${response.json().accessToken}` };
}
function sessionId(headers: ReturnType<typeof auth>) {
  return app.jwt.decode<{ sid: string }>(headers.authorization.slice(7))!.sid;
}
function client(remoteAddress: string) {
  function post(url: string, payload: object = {}, headers: Record<string, string> = {}) {
    return app.inject({ method: "POST", url, payload, headers, remoteAddress });
  }
  return {
    post,
    async login(email: string) {
      const result = await post("/api/v1/auth/login", { email, password });
      assert.equal(result.statusCode, 200, result.body);
      return { headers: auth(result), cookie: cookie(result) };
    },
    async options(headers: ReturnType<typeof auth>, purpose: string, fields: object = {}) {
      const result = await post(`${base}/options`, { purpose, ...fields }, headers);
      assert.equal(result.statusCode, 200, result.body);
      return result.json<{ challengeId: string; options: { challenge: string } }>();
    },
    finish(headers: ReturnType<typeof auth>, challengeId: string, credential: object) {
      return post(`${base}/finish`, { challengeId, credential }, headers);
    },
    get(url: string, headers: ReturnType<typeof auth>) {
      return app.inject({ url, headers, remoteAddress });
    },
  };
}
async function grant(userId: string, purpose: "ENROLL" | "RECOVER") {
  const correlationId = randomUUID();
  await owner.$executeRaw`SELECT public.issue_operator_mfa_grant(${userId}::uuid, ${purpose}::public."OperatorMfaPurpose", ${correlationId}::uuid)`;
  const event = await owner.adminAudit.findFirstOrThrow({ where: { correlationId } });
  assert.equal(event.actor, "db:hotlap_4c3_owner");
  assert.equal(event.action, purpose === "ENROLL" ? "operator.mfa.authorize_enrollment" : "operator.mfa.authorize_recovery");
}
async function enroll(c: ReturnType<typeof client>, operator: Awaited<ReturnType<typeof user>>, key: ReturnType<typeof testAuthenticator>) {
  const signed = await c.login(operator.email);
  await grant(operator.id, "ENROLL");
  const step = await c.options(signed.headers, "ENROLL", { password });
  const done = await c.finish(signed.headers, step.challengeId, key.attest(step.options.challenge));
  assert.equal(done.statusCode, 200, done.body);
  return c.login(operator.email);
}
async function verify(c: ReturnType<typeof client>, headers: ReturnType<typeof auth>, key: ReturnType<typeof testAuthenticator>, counter: number) {
  const step = await c.options(headers, "VERIFY");
  const done = await c.finish(headers, step.challengeId, key.assert(step.options.challenge, counter));
  assert.equal(done.statusCode, 200, done.body);
  const result = await c.post("/api/v1/auth/refresh", {}, { cookie: cookie(done) });
  assert.equal(result.statusCode, 200, result.body);
  return auth(result);
}

test("enrollment requires a grant and password; valid rotation rejects old access, refresh and concurrent proof replay", async () => {
  const c = client("192.0.2.21");
  const operator = await user();
  const customer = await user("CUSTOMER");
  const key = testAuthenticator();
  const first = await c.login(operator.email);
  assert.equal((await c.get(base, first.headers)).statusCode, 200);
  const blocked = await c.get(database, first.headers);
  assert.equal(blocked.statusCode, 403);
  assert.equal(blocked.json().code, "OPERATOR_MFA_REQUIRED");
  assert.equal((await c.post(`${base}/options`, { purpose: "ENROLL", password }, first.headers)).statusCode, 403);
  assert.equal((await c.post(`${base}/options`, { purpose: "ENROLL", password }, (await c.login(customer.email)).headers)).statusCode, 403);
  await grant(operator.id, "ENROLL");
  assert.equal((await c.post(`${base}/options`, { purpose: "ENROLL", password: "WrongPass123" }, first.headers)).statusCode, 403);
  const bad = await c.options(first.headers, "ENROLL", { password });
  const wrongOrigin = await c.finish(first.headers, bad.challengeId, key.attest(bad.options.challenge, "https://unapproved.example.invalid"));
  assert.equal(wrongOrigin.statusCode, 403);
  assert.equal((await c.finish(first.headers, bad.challengeId, key.attest(bad.options.challenge))).statusCode, 403);
  const step = await c.options(first.headers, "ENROLL", { password });
  assert.equal((await c.finish(first.headers, step.challengeId, key.attest(step.options.challenge))).statusCode, 200);
  assert.equal((await c.post("/api/v1/auth/refresh", {}, { cookie: first.cookie })).statusCode, 401);
  assert.equal(await owner.operatorMfaGrant.count({ where: { userId: operator.id } }), 0);
  const signed = await c.login(operator.email);
  const request = await c.options(signed.headers, "VERIFY");
  const assertion = key.assert(request.options.challenge, 1);
  const results = await Promise.all([c.finish(signed.headers, request.challengeId, assertion), c.finish(signed.headers, request.challengeId, assertion)]);
  const done = results.find(result => result.statusCode === 200);
  assert(done);
  assert(results.some(result => [401, 403].includes(result.statusCode)));
  assert.equal((await c.get(database, signed.headers)).statusCode, 401);
  assert.equal((await c.post("/api/v1/auth/refresh", {}, { cookie: signed.cookie })).statusCode, 401);
  const refreshed = await c.post("/api/v1/auth/refresh", {}, { cookie: cookie(done) });
  assert.equal((await c.get(database, auth(refreshed))).statusCode, 200);
  await owner.session.update({ where: { id: sessionId(auth(refreshed)) }, data: { operatorMfaAt: new Date(0) } });
  assert.equal((await c.get(database, auth(refreshed))).statusCode, 403);
  const evidence = await owner.adminAudit.findFirstOrThrow({ where: { correlationId: String(done.headers["x-request-id"]) } });
  assert.equal(evidence.action, "operator.mfa.verify");
  assert.equal(evidence.outcome, "SUCCEEDED");
  assert(!JSON.stringify(evidence).includes(assertion.response.signature));
});

test("expired and cross-session challenges, missing user verification and stale counters fail", async () => {
  const c = client("192.0.2.22");
  const operator = await user();
  const key = testAuthenticator();
  const signed = await enroll(c, operator, key);
  const second = await c.login(operator.email);
  const step = await c.options(signed.headers, "VERIFY");
  assert.equal((await c.finish(second.headers, step.challengeId, key.assert(step.options.challenge, 1))).statusCode, 403);
  await owner.operatorChallenge.update({ where: { id: step.challengeId }, data: { expiresAt: new Date(0) } });
  assert.equal((await c.finish(signed.headers, step.challengeId, key.assert(step.options.challenge, 1))).statusCode, 403);
  const noUv = await c.options(signed.headers, "VERIFY");
  assert.equal((await c.finish(signed.headers, noUv.challengeId, key.assert(noUv.options.challenge, 1, false))).statusCode, 403);
  const otherHandle = await c.options(signed.headers, "VERIFY");
  const wrongOwner = key.assert(otherHandle.options.challenge, 1);
  assert.equal((await c.finish(signed.headers, otherHandle.challengeId, {
    ...wrongOwner, response: { ...wrongOwner.response, userHandle: b64(Buffer.from(randomUUID())) },
  })).statusCode, 403);
  await verify(c, signed.headers, key, 2);
  const next = await c.options(second.headers, "VERIFY");
  assert.equal((await c.finish(second.headers, next.challengeId, key.assert(next.options.challenge, 1))).statusCode, 403);
});

test("replacement requires recent MFA; recovery consumes the owner grant, retires factors and revokes all sessions", async () => {
  const c = client("192.0.2.23");
  const operator = await user();
  const key = testAuthenticator();
  const replacement = testAuthenticator();
  const recovered = testAuthenticator();
  const signed = await enroll(c, operator, key);
  assert.equal((await c.post(`${base}/options`, { purpose: "REPLACE", credentialId: key.id, password }, signed.headers)).statusCode, 403);
  const verified = await verify(c, signed.headers, key, 1);
  const replace = await c.options(verified, "REPLACE", { credentialId: key.id, password });
  const replaced = await c.finish(verified, replace.challengeId, replacement.attest(replace.options.challenge));
  assert.equal(replaced.statusCode, 200, replaced.body);
  assert.equal((await c.get(database, verified)).statusCode, 401);
  assert.equal(await owner.operatorCredential.count({ where: { id: key.id } }), 0);
  const signedAgain = await c.login(operator.email);
  assert.equal((await c.post(`${base}/options`, { purpose: "RECOVER", password }, signedAgain.headers)).statusCode, 403);
  const reset = await c.post("/api/v1/auth/password-reset/request", { email: operator.email });
  assert.equal(reset.statusCode, 202);
  await runJobs(owner, emailConfig);
  assert.equal(await owner.passwordReset.count({ where: { userId: operator.id } }), 0);
  assert(!delivered.includes(operator.email));
  await grant(operator.id, "RECOVER");
  assert.equal((await c.get(database, signedAgain.headers)).statusCode, 401);
  assert.equal(await owner.operatorCredential.count({ where: { userId: operator.id } }), 0);
  const recoverySession = await c.login(operator.email);
  const recover = await c.options(recoverySession.headers, "RECOVER", { password });
  const recovery = await c.finish(recoverySession.headers, recover.challengeId, recovered.attest(recover.options.challenge));
  assert.equal(recovery.statusCode, 200, recovery.body);
  assert.deepEqual(await owner.operatorCredential.findMany({ where: { userId: operator.id }, select: { id: true } }), [{ id: recovered.id }]);
  assert.equal(await owner.operatorMfaGrant.count({ where: { userId: operator.id } }), 0);
  assert.equal(await owner.session.count({ where: { userId: operator.id, revokedAt: null } }), 0);
});


test("demotion invalidates previous factors and enrollment grants even after promotion", async () => {
  const c = client("192.0.2.24");
  const operator = await user();
  const key = testAuthenticator();
  const signed = await enroll(c, operator, key);
  const verified = await verify(c, signed.headers, key, 1);
  await owner.operatorMfaGrant.create({ data: { userId: operator.id, purpose: "RECOVER", expiresAt: new Date(Date.now() + 300_000) } });
  await owner.user.update({ where: { id: operator.id }, data: { role: "CUSTOMER" } });
  assert.equal((await c.get(database, verified)).statusCode, 401);
  await owner.user.update({ where: { id: operator.id }, data: { role: "STAFF" } });
  assert.equal(await owner.operatorCredential.count({ where: { userId: operator.id } }), 0);
  assert.equal(await owner.operatorMfaGrant.count({ where: { userId: operator.id } }), 0);
  assert.equal((await c.get(database, verified)).statusCode, 401);
  const again = await c.login(operator.email);
  assert.equal((await c.post(`${base}/options`, { purpose: "VERIFY" }, again.headers)).statusCode, 403);
});
