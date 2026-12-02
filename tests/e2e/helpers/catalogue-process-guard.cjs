/* global require, process */
/* eslint-disable @typescript-eslint/no-require-imports -- Synchronous vanilla-Node --require preload, without a child TypeScript loader. */
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');

// Injected only into the runner's Next.js children, never the user's services.
const run = process.env.HOTLAP_E2E_RUN_DIR;
if (!run || !path.isAbsolute(run)) throw new Error('Missing catalogue runtime ownership directory');
const raw = fs.readFileSync('/proc/self/stat', 'utf8');
const fields = raw.slice(raw.lastIndexOf(') ') + 2).split(' ');
const identity = {
  run, pid: process.pid, ppid: process.ppid, start: fields[19],
  name: raw.slice(raw.indexOf('(') + 1, raw.lastIndexOf(') ')),
  executable: process.execPath, commandLine: process.argv,
};
const record = exitCode => {
  const file = path.join(run, 'owned', `${process.pid}-${identity.start}.json`);
  fs.writeFileSync(`${file}.tmp`, JSON.stringify({ ...identity, exitCode }));
  fs.renameSync(`${file}.tmp`, file);
};
record(null);
process.on('exit', record);

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const normalized = Array.isArray(args[0]) ? args[0] : args;
  const option = normalized[0];
  const port = Number(option && typeof option === 'object' ? option.port : option);
  const strict = process.env.HOTLAP_E2E_STRICT_EGRESS === '1';
  const host = option && typeof option === 'object' ? option.host : normalized[1];
  // The staged Turbopack PostCSS worker receives an ephemeral loopback RPC port
  // from its compiler parent. Its generated entry point stays under this run.
  const compilerEntry = path.relative(run, process.argv[1] ?? '');
  const compilerRpc = strict && /^web\/\.next\/dev\/build\/[a-f0-9]+\.js$/.test(compilerEntry) &&
    process.argv.length === 3 && process.argv[2] === String(port) && port >= 1024 &&
    fs.readdirSync(path.join(run, 'owned')).some(file => file.startsWith(`${process.ppid}-`));
  const trusted = (host === '127.0.0.1' || host === '::1') &&
    ([4100, Number(process.env.HOTLAP_E2E_FONT_PORT)].includes(port) || compilerRpc);
  if ([3000, 4000, 5432].includes(port) || (strict && !trusted)) {
    const file = path.join(run, 'blocked-connections.jsonl');
    if (!fs.existsSync(file) || fs.statSync(file).size < 65536) {
      fs.appendFileSync(file, JSON.stringify({ utc: new Date().toISOString(), pid: process.pid, port }) + '\n');
    }
    throw new Error(`Catalogue runner forbids outbound port ${port}`);
  }
  return connect.apply(this, args);
};

// Next's development overlay checks registry tags after the first client joins.
// Give the owned compiler its installed version without an outbound request.
if (process.env.HOTLAP_E2E_STRICT_EGRESS === '1' && process.env.NODE_ENV === 'development') {
  const fetch = globalThis.fetch;
  const version = process.env.HOTLAP_E2E_NEXT_VERSION;
  globalThis.fetch = function (input, init) {
    if (input === 'https://registry.npmjs.org/-/package/next/dist-tags' &&
        (!init || init.method === undefined || init.method === 'GET')) {
      return Promise.resolve(globalThis.Response.json({ latest: version, canary: version }));
    }
    return fetch(input, init);
  };
}
