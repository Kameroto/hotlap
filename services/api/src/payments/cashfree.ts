import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { env } from "../config/env.js";
import { ApiError } from "../utils/api-error.js";
import type { GatewayEvent, GatewayRefund, PaymentGateway } from "./gateway.js";
import { amountMinor, rupees } from "./money.js";

export const CASHFREE_WEBHOOK_PATH = "/api/v1/webhooks/cashfree";
const providerId = z.union([z.string().regex(/^\d{1,40}$/), z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)])
  .transform(String);
const merchantId = z.string().regex(/^[A-Za-z0-9_-]{3,45}$/);
const optionalRefundId = z.union([merchantId, z.literal("")]).nullish().transform(value => value || null);
const money = z.number().nonnegative().refine(value => /^\d{1,10}(\.\d{1,2})?$/.test(String(value))).transform(amountMinor);
const currency = z.string().regex(/^[A-Z]{3}$/);
const state = z.string().regex(/^[A-Z_]{1,40}$/);
const date = z.string().refine(value => Number.isFinite(Date.parse(value))).transform(value => new Date(value));
const orderContract = z.object({
  order_id: merchantId, cf_order_id: providerId, order_amount: money, order_currency: currency,
  order_status: state, order_expiry_time: date, payment_session_id: z.string().min(1).max(2048).nullish(),
}).transform(order => ({
  id: order.order_id, reference: order.cf_order_id, amountMinor: order.order_amount,
  currency: order.order_currency, status: order.order_status, expiresAt: order.order_expiry_time,
  ...(order.payment_session_id && { sessionId: order.payment_session_id }),
}));

const attemptsContract = z.array(z.object({
  cf_payment_id: providerId, order_id: merchantId, payment_amount: money, payment_currency: currency,
  payment_status: state, is_captured: z.boolean().nullish(), payment_completion_time: date.nullish(),
}).transform(payment => ({
  id: payment.cf_payment_id, orderId: payment.order_id, amountMinor: payment.payment_amount,
  currency: payment.payment_currency, status: payment.payment_status, captured: payment.is_captured === true,
  completedAt: payment.payment_completion_time ?? null,
})));

const refundContract = z.object({
  cf_payment_id: providerId, cf_refund_id: providerId, refund_id: optionalRefundId, order_id: merchantId,
  refund_amount: money, refund_currency: currency, refund_status: state,
}).transform((refund): GatewayRefund => ({
  id: refund.refund_id ?? null, orderId: refund.order_id, paymentId: refund.cf_payment_id,
  reference: refund.cf_refund_id, amountMinor: refund.refund_amount, currency: refund.refund_currency,
  status: refund.refund_status === "SUCCESS" ? "SUCCEEDED" :
    ["CANCELLED", "REJECTED"].includes(refund.refund_status) ? "REJECTED" : "PENDING",
}));

const paymentEvent = z.object({
  order: z.object({ order_id: merchantId }),
  payment: z.object({ cf_payment_id: providerId }),
});
const refundEvent = z.object({
  order_id: merchantId.nullish(), refund_id: optionalRefundId, cf_payment_id: providerId, cf_refund_id: providerId,
});

function rejectedWebhook() {
  return new ApiError({ statusCode: 401, code: "INVALID_PAYMENT_SIGNATURE", message: "Webhook authentication failed." });
}

export function gatewayUnavailable() {
  return new ApiError({ statusCode: 503, code: "PAYMENT_PROVIDER_UNAVAILABLE", message: "Payment verification is temporarily unavailable." });
}

