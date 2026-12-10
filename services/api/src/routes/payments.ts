import { createHash } from "node:crypto";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { audit, authorizeAdmin, verifyMutationAuthority } from "../admin/security.js";
import { authenticateRequest } from "../auth/authenticate.js";
import { consumeAuthBudget } from "../auth/password-recovery.js";
import { prisma } from "../lib/prisma.js";
import { orderResource, parseOrderOperation } from "../orders/order-operation-schemas.js";
import { orderNotFound } from "../orders/order-operations.js";
import { orderIdempotencyKeySchema } from "../orders/order-schemas.js";
import { CASHFREE_WEBHOOK_PATH, gatewayUnavailable } from "../payments/cashfree.js";
import type { PaymentGateway } from "../payments/gateway.js";
import { MAX_AMOUNT_MINOR } from "../payments/money.js";
import { reconcilePayment } from "../payments/payment-service.js";
import { refundView } from "../payments/payment-summary.js";
import { receivePaymentEvent } from "../payments/reconciliation.js";
import { requestRefund } from "../payments/refunds.js";
import { ApiError } from "../utils/api-error.js";

export type PaymentOptions = { gateway?: PaymentGateway | undefined; onlineEnabled: boolean };

const paymentBody = z.strictObject({ action: z.enum(["resume", "verify"]) });
const refundBody = z.strictObject({
  amountMinor: z.number().int().positive().max(MAX_AMOUNT_MINOR),
  reason: z.string().trim().min(3).max(250).regex(/^[^\p{Cc}]+$/u),
  externalRef: z.string().trim().regex(/^[A-Za-z0-9._/-]{3,120}$/).optional(),
});

export const paymentRoutes: FastifyPluginAsync<PaymentOptions> = async (app, { gateway, onlineEnabled }) => {
  app.get("/api/v1/payment-options", async (_request, reply) => {
    reply.header("cache-control", "no-store");
    return { online: onlineEnabled && !!gateway };
  });

  app.post("/api/v1/orders/:orderId/payment", { preHandler: authenticateRequest }, async request => {
    const { orderId } = parseOrderOperation(orderResource, request.params);
    const { action } = parseOrderOperation(paymentBody, request.body);
    const intent = await prisma.paymentIntent.findFirst({
      where: { orderId, order: { userId: request.user.sub } },
      select: { orderId: true },
    });
    if (!intent) throw orderNotFound();
    if (!await consumeAuthBudget("payment-customer", request.user.sub, 20)) {
      throw new ApiError({ statusCode: 429, code: "PAYMENT_RATE_LIMITED", message: "Try checking payment again shortly." });
    }
    if (!gateway) throw gatewayUnavailable();
    const checkout = await reconcilePayment(gateway, orderId, { openCheckout: action === "resume" });
    return { checkout };
  });

  app.post("/api/v1/admin/orders/:orderId/payment/reconcile", async request => {
    await authorizeAdmin(request, "payment.reconcile", "order");
    const { orderId } = parseOrderOperation(orderResource, request.params);
    const resource = `order:${orderId}`;
    try {
      await prisma.$transaction(async tx => {
        await verifyMutationAuthority(tx, request, "payment.reconcile");
        const intent = await tx.paymentIntent.findUnique({ where: { orderId } });
        if (!intent) throw orderNotFound();
        if (!gateway || gateway.mode !== intent.mode || gateway.provider !== intent.provider) throw gatewayUnavailable();
        // Queue work durably alongside the operator audit, including for older orders.
        const id = createHash("sha256").update("operator:" + request.id).digest("hex");
        await tx.paymentEvent.create({ data: { id, orderId, kind: "OPERATOR_RECONCILE" } });
        await audit(request, "payment.reconcile", resource, "SUCCEEDED", tx);
      });
      return { id: orderId };
    } catch (error) {
      await audit(request, "payment.reconcile", resource, error instanceof ApiError ? "DENIED" : "FAILED");
      throw error;
    }
  });

  app.post("/api/v1/admin/orders/:orderId/refunds", async (request, reply) => {
    await authorizeAdmin(request, "payment.refund", "order");
    const { orderId } = parseOrderOperation(orderResource, request.params);
    const resource = `order:${orderId}`;
    try {
      const key = parseOrderOperation(orderIdempotencyKeySchema, request.headers["idempotency-key"]);
      const input = parseOrderOperation(refundBody, request.body);
      const refund = await prisma.$transaction(async tx => {
        await verifyMutationAuthority(tx, request, "payment.refund");
        const record = await requestRefund(tx, orderId, key, input, gateway);
        await audit(request, "payment.refund", `${resource}/refund:${record.id}`, "SUCCEEDED", tx);
        return record;
      });
      return reply.code(202).send({ refund: refundView(refund) });
    } catch (error) {
      await audit(request, "payment.refund", resource, error instanceof ApiError ? "DENIED" : "FAILED");
      throw error;
    }
  });

  await app.register(async webhook => {
    webhook.removeContentTypeParser("application/json");
    webhook.addContentTypeParser("application/json", { parseAs: "buffer" }, (_request, body, done) => done(null, body));
    webhook.post<{ Body: Buffer }>(CASHFREE_WEBHOOK_PATH, async (request, reply) => {
      if (!gateway) throw orderNotFound();
      if (!Buffer.isBuffer(request.body)) throw new ApiError({
        statusCode: 400, code: "INVALID_PAYMENT_EVENT", message: "Invalid payment event.",
      });
      const event = gateway.authenticateEvent(request.body, request.headers);
      if (event) await receivePaymentEvent(gateway, event, request.body);
      return reply.code(200).send({ received: true });
    });
  });
};
