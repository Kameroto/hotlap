import { createHash } from "node:crypto";
import { amountMinor, MAX_AMOUNT_MINOR } from "../payments/money.js";
import { ApiError } from "../utils/api-error.js";

const FREE_STANDARD_SHIPPING_THRESHOLD =
  5000;

const STANDARD_SHIPPING_COST = 199;
const EXPRESS_SHIPPING_COST = 499;

export function getShippingCostMinor(
  shippingMethod: "STANDARD" | "EXPRESS",
  subtotal: number,
): number {
  if (
    shippingMethod ===
    "EXPRESS"
  ) {
    return EXPRESS_SHIPPING_COST * 100;
  }

  return subtotal >=
    FREE_STANDARD_SHIPPING_THRESHOLD * 100
    ? 0
    : STANDARD_SHIPPING_COST * 100;
}

export function getDirectSubtotalMinor(unitMinor: number, quantity: number) {
  if (unitMinor > Math.floor(MAX_AMOUNT_MINOR / quantity)) {
    throw new ApiError({
      statusCode: 409, code: "DIRECT_TOTAL_OUT_OF_RANGE", message: "Reduce the quantity to continue checkout.",
    });
  }
  return unitMinor * quantity;
}

export function buildDirectQuote(
  productId: string,
  subtotalMinor: number,
  quantity: number,
  coupon: { code: string; isValid: boolean; discountAmount: number; message: string } | null,
  variantId?: string,
) {
  const discountMinor = coupon?.isValid ? amountMinor(coupon.discountAmount) : 0;
  const shipping = (method: "STANDARD" | "EXPRESS") => {
    const cost = getShippingCostMinor(method, subtotalMinor);
    return { cost: cost / 100, total: (subtotalMinor - discountMinor + cost) / 100 };
  };
  const standard = shipping("STANDARD");
  const express = shipping("EXPRESS");
  const quoteToken = createHash("sha256").update(JSON.stringify([
    productId, quantity, subtotalMinor, coupon?.code ?? null, coupon?.isValid ?? null,
    discountMinor, standard.cost, express.cost, ...(variantId ? [variantId] : []),
  ])).digest("hex");

  return {
    quantity, subtotal: subtotalMinor / 100, discountAmount: discountMinor / 100,
    coupon, ...(variantId ? { variantId } : {}), shipping: { STANDARD: standard, EXPRESS: express }, quoteToken,
  };
}