export function cashfreeGateway(config: {
  mode: PaymentGateway["mode"];
  clientId: string;
  secret: string;
  webOrigin: string;
  webhookOrigin: string;
}, transport: typeof fetch = fetch): PaymentGateway {
  const { mode, clientId, secret, webOrigin, webhookOrigin } = config;
  const base = mode === "sandbox" ? "https://sandbox.cashfree.com/pg" : "https://api.cashfree.com/pg";

  async function request(path: string, options?: { key: string; body: object }) {
    let response: Response;
    try {
      response = await transport(base + path, {
        method: options ? "POST" : "GET",
        redirect: "error",
        signal: AbortSignal.timeout(5000),
        headers: {
          accept: "application/json", "x-api-version": "2026-01-01",
          "x-client-id": clientId, "x-client-secret": secret, "x-request-id": randomUUID(),
          ...(options && { "content-type": "application/json", "x-idempotency-key": options.key }),
        },
        ...(options && { body: JSON.stringify(options.body) }),
      });
    } catch {
      throw gatewayUnavailable();
    }
    if (!options && response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw gatewayUnavailable();
    }
    if (options && path.endsWith("/refunds")) {
      await response.body?.cancel();
      return null;
    }
    return response.json().catch(() => { throw gatewayUnavailable(); }) as Promise<unknown>;
  }

  function parse<T>(contract: z.ZodType<T>, value: unknown): T {
    const result = contract.safeParse(value);
    if (!result.success) throw gatewayUnavailable();
    return result.data;
  }

  const orderPath = (id: string) => `/orders/${encodeURIComponent(id)}`;
  return {
    provider: "cashfree",
    mode,
    async createOrder(input) {
      return parse(orderContract, await request("/orders", { key: input.key, body: {
        order_id: input.id, order_amount: Number(rupees(input.amountMinor)), order_currency: "INR",
        order_expiry_time: input.expiresAt.toISOString(),
        customer_details: { customer_id: input.customerId, customer_phone: input.phone },
        order_meta: {
          return_url: `${webOrigin}/account/orders/${input.id}?payment=return`,
          notify_url: webhookOrigin + CASHFREE_WEBHOOK_PATH,
        },
      } }));
    },
    async getOrder(id) {
      const response = await request(orderPath(id));
      return response === null ? null : parse(orderContract, response);
    },
    async getAttempts(id) {
      return parse(attemptsContract, await request(orderPath(id) + "/payments"));
    },
    async createRefund(orderId, refundId, key, minor) {
      await request(orderPath(orderId) + "/refunds", { key, body: {
        refund_id: refundId, refund_amount: Number(rupees(minor)), refund_speed: "STANDARD",
      } });
    },
    async getRefunds(orderId) {
      const response = await request(orderPath(orderId) + "/refunds");
      return parse(z.array(refundContract), response);
    },
    async getRefund(orderId, refundId) {
      const response = await request(orderPath(orderId) + "/refunds/" + encodeURIComponent(refundId));
      return response === null ? null : parse(refundContract, response);
    },
    authenticateEvent(body, headers): GatewayEvent | null {
      const signature = headers["x-webhook-signature"];
      const time = headers["x-webhook-timestamp"];
      if (typeof signature !== "string" || !/^[A-Za-z0-9+/]{43}=$/.test(signature) ||
          typeof time !== "string" || !/^\d{13}$/.test(time)) throw rejectedWebhook();
      const expected = createHmac("sha256", secret).update(time).update(body).digest();
      if (!timingSafeEqual(expected, Buffer.from(signature, "base64"))) throw rejectedWebhook();
      try {
        const { type, data } = z.object({ type: state, data: z.unknown() }).parse(JSON.parse(body.toString("utf8")));
        if (["PAYMENT_SUCCESS_WEBHOOK", "PAYMENT_FAILED_WEBHOOK", "PAYMENT_USER_DROPPED_WEBHOOK"].includes(type)) {
          const { order, payment } = paymentEvent.parse(data);
          return { kind: type, orderId: order.order_id, paymentId: payment.cf_payment_id };
        }
        if (["REFUND_STATUS_WEBHOOK", "AUTO_REFUND_STATUS_WEBHOOK"].includes(type)) {
          const payload = z.object({ refund: refundEvent.optional(), auto_refund: refundEvent.optional() }).parse(data);
          const refund = type === "REFUND_STATUS_WEBHOOK" ? payload.refund : payload.auto_refund;
          if (!refund) throw new Error("Invalid refund notification.");
          if (!refund.order_id && type === "AUTO_REFUND_STATUS_WEBHOOK") return null;
          if (!refund.order_id) throw new Error("Missing refund order ID.");
          return { kind: type, orderId: refund.order_id, refundId: refund.cf_refund_id, paymentId: refund.cf_payment_id };
        }
        return null;
      } catch {
        throw new ApiError({ statusCode: 400, code: "INVALID_PAYMENT_EVENT", message: "Invalid payment event." });
      }
    },
  };
}

export function configuredCashfree() {
  const { CASHFREE_MODE: mode, CASHFREE_CLIENT_ID: clientId, CASHFREE_CLIENT_SECRET: secret,
    WEB_ORIGIN: webOrigin, PAYMENT_WEBHOOK_ORIGIN: webhookOrigin } = env;
  if (!mode || !clientId || !secret || !webhookOrigin) return undefined;
  return cashfreeGateway({ mode, clientId, secret, webOrigin, webhookOrigin });
}
