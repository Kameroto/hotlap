import { randomUUID } from "node:crypto";
import type { Order, PaymentIntent, PaymentRefund, PrismaClient } from "../generated/prisma/client.js";
import { enqueueOrderEmail } from "../jobs/outbox.js";
import { prisma } from "../lib/prisma.js";
import type { GatewayRefund, PaymentGateway } from "./gateway.js";
import { amountMinor } from "./money.js";
import { flagPayment, lockPaymentOrder, matchesGateway, paymentAudit, paymentConflict, type PaymentTx } from "./payment-service.js";

const reconciliationFields = {
  id: true, orderId: true, method: true, amountMinor: true, status: true, providerRefundId: true,
} as const;
type ReconciliationRefund = Pick<PaymentRefund, keyof typeof reconciliationFields>;

const refundTotal = async (tx: PaymentTx, orderId: string, successfulOnly: boolean) => {
  const result = await tx.paymentRefund.aggregate({
    where: { orderId, status: successfulOnly ? "SUCCEEDED" : { not: "REJECTED" } },
    _sum: { amountMinor: true },
  });
  return result._sum.amountMinor ?? 0n;
};

async function updateRefundedStatus(tx: PaymentTx, order: Pick<Order, "id" | "paymentStatus">, totalMinor: bigint) {
  const refunded = await refundTotal(tx, order.id, true);
  if (refunded === 0n) return;
  const status = refunded >= totalMinor ? "REFUNDED" : "PARTIALLY_REFUNDED";
  if (order.paymentStatus !== status) {
    await tx.order.update({ where: { id: order.id }, data: { paymentStatus: status }, select: { id: true } });
  }
}

export type RefundInput = { amountMinor: number; reason: string; externalRef?: string | undefined };

export async function requestRefund(
  tx: PaymentTx, orderId: string, key: string, input: RefundInput, gateway?: PaymentGateway,
) {
  await lockPaymentOrder(tx, orderId);
  const amount = BigInt(input.amountMinor);
  const externalRef = input.externalRef ?? null;
  const existing = await tx.paymentRefund.findUnique({ where: { orderId_requestKey: { orderId, requestKey: key } } });
  if (existing) {
    if (existing.amountMinor !== amount || existing.externalRef !== externalRef || existing.reason !== input.reason) {
      throw paymentConflict("This refund key was used with different details.");
    }
    return existing;
  }

  const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { paymentIntent: true } });
  const cod = order.paymentMethod === "CASH_ON_DELIVERY";
  const total = BigInt(amountMinor(order.total.toFixed(2)));
  if (cod) {
    if (!externalRef || !order.codCollectionReference || order.status !== "DELIVERED") {
      throw paymentConflict("A delivered order with verified COD collection and an external refund reference is required.");
    }
    if (await tx.paymentRefund.findUnique({ where: { orderId_externalRef: { orderId, externalRef } } })) {
      throw paymentConflict("This external refund was already recorded.");
    }
  } else {
    const intent = order.paymentIntent;
    if (externalRef || !intent?.captureId || intent.reviewReason || !gateway || !matchesGateway(intent, gateway)) {
      throw paymentConflict("A verified Cashfree capture without an open payment discrepancy is required.");
    }
  }
  if (!["PAID", "PARTIALLY_REFUNDED"].includes(order.paymentStatus) ||
      amount <= 0n || await refundTotal(tx, orderId, false) + amount > total) {
    throw paymentConflict("The amount exceeds the available refundable balance.");
  }
  const refund = await tx.paymentRefund.create({ data: {
    id: randomUUID().replaceAll("-", ""), orderId, requestKey: key, amountMinor: amount,
    method: cod ? "COD" : "GATEWAY", status: cod ? "SUCCEEDED" : "REQUESTED",
    reason: input.reason, externalRef,
  } });
  if (cod) await updateRefundedStatus(tx, order, total);
  await enqueueOrderEmail(tx, orderId, cod ? "REFUND_SUCCEEDED" : "REFUND_REQUESTED", refund.id);
  return refund;
}

async function applyRefund(tx: PaymentTx, intent: PaymentIntent, local: ReconciliationRefund, remote: GatewayRefund) {
  if (local.status === "SUCCEEDED" || local.status === "REJECTED") {
    if (remote.status === "PENDING") return;
    if (local.status !== remote.status) await flagPayment(tx, intent, "REFUND_STATUS_MISMATCH");
    return;
  }
  if (local.status === remote.status && local.providerRefundId === remote.reference) return;
  await tx.paymentRefund.update({ where: { id: local.id }, data: {
    status: remote.status, providerRefundId: remote.reference,
  }, select: { id: true } });
  await paymentAudit(tx, intent.orderId, `payment.refund.${remote.status.toLowerCase()}`);
  await enqueueOrderEmail(tx, intent.orderId, `REFUND_${remote.status}`, local.id);
}

