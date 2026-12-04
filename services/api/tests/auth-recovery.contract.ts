import assert from "node:assert/strict";
import { test } from "node:test";
import { recoveryConfirmationSchema, recoveryRequestSchema } from "../src/auth/auth-schemas.js";

test("recovery normalizes addresses and rejects invalid or oversized input", () => {
  assert.deepEqual(recoveryRequestSchema.parse({ email: "  Synthetic@EXAMPLE.INVALID  " }),
    { email: "synthetic@example.invalid" });
  for (const email of ["invalid", `${"a".repeat(255)}@example.invalid`, null]) {
    assert.equal(recoveryRequestSchema.safeParse({ email }).success, false);
  }
});

test("confirmation validates an opaque URL-safe token and uses the password policy", () => {
  const token = "T".repeat(43);
  for (const [password, valid] of [["short", false], ["lowercase123", false], ["ValidPassword123", true], ["Xy3".repeat(43), false]] as const) {
    assert.equal(recoveryConfirmationSchema.safeParse({ token, password }).success,
      valid);
  }
  for (const invalid of ["", "x".repeat(42), "+".repeat(43), "x".repeat(44)]) {
    assert.equal(recoveryConfirmationSchema.safeParse({ token: invalid, password: "ValidPassword123" }).success, false);
  }
});
