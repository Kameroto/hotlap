import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import { Client } from "pg";
import type { PrismaClient, UserRole } from "../src/generated/prisma/client.js";

const publicPath = "/api/v1/business-settings";
const adminPath = "/api/v1/admin/business-settings";
const storefront = "http://127.0.0.1:3100";
const blank = {
  brandName: "HotLap", legalName: null, description: null, publicAddress: null, gstin: null,
  businessPhone: null, supportPhone: null, whatsappPhone: null, generalEmail: null, supportEmail: null,
  instagramUrl: null, facebookUrl: null, youtubeUrl: null, xUrl: null, operatingHours: null, timezone: null, weeklySchedule: null,
};
let owner: PrismaClient;
let runtime: PrismaClient;
let app: Awaited<ReturnType<typeof import("../src/app.js").buildApp>>;
let admin: Awaited<ReturnType<typeof session>>;
let ownerUrl: URL;

before(async () => {
  assert(!process.env.DATABASE_URL, "Unset the application's DATABASE_URL.");
  ownerUrl = new URL(process.env.HOTLAP_BUSINESS_TEST_URL ?? "");
  assert.equal(ownerUrl.hostname, "127.0.0.1");
  assert.equal(ownerUrl.pathname, "/hotlap_ui8d_fresh");
  assert.equal(ownerUrl.username, "ui8d_owner");
  assert(Number(ownerUrl.port) >= 1024 && Number(ownerUrl.port) <= 65535);
  assert.equal(ownerUrl.search, "");
  const probe = new Client({ connectionString: ownerUrl.href, connectionTimeoutMillis: 1000 });
  await probe.connect();
  try {
    const { rows } = await probe.query(`SELECT shobj_description(oid, 'pg_database') AS marker
      FROM pg_database WHERE datname = current_database()`);
    assert.deepEqual(rows, [{ marker: "hotlap-ui8d-242-247-disposable" }]);
  } finally {
    await probe.end();
  }

  process.env.NODE_ENV = "test";
  process.env.DOTENV_CONFIG_PATH = "/dev/null";
  process.env.DATABASE_URL = asRole("runtime");
  process.env.WEB_ORIGIN = storefront;
  process.env.ACCESS_TOKEN_SECRET = randomUUID() + randomUUID();
  process.env.LOG_LEVEL = "silent";
  const { PrismaClient } = await import("../src/generated/prisma/client.js");
  owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: ownerUrl.href }) });
  assert.equal(await owner.businessSettings.count(), 1);
  assert.equal((await owner.businessSettings.findUniqueOrThrow({ where: { id: 1 } })).revision, 1);
  ({ prisma: runtime } = await import("../src/lib/prisma.js"));
  const { buildApp } = await import("../src/app.js");
  app = await buildApp({}, { onlineEnabled: false });
  admin = await session("ADMIN");
});

after(async () => {
  await app?.close();
  await Promise.all([owner?.$disconnect(), runtime?.$disconnect()]);
});

function asRole(role: string) {
  const url = new URL(ownerUrl);
  url.username = `ui8d_${role}`;
  return url.href;
}

async function session(role: UserRole, minutesSinceMfa = 0) {
  const user = await owner.user.create({ data: {
    email: `${randomUUID()}@example.invalid`, firstName: "Fixture", lastName: "Operator", passwordHash: "fixture",
    emailVerifiedAt: new Date(), role: "CUSTOMER",
  } });
  if (role === "ADMIN") {
    await owner.$executeRaw`SELECT set_bootstrap_admin(${user.id}::uuid, true, ${randomUUID()}::uuid)`;
  } else if (role === "STAFF") {
    await owner.user.update({ where: { id: user.id }, data: { role } });
  }
  const tokenSession = await owner.session.create({ data: {
    userId: user.id, expiresAt: new Date(Date.now() + 300_000), tokenHash: randomUUID(),
    operatorMfaAt: new Date(Date.now() - minutesSinceMfa * 60_000),
  } });
  const token = app.jwt.sign({ sub: user.id, sid: tokenSession.id, email: user.email, role });
  return { userId: user.id, headers: { authorization: `Bearer ${token}`, origin: storefront } };
}

function save(payload: Record<string, unknown>, headers: Record<string, string | undefined> = admin.headers) {
  return app.inject({ method: "PUT", url: adminPath, headers, payload });
}

async function current() {
  return owner.businessSettings.findUniqueOrThrow({ where: { id: 1 } });
}

test("migration seeds the singleton; public GET projects only publishable fields", async () => {
  const result = await app.inject(publicPath);
  assert.equal(result.statusCode, 200);
  assert.equal(result.headers["cache-control"], "no-store");
  const { description, operatingHours, timezone } = await current();
  assert.deepEqual(result.json(), { settings: { ...blank, description, operatingHours, timezone } });
  await assert.rejects(owner.businessSettings.create({ data: { id: 2, brandName: "Second singleton" } }));
});

