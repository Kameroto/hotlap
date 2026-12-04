import assert from "node:assert/strict";
import { test } from "node:test";
import { recoveryConfirmationSchema, recoveryRequestSchema, registerBodySchema } from "../src/auth/auth-schemas.js";

test("recovery normalizes addresses and rejects invalid or oversized input", () => {
  assert.deepEqual(recoveryRequestSchema.parse({ email: "  Synthetic@EXAMPLE.INVALID  " }),
    { email: "synthetic@example.invalid" });
  for (const email of ["invalid", `${"a".repeat(255)}@example.invalid`, null]) {
    assert.equal(recoveryRequestSchema.safeParse({ email }).success, false);
  }
});

test("confirmation validates an opaque URL-safe token and uses registration password policy", () => {
  const token = "T".repeat(43);
  for (const password of ["short", "lowercase123", "ValidPassword123", "Xy3".repeat(43)]) {
    assert.equal(recoveryConfirmationSchema.safeParse({ token, password }).success,
      registerBodySchema.shape.password.safeParse(password).success);
  }
  for (const invalid of ["", "x".repeat(42), "+".repeat(43), "x".repeat(44)]) {
    assert.equal(recoveryConfirmationSchema.safeParse({ token: invalid, password: "ValidPassword123" }).success, false);
  }
});
