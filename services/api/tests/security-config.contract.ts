import assert from "node:assert/strict";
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
