import {
  apiRequest,
} from "@/lib/api/client";

import type {
  CreateOrderRequest,
  CreateOrderSupportRequest,
  DirectCheckoutQuote,
  DirectQuoteRequest,
  OrderDetailsResponse,
  OrdersResponse,
} from "@/types/order";

export function getDirectCheckoutQuote(request: DirectQuoteRequest, signal?: AbortSignal) {
  return apiRequest<DirectCheckoutQuote>("/orders/direct-quote", {
    method: "POST", body: JSON.stringify(request), signal,
  });
}

export async function createOrder(
  request: CreateOrderRequest,
  idempotencyKey: string,
): Promise<OrderDetailsResponse> {
  return apiRequest<OrderDetailsResponse>(
    "/orders",
    {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: JSON.stringify(
        request,
      ),
    },
  );
}

export async function getOrders(): Promise<OrdersResponse> {
  return apiRequest<OrdersResponse>(
    "/orders",
  );
}

export async function getOrderDetails(
  orderId: string,
): Promise<OrderDetailsResponse> {
  return apiRequest<OrderDetailsResponse>(
    `/orders/${encodeURIComponent(
      orderId,
    )}`,
  );
}

export function createOrderSupportRequest(orderId: string, request: CreateOrderSupportRequest) {
  return apiRequest<{ id: string }>(`/orders/${encodeURIComponent(orderId)}/requests`, {
    method: "POST", body: JSON.stringify(request),
  }, { retryAfterRefresh: false });
}

export function getPaymentOptions(signal: AbortSignal) {
  return apiRequest<{ online: boolean }>("/payment-options", { signal }, {
    includeAuthentication: false, retryAfterRefresh: false,
  });
}

export type HostedCheckout = {
  provider: string;
  mode: "sandbox" | "production";
  paymentSessionId: string;
};

export function checkOrderPayment(orderId: string, action: "resume" | "verify", signal?: AbortSignal) {
  return apiRequest<{ checkout: HostedCheckout | null }>(`/orders/${encodeURIComponent(orderId)}/payment`, {
    method: "POST", body: JSON.stringify({ action }), signal,
  }, { retryAfterRefresh: false });
}
