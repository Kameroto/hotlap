import assert from "node:assert/strict";
import { realpath, stat } from "node:fs/promises";
import { Client } from "pg";

export async function requireOrderTestDatabase(): Promise<void> {
  const runId = process.env.HOTLAP_ORDER_TEST_RUN;
  const port = Number(process.env.HOTLAP_ORDER_TEST_PORT);
  assert.equal(process.env.NODE_ENV, "test");
  assert(runId && /^[a-f0-9]{24}$/.test(runId), "Missing disposable database run identity");
  assert(Number.isInteger(port) && port >= 49152 && port <= 65535, "Use a dedicated high port");
  assert(!process.env.DATABASE_URL, "Unset inherited DATABASE_URL");
  assert(!Object.keys(process.env).some(name => name.startsWith("PG")), "Unset inherited PG settings");

  const root = `/tmp/hotlap-4c3-${runId}`;
  const socketDir = `${root}/socket`;
  for (const directory of [root, socketDir]) {
    assert.equal(await realpath(directory), directory);
    const metadata = await stat(directory);
    assert(metadata.isDirectory() && metadata.uid === process.getuid?.());
    assert.equal(metadata.mode & 0o777, 0o700);
  }
  assert((await stat(`${socketDir}/.s.PGSQL.${port}`)).isSocket());

  const user = "hotlap_4c3_owner";
  const database = `hotlap_4c3_${runId}`;
  const probe = new Client({ host: socketDir, port, user, database, connectionTimeoutMillis: 1000 });
  await probe.connect();
  try {
    const { rows } = await probe.query<{
      name: string; role: string; tcp: string | null; marker: string | null; table: string | null;
    }>(`
      SELECT current_database() AS name, current_user AS role, inet_client_addr() AS tcp,
      shobj_description(oid, 'pg_database') AS marker, to_regclass('public.order_requests')::text AS "table"
      FROM pg_database WHERE datname = current_database()
    `);
    assert.deepEqual(rows, [{
      name: database, role: user, tcp: null, marker: `hotlap-4c3:${runId}`, table: "order_requests",
    }]);
    const settings = await probe.query<{ directory: string; listeners: string; superuser: boolean }>(
      `SELECT current_setting('data_directory') AS directory,
       current_setting('listen_addresses') AS listeners,
       rolsuper AS superuser FROM pg_roles WHERE rolname = current_user`,
    );
    assert.deepEqual(settings.rows, [{ directory: `${root}/data`, listeners: "", superuser: false }]);
  } finally {
    await probe.end();
  }

  // The application adapter reads this URL. No inherited DATABASE_URL is used.
  process.env.DATABASE_URL = `postgresql://${user}@localhost/${database}?host=${encodeURIComponent(socketDir)}&port=${port}`;
  process.env.DOTENV_CONFIG_PATH = "/dev/null";
  process.env.ACCESS_TOKEN_SECRET = "synthetic-order-integrity-tests-only-secret";
  process.env.LOG_LEVEL = "silent";
  delete process.env.PASSWORD_RESET_RELAY_URL;
  delete process.env.PASSWORD_RESET_RELAY_TOKEN;
}
