import assert from "node:assert/strict";
import { test } from "node:test";
import { assertRefreshIdentity, refreshTarget } from "./refresh-target.js";

const url = "postgresql://hotlap:password@127.0.0.1:5432/hotlap";
const loopback = { name: "hotlap", role: "hotlap", address: "127.0.0.1", port: 5432 };
const forwarded = { ...loopback, address: "172.19.0.23" };
const mismatch = /identity did not match/;

test("default TCP target verifies the loopback server address", () => {
  const target = refreshTarget("hotlap", url);
  assertRefreshIdentity(target, loopback);
  assert.throws(() => assertRefreshIdentity(target, forwarded), mismatch);
});

test("forwarded TCP target verifies the explicit address, database, role and port", () => {
  const target = refreshTarget("hotlap", url, forwarded.address);
  assert.equal(target.host, "127.0.0.1");
  assertRefreshIdentity(target, forwarded);
  for (const identity of [
    loopback,
    { ...forwarded, address: "172.19.0.24" },
    { ...forwarded, name: "other" },
    { ...forwarded, role: "other" },
    { ...forwarded, port: 5433 },
    undefined,
  ]) {
    assert.throws(() => assertRefreshIdentity(target, identity), mismatch);
  }
});

test("explicit addresses must be IP literals and cannot relax the loopback endpoint restriction", () => {
  for (const address of ["", "postgres", "172.19.0.0/16", "fe80::1%eth0"]) {
    assert.throws(() => refreshTarget("hotlap", url, address), /literal IP address/);
  }
  assert.throws(() => refreshTarget("hotlap", url.replace("127.0.0.1", forwarded.address), forwarded.address),
    /explicit local PostgreSQL URL/);
});

test("equivalent IPv6 addresses match", () => {
  const target = refreshTarget("hotlap", url.replace("127.0.0.1", "[::1]"), "fd00:0:0:0:0:0:0:23");
  assertRefreshIdentity(target, { ...loopback, address: "fd00::23" });
});

test("Unix socket targets require a socket identity", () => {
  const socketUrl = url + "?host=/var/run/postgresql";
  const target = refreshTarget("hotlap", socketUrl);
  assert.equal(target.host, "/var/run/postgresql");
  assertRefreshIdentity(target, { ...loopback, address: null, port: null });
  assert.throws(() => assertRefreshIdentity(target, loopback), mismatch);
  assert.throws(() => refreshTarget("hotlap", socketUrl, forwarded.address), /requires a TCP target/);
});
