import type { Order, PaymentIntent, PaymentRefund, UserRole } from "../generated/prisma/client.js";
import { amountMinor } from "./money.js";

export function refundView(refund: PaymentRefund) {
  return { id: refund.id, amountMinor: Number(refund.amountMinor), method: refund.method,
    status: refund.status, createdAt: refund.createdAt };
}

export function paymentSummary(order: Order & { paymentIntent: PaymentIntent | null; refunds: PaymentRefund[] }, role?: UserRole) {
  const intent = order.paymentIntent;
  const cod = order.paymentMethod === "CASH_ON_DELIVERY";
  if (!intent && !cod) return {};
  const operator = role === "ADMIN" || role === "STAFF";
  const charged = amountMinor(order.total.toFixed(2));
  const allocated = order.refunds.reduce((sum, refund) =>
    refund.status === "REJECTED" ? sum : sum + Number(refund.amountMinor), 0);
  const canRefund = ["PAID", "PARTIALLY_REFUNDED"].includes(order.paymentStatus) &&
    (cod ? Boolean(order.codCollectionReference && order.status === "DELIVERED") :
      Boolean(intent?.captureId && !intent.reviewReason));
  const status = intent?.reviewReason ? "REVIEW" : intent?.status;
  return {
    payment: {
      status, expiresAt: intent?.expiresAt, provider: intent?.provider,
      refunds: order.refunds.map(refund => ({
        ...refundView(refund),
        ...(operator && { reason: refund.reason, externalRef: refund.externalRef, providerRefundId: refund.providerRefundId }),
      })),
      ...(operator && {
        canReconcile: role === "ADMIN" && !!intent, reviewReason: intent?.reviewReason, providerOrderId: intent?.providerOrderId, captureId: intent?.captureId,
        refundableMinor: role === "ADMIN" && canRefund ? Math.max(0, charged - allocated) : 0,
      }),
    },
  };
}