test("runtime can read and update published fields; lifecycle, metadata and other roles are restricted", async () => {
  for (const statement of [
    'SELECT "createdAt" FROM business_settings',
    "INSERT INTO business_settings (id, \"brandName\") VALUES (1, 'Other')",
    "UPDATE business_settings SET id = 1",
    "UPDATE business_settings SET \"createdAt\" = now()",
    "DELETE FROM business_settings",
    "TRUNCATE business_settings",
  ]) {
    await assert.rejects(runtime.$executeRawUnsafe(statement), /permission denied/i);
  }
  for (const role of ["worker", "audit"]) {
    const client = new Client({ connectionString: asRole(role) });
    await client.connect();
    try {
      await assert.rejects(client.query("SELECT * FROM business_settings"), { code: "42501" });
    } finally {
      await client.end();
    }
  }
});

test("admin read and write require a current ADMIN session and recent MFA", async () => {
  for (const [headers, status] of [
    [{}, 401],
    [(await session("CUSTOMER")).headers, 403],
    [(await session("STAFF")).headers, 403],
    [(await session("ADMIN", 16)).headers, 403],
  ] as const) {
    assert.equal((await app.inject({ url: adminPath, headers })).statusCode, status);
    assert.equal((await save({ ...blank, revision: 1 }, headers)).statusCode, status);
  }
  const allowed = await app.inject({ url: adminPath, headers: admin.headers });
  assert.equal(allowed.statusCode, 200);
  assert.equal(allowed.json().settings.revision, 1);
  assert.equal(allowed.headers["cache-control"], "no-store");
});

test("writes require a matching origin and reject cross-site browser requests", async () => {
  const initial = await current();
  for (const headers of [
    { authorization: admin.headers.authorization },
    { ...admin.headers, origin: "https://wrong.example.invalid" },
    { ...admin.headers, "sec-fetch-site": "cross-site" },
  ]) {
    assert.equal((await save({ ...blank, revision: 1 }, headers)).statusCode, 403);
  }
  assert.deepEqual(await current(), initial);
});

test("invalid fields are rejected without state changes", async () => {
  const initial = await current();
  for (const invalid of [
    { brandName: " " }, { description: "x".repeat(1201) }, { publicAddress: "<script>" },
    { gstin: "bad" }, { supportPhone: "1234" }, { whatsappPhone: "javascript:alert(1)" },
    { generalEmail: "missing-domain" }, { operatingHours: "By appointment" }, { timezone: "Mars/Olympus" },
    { instagramUrl: "http://instagram.com/example" }, { instagramUrl: "https://instagram.com.evil.invalid/example" },
    { facebookUrl: "https://facebook.com@wrong.example.invalid/profile" },
    { youtubeUrl: "https://www.youtube.com/redirect" }, { xUrl: "https://x.com/..", internal: true },
  ]) {
    const result = await save({ ...blank, revision: 1, ...invalid });
    assert.equal(result.statusCode, 400, JSON.stringify(invalid));
    assert.equal(result.json().code, "VALIDATION_ERROR");
  }
  assert.deepEqual(await current(), initial);
});

test("valid settings publish immediately with a correlated audit record", async () => {
  const payload = { ...blank, revision: 1, brandName: " Fixture Shop ", supportPhone: "+12025550123",
    whatsappPhone: "+12025550124", supportEmail: "help@example.invalid", instagramUrl: "https://www.instagram.com/example/",
    operatingHours: "Weekdays\r\n09:00 to 17:00", timezone: "Asia/Kolkata" };
  const response = await save(payload);
  assert.equal(response.statusCode, 200, response.body);
  const { revision, updatedAt, ...settings } = response.json().settings;
  assert.equal(revision, 2);
  assert.ok(updatedAt);
  assert.equal(settings.brandName, "Fixture Shop");
  assert.equal(settings.operatingHours, "Weekdays\n09:00 to 17:00");
  assert.deepEqual((await app.inject(publicPath)).json(), { settings });
  const audit = await owner.adminAudit.findFirstOrThrow({ where: { correlationId: String(response.headers["x-request-id"]) } });
  assert.equal(audit.action, "business.update");
  assert.equal(audit.resource, "business-settings:1");
  assert.equal(audit.outcome, "SUCCEEDED");
  assert.equal(audit.actor, admin.userId);
});

test("simultaneous saves accept one revision and reject stale writers", async () => {
  const results = await Promise.all([
    save({ ...blank, revision: 2, brandName: "First writer" }),
    save({ ...blank, revision: 2, brandName: "Second writer" }),
  ]);
  assert.deepEqual(results.map(result => result.statusCode).sort(), [200, 409]);
  assert.equal(results.find(result => result.statusCode === 409)!.json().code, "BUSINESS_SETTINGS_STALE");
  assert.equal((await current()).revision, 3);
});

