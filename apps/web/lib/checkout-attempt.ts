import type { CreateOrderRequest, DirectCheckoutQuote } from "@/types/order";

export type CheckoutAttempt = {
  key: string;
  fingerprint: string;
  cartQuoteToken?: string;
  direct?: {
    purchase: NonNullable<CreateOrderRequest["directPurchase"]>;
    quote: DirectCheckoutQuote;
    shippingMethod: CreateOrderRequest["shippingMethod"];
    paymentMethod: CreateOrderRequest["paymentMethod"];
  };
};

export function fingerprintCheckout(request: CreateOrderRequest) {
  return fingerprintRequest(request);
}

export async function fingerprintRequest(request: object): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(request)),
  );
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export function readCheckoutAttempt(userId: string): CheckoutAttempt | null {
  try {
    const record = JSON.parse(sessionStorage.getItem(`hotlap-checkout-attempt:${userId}`) ?? "null");
    if (typeof record?.key === "string" && typeof record.fingerprint === "string") {
      return { key: record.key, fingerprint: record.fingerprint, cartQuoteToken: record.cartQuoteToken, direct: record.direct };
    }
  } catch {
    // In-memory checkout state still covers retries when browser storage is unavailable.
  }
  return null;
}

export function saveCheckoutAttempt(userId: string, attempt: CheckoutAttempt | null): void {
  const storageKey = `hotlap-checkout-attempt:${userId}`;
  try {
    if (attempt) sessionStorage.setItem(storageKey, JSON.stringify(attempt));
    else sessionStorage.removeItem(storageKey);
  } catch {
    // The form retains the attempt for the current mount.
  }
}
