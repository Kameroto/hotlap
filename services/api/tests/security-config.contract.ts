import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { environmentSchema } from "../src/config/env.js";

test("production requires an exact HTTPS origin, a generated signing secret and bounded access tokens", () => {
  const input = {
    NODE_ENV: "production", DATABASE_URL: "postgresql://fixture@127.0.0.1:1/unused",
    WEB_ORIGIN: "https://store.example.invalid",
    ACCESS_TOKEN_SECRET: "0123456789abcdefghijklmnopqrstuvwxyzABCDEFG",
  };
  assert.equal(environmentSchema.safeParse(input).success, true);
  for (const change of [
    { WEB_ORIGIN: "http://store.example.invalid" }, { WEB_ORIGIN: input.WEB_ORIGIN + "/path" },
    { ACCESS_TOKEN_SECRET: "x".repeat(48) }, { ACCESS_TOKEN_EXPIRES_IN: "2h" },
    { PASSWORD_RESET_RELAY_URL: "https://mail.example.invalid" },
    { TRUSTED_PROXY_CIDRS: "0.0.0.0/0" }, { TRUSTED_PROXY_CIDRS: "true" }, { DATABASE_URL: "postgresql://%" },
  ]) assert.equal(environmentSchema.safeParse({ ...input, ...change }).success, false);
  assert.deepEqual(environmentSchema.parse({ ...input, TRUSTED_PROXY_CIDRS: "127.0.0.1, 192.0.2.0/24" }).TRUSTED_PROXY_CIDRS,
    ["127.0.0.1", "192.0.2.0/24"]);
});

test("production relays require an independent outbox key and worker login", () => {
  const input = {
    NODE_ENV: "production", DATABASE_URL: "postgresql://api@127.0.0.1:1/unused",
    WEB_ORIGIN: "https://store.example.invalid", EMAIL_RELAY_URL: "https://mail.example.invalid",
    WORKER_DATABASE_URL: "postgresql://worker@127.0.0.1:1/unused",
    ACCESS_TOKEN_SECRET: randomBytes(32).toString("base64url"),
    EMAIL_RELAY_TOKEN: randomBytes(32).toString("base64url"),
    EMAIL_OUTBOX_KEY: randomBytes(32).toString("base64url"),
  };
  assert.equal(environmentSchema.parse(input).ONLINE_PAYMENTS_ENABLED, false);
  for (const change of [
    { EMAIL_OUTBOX_KEY: undefined }, { EMAIL_OUTBOX_KEY: input.ACCESS_TOKEN_SECRET },
    { EMAIL_RELAY_URL: "http://mail.example.invalid" }, { WORKER_DATABASE_URL: undefined },
    { WORKER_DATABASE_URL: "postgresql://%61pi@127.0.0.1:1/unused" },
  ]) assert.equal(environmentSchema.safeParse({ ...input, ...change }).success, false);
});

test("processes with an external worker do not share database or signing credentials", () => {
  const input = {
    NODE_ENV: "production", DATABASE_URL: "postgresql://runtime@127.0.0.1:1/unused",
    WEB_ORIGIN: "https://store.example.invalid", EMAIL_RELAY_URL: "https://mail.example.invalid",
    ACCESS_TOKEN_SECRET: randomBytes(32).toString("base64url"),
    EMAIL_RELAY_TOKEN: randomBytes(32).toString("base64url"),
    EMAIL_OUTBOX_KEY: randomBytes(32).toString("base64url"),
    BACKGROUND_WORK_MODE: "external",
  };
  assert.equal(environmentSchema.safeParse(input).success, true);
  const worker = { ...input, BACKGROUND_WORK_MODE: "worker", DATABASE_URL: "postgresql://worker@127.0.0.1:1/unused" };
  assert.equal(environmentSchema.safeParse(worker).success, false);
  assert.equal(environmentSchema.safeParse({ ...worker, ACCESS_TOKEN_SECRET: undefined }).success, true);
  assert.equal(environmentSchema.safeParse({ ...input, WORKER_DATABASE_URL: worker.DATABASE_URL }).success, false);
});