test("a failed success-audit insert rolls back all changes", async () => {
  const initial = await current();
  await owner.$executeRaw`CREATE FUNCTION reject_business_test_audit() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.action = 'business.update' AND NEW.outcome = 'SUCCEEDED' THEN RAISE EXCEPTION 'fixture audit denial'; END IF;
      RETURN NEW;
    END $$`;
  try {
    await owner.$executeRaw`CREATE TRIGGER business_test_audit BEFORE INSERT ON admin_audit
      FOR EACH ROW EXECUTE FUNCTION reject_business_test_audit()`;
    const response = await save({ ...blank, revision: 3, brandName: "Uncommitted" });
    assert.equal(response.statusCode, 500);
    assert.deepEqual(await current(), initial);
    const records = await owner.adminAudit.findMany({ where: { correlationId: String(response.headers["x-request-id"]) } });
    assert.deepEqual(records.map(record => record.outcome), ["FAILED"]);
  } finally {
    await owner.$executeRaw`DROP TRIGGER IF EXISTS business_test_audit ON admin_audit`;
    await owner.$executeRaw`DROP FUNCTION reject_business_test_audit()`;
  }
});

test("timezone options include Kolkata and fractional offsets, and reflect daylight saving", async () => {
  const { timezoneOptions } = await import("../src/business/settings.js");
  const winter = new Map(timezoneOptions(new Date("2027-01-15T12:00:00Z")).map(({ id, label }) => [id, label]));
  const summer = new Map(timezoneOptions(new Date("2027-07-15T12:00:00Z")).map(({ id, label }) => [id, label]));
  assert.match(winter.get("Asia/Kolkata")!, /GMT\+05:30/);
  assert.match(winter.get("Asia/Kathmandu")!, /GMT\+05:45/);
  assert.match(winter.get("America/New_York")!, /GMT-05:00/);
  assert.match(summer.get("America/New_York")!, /GMT-04:00/);
  const response = await app.inject({ url: adminPath, headers: admin.headers });
  assert(response.json().timezones.length > 300);
  assert.equal((await app.inject(publicPath)).json().timezones, undefined);
});

test("validates complete days and persists canonical zones without rewriting legacy hours", async () => {
  const schedule = {
    monday: { opensAt: "09:15", closesAt: "17:45" }, tuesday: null, wednesday: null,
    thursday: null, friday: null, saturday: null, sunday: null,
  };
  const { operatingHours: _legacy, ...input } = blank;
  const legacy = "By appointment and some Saturdays";
  await owner.businessSettings.update({ where: { id: 1 }, data: { operatingHours: legacy } });
  const { revision } = await current();
  const { sunday: _sunday, ...incomplete } = schedule;
  for (const invalid of [
    { weeklySchedule: incomplete },
    { weeklySchedule: { ...schedule, extra: null } },
    { weeklySchedule: { ...schedule, tuesday: { closed: true, opensAt: "09:15", closesAt: "17:45" } } },
    { weeklySchedule: { ...schedule, monday: { opensAt: "9:15", closesAt: "17:45" } } },
    { weeklySchedule: { ...schedule, monday: { opensAt: "09:00", closesAt: "09:00" } } },
    { weeklySchedule: { ...schedule, monday: { opensAt: "22:00", closesAt: "03:00" } } },
    { timezone: "+05:30" }, { timezone: null },
  ]) {
    const rejected = await save({ ...input, revision, timezone: "Asia/Calcutta", weeklySchedule: schedule, ...invalid });
    assert.equal(rejected.statusCode, 400, rejected.body);
  }
  const saved = await save({ ...input, revision, timezone: "Asia/Calcutta", weeklySchedule: schedule });
  assert.equal(saved.statusCode, 200, saved.body);
  const published = (await app.inject(publicPath)).json().settings;
  assert.deepEqual(published.weeklySchedule, schedule);
  assert.equal(published.operatingHours, legacy);
  assert.equal(published.timezone, "Asia/Kolkata");
  const reloaded = await app.inject({ url: adminPath, headers: admin.headers });
  assert.deepEqual(reloaded.json().settings.weeklySchedule, schedule);
  assert.equal((await save({ ...input, revision, timezone: "Asia/Kolkata", weeklySchedule: null })).statusCode, 409);
  const cleared = await save({ ...input, revision: revision + 1, timezone: null, weeklySchedule: null });
  assert.equal(cleared.statusCode, 200, cleared.body);
  assert.equal(cleared.json().settings.weeklySchedule, null);
  assert.equal(cleared.json().settings.timezone, null);
  assert.equal(cleared.json().settings.operatingHours, legacy);
});