async function applyRefunds(db: PrismaClient, orderId: string, refunds: GatewayRefund[]) {
  await db.$transaction(async tx => {
    await lockPaymentOrder(tx, orderId);
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId },
      select: { id: true, paymentStatus: true, paymentIntent: true } });
    const intent = order.paymentIntent;
    if (!intent?.captureId) return;
    for (const remote of refunds) {
      if (remote.orderId !== orderId) {
        await flagPayment(tx, intent, "REFUND_ORDER_MISMATCH");
        continue;
      }
      const referenced = await tx.paymentRefund.findUnique({ where: {
        orderId_providerRefundId: { orderId, providerRefundId: remote.reference },
      }, select: reconciliationFields });
      const requested = remote.id
        ? await tx.paymentRefund.findUnique({ where: { id: remote.id }, select: reconciliationFields }) : null;
      const local = referenced ?? requested;
      if (local) {
        if (local.orderId !== orderId || local.method !== "GATEWAY" ||
            (!referenced && local.id !== remote.id) || (referenced && requested && referenced.id !== requested.id) ||
            remote.paymentId !== intent.captureId || remote.currency !== intent.currency ||
            local.amountMinor !== BigInt(remote.amountMinor) ||
            (local.providerRefundId && local.providerRefundId !== remote.reference)) {
          await flagPayment(tx, intent, "REFUND_MISMATCH");
        } else {
          await applyRefund(tx, intent, local, remote);
        }
        continue;
      }
      // Cashfree can automatically refund a different attempt. It does not credit this capture.
      if (remote.paymentId !== intent.captureId || remote.status === "REJECTED") continue;
      const amount = BigInt(remote.amountMinor);
      if (remote.currency !== intent.currency || amount <= 0n ||
          await refundTotal(tx, orderId, false) + amount > intent.amountMinor) {
        await flagPayment(tx, intent, "EXTERNAL_REFUND_MISMATCH");
        continue;
      }
      const id = randomUUID().replaceAll("-", "");
      await tx.$executeRaw`
        INSERT INTO payment_refunds (id, "orderId", "requestKey", method, "amountMinor", status, "providerRefundId", reason)
        VALUES (${id}, ${orderId}, ${randomUUID()}::uuid, 'GATEWAY', ${amount},
          ${remote.status}::"PaymentRefundStatus", ${remote.reference}, 'Verified provider refund')
      `;
      await paymentAudit(tx, orderId, "payment.refund.external");
      await enqueueOrderEmail(tx, orderId, `REFUND_${remote.status}`, id);
    }
    await updateRefundedStatus(tx, order, intent.amountMinor);
  });
}

export async function reconcileOrderRefunds(gateway: PaymentGateway, orderId: string, db = prisma) {
  const intent = await db.paymentIntent.findUnique({ where: { orderId } });
  if (!intent || !matchesGateway(intent, gateway)) return [];
  const refunds = await gateway.getRefunds(orderId);
  await applyRefunds(db, orderId, refunds);
  return refunds;
}

export async function reconcileRefund(gateway: PaymentGateway, id: string, db = prisma) {
  const refund = await db.paymentRefund.findUnique({ where: { id }, select: {
    ...reconciliationFields, order: { select: { paymentIntent: true } },
  } });
  const intent = refund?.order.paymentIntent;
  if (!refund || !intent?.captureId || !matchesGateway(intent, gateway) ||
      !["REQUESTED", "PENDING"].includes(refund.status)) return;
  if (refund.providerRefundId) {
    await reconcileOrderRefunds(gateway, refund.orderId, db);
    return;
  }

  let remote = await gateway.getRefund(refund.orderId, id);
  if (!remote && refund.status === "REQUESTED" && !intent.reviewReason) {
    // A provider-side refund may have arrived since the operator authorized this request.
    await reconcileOrderRefunds(gateway, refund.orderId, db);
    const current = await db.paymentRefund.findUniqueOrThrow({ where: { id }, select: {
      status: true, order: { select: { paymentIntent: true } },
    } });
    if (current.status !== "REQUESTED" || current.order.paymentIntent?.reviewReason) return;
    // Use the globally unique local refund ID as the stable provider idempotency key.
    const key = `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`;
    await gateway.createRefund(refund.orderId, id, key, Number(refund.amountMinor));
    remote = await gateway.getRefund(refund.orderId, id);
  }
  if (remote) {
    if (remote.id !== id || remote.orderId !== refund.orderId || remote.paymentId !== intent.captureId ||
        remote.amountMinor !== Number(refund.amountMinor) || remote.currency !== intent.currency) {
      await db.$transaction(async tx => {
        await lockPaymentOrder(tx, refund.orderId);
        await flagPayment(tx, await tx.paymentIntent.findUniqueOrThrow({ where: { orderId: refund.orderId } }), "REFUND_MISMATCH");
      });
      return;
    }
    await applyRefunds(db, refund.orderId, [remote]);
  }
}
