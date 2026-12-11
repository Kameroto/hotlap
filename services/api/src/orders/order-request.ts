import { createHash } from "node:crypto";
import { ApiError } from "../utils/api-error.js";
import type { CreateOrderBody } from "./order-schemas.js";

export function hashOrderRequest(request: CreateOrderBody): string {
  const address = request.deliveryAddress;
  const direct = request.directPurchase;

  // Keep the version and field order stable for previously committed requests.
  return createHash("sha256").update(JSON.stringify([
    1,
    direct ? [direct.productId, direct.quantity, ...(direct.variantId ? [direct.variantId] : [])] : null,
    request.addressId ?? null,
    address ? [
      address.recipientName, address.phone, address.addressLine1,
      address.addressLine2 ?? null, address.city, address.state,
      address.postalCode, address.country,
    ] : null,
    request.shippingMethod,
    request.paymentMethod,
    request.notes ?? null,
    ...(direct?.quoteToken ? [direct.couponCode ?? null, direct.quoteToken] : []),
    ...(request.cartQuoteToken ? [request.cartQuoteToken] : []),
  ])).digest("hex");
}

export function resolveOrderReplay(
  request: { requestHash: string; orderId: string | null } | null,
  requestHash: string,
): string | null {
  if (!request) return null;
  if (request.requestHash !== requestHash) {
    throw new ApiError({
      statusCode: 409,
      code: "ORDER_IDEMPOTENCY_CONFLICT",
      message: "This checkout request key was already used with different details.",
    });
  }
  if (!request.orderId) {
    throw new Error("Committed order request has no order");
  }
  return request.orderId;
}
