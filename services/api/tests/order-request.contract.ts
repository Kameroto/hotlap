import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "../src/utils/api-error.js";
import { createOrderBodySchema, orderIdempotencyKeySchema } from "../src/orders/order-schemas.js";
import { hashOrderRequest, resolveOrderReplay } from "../src/orders/order-request.js";

const base = {
  addressId: "8d20de83-f6a6-4932-8889-5acfa55dcab6",
  shippingMethod: "STANDARD",
  paymentMethod: "CASH_ON_DELIVERY",
};
const directPurchase = { productId: "03c49804-2bde-4ad1-8d58-8402fed89cf4", quantity: 1 };

test("validates UUID request keys and limits new orders to COD", () => {
  assert.equal(orderIdempotencyKeySchema.parse(base.addressId.toUpperCase()), base.addressId);
  for (const key of [undefined, "not-a-uuid", [base.addressId]]) {
    assert.equal(orderIdempotencyKeySchema.safeParse(key).success, false);
  }
  assert.equal(createOrderBodySchema.safeParse(base).success, true);
  for (const paymentMethod of ["UPI", "CARD", "NET_BANKING", "WALLET"]) {
    assert.equal(createOrderBodySchema.safeParse({ ...base, paymentMethod }).success, false);
  }
});

test("hashes the validated request independent of input property order", () => {
  const fingerprint = hashOrderRequest(createOrderBodySchema.parse(base));
  assert.equal(fingerprint, hashOrderRequest(createOrderBodySchema.parse({
    notes: null, paymentMethod: base.paymentMethod, shippingMethod: base.shippingMethod,
    addressId: base.addressId,
  })));
  for (const changed of [{ directPurchase }, { shippingMethod: "EXPRESS" }, { notes: "Changed" }]) {
    assert.notEqual(fingerprint, hashOrderRequest(createOrderBodySchema.parse({ ...base, ...changed })));
  }
});

test("replays the original order, rejects mismatched payloads and fails closed on broken claims", () => {
  const hash = hashOrderRequest(createOrderBodySchema.parse(base));
  const claim = { requestHash: hash, orderId: "original-order" };
  assert.equal(resolveOrderReplay(null, hash), null);
  assert.equal(resolveOrderReplay(claim, hash), claim.orderId);
  assert.throws(() => resolveOrderReplay(claim, "different"), (error: unknown) =>
    error instanceof ApiError && error.statusCode === 409 && error.code === "ORDER_IDEMPOTENCY_CONFLICT");
  assert.throws(() => resolveOrderReplay({ ...claim, orderId: null }, hash), /has no order/);
});
