import { changeStock, compareStockIdentity } from "../products/product-variants.js";
import { randomUUID } from "node:crypto";
import type { PaymentIntent, Prisma, PrismaClient } from "../generated/prisma/client.js";
import { enqueueOrderEmail } from "../jobs/outbox.js";
import { prisma } from "../lib/prisma.js";
import { orderNotFound } from "../orders/order-operations.js";
import { ApiError } from "../utils/api-error.js";
import type { GatewayAttempt, GatewayOrder, PaymentGateway } from "./gateway.js";

export type PaymentTx = Prisma.TransactionClient;
export const due = (milliseconds: number) => new Date(Date.now() + milliseconds);
export const matchesGateway = (intent: PaymentIntent, gateway: PaymentGateway) =>
  intent.provider === gateway.provider && intent.mode === gateway.mode;

export async function lockPaymentOrder(tx: PaymentTx, orderId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE`;
  if (!rows.length) throw orderNotFound();
}

export function paymentAudit(tx: PaymentTx, orderId: string, action: string, correlationId = randomUUID().toString()) {
  return tx.adminAudit.createMany({ data: {
    actor: null, action, resource: `order:${orderId}`, outcome: "SUCCEEDED", correlationId,
  } });
}

export async function flagPayment(tx: PaymentTx, intent: PaymentIntent, reason: string) {
  if (intent.reviewReason === reason) return;
  await tx.paymentIntent.update({ where: { orderId: intent.orderId }, data: { reviewReason: reason } });
  await paymentAudit(tx, intent.orderId, "payment.review");
}

async function releaseReservation(tx: PaymentTx, orderId: string, now: Date) {
  const order = await tx.order.findUniqueOrThrow({
    where: { id: orderId },
    select: { status: true, paymentStatus: true, couponId: true,
      items: { select: { productId: true, variantId: true, quantity: true } } },
  });
  if (order.status !== "PENDING" || order.paymentStatus !== "PENDING") throw new Error("Invalid reservation state.");
  const lines = order.items.map(line => {
    if (!line.productId) throw new Error("Reserved product is missing.");
    return { ...line, productId: line.productId };
  });
  for (const line of lines.toSorted(compareStockIdentity)) {
    if (await changeStock(tx, line, line.quantity) === undefined) {
      throw new Error("Reserved stock could not be restored.");
    }
  }
  if (order.couponId) {
    await tx.coupon.update({ where: { id: order.couponId, usageCount: { gt: 0 } }, data: { usageCount: { decrement: 1 } }, select: { id: true } });
  }
  await tx.paymentIntent.update({ where: { orderId }, data: { status: "EXPIRED" } });
  await tx.order.update({ where: { id: orderId }, data: {
    status: "CANCELLED", paymentStatus: "FAILED", cancelledAt: now,
  }, select: { id: true } });
  await paymentAudit(tx, orderId, "payment.expire");
  await enqueueOrderEmail(tx, orderId, "RESERVATION_EXPIRED");
}

export async function expireReservation(orderId: string, db = prisma) {
  await db.$transaction(async tx => {
    await lockPaymentOrder(tx, orderId);
    const intent = await tx.paymentIntent.findUniqueOrThrow({ where: { orderId } });
    const now = new Date();
    if (intent.status === "RESERVED" && intent.expiresAt <= now) await releaseReservation(tx, orderId, now);
  });
}

function orderMatches(intent: PaymentIntent, remote: GatewayOrder) {
  return remote.id === intent.orderId && remote.amountMinor === Number(intent.amountMinor) &&
    remote.currency === intent.currency &&
    Math.floor(remote.expiresAt.getTime() / 1000) === Math.floor(intent.expiresAt.getTime() / 1000) &&
    (!intent.providerOrderId || intent.providerOrderId === remote.reference);
}

async function applySnapshot(db: PrismaClient, orderId: string, remote: GatewayOrder, attempts: GatewayAttempt[]) {
  return db.$transaction(async tx => {
    await lockPaymentOrder(tx, orderId);
    const intent = await tx.paymentIntent.findUniqueOrThrow({ where: { orderId } });
    const now = new Date();
    async function review(reason: string) {
      await flagPayment(tx, intent, reason);
      if (intent.status === "RESERVED" && intent.expiresAt <= now) await releaseReservation(tx, orderId, now);
      return false;
    }

    if (!orderMatches(intent, remote)) return review("ORDER_MISMATCH");
    if (attempts.some(attempt => attempt.orderId !== orderId)) return review("ATTEMPT_ORDER_MISMATCH");

    if (!intent.providerOrderId) {
      await tx.paymentIntent.update({ where: { orderId }, data: { providerOrderId: remote.reference } });
    }

    // Append observations. A delayed failure cannot erase a verified success.
    for (const attempt of attempts) {
      const observation = {
        provider: intent.provider, mode: intent.mode, paymentId: attempt.id, status: attempt.status,
      };
      await tx.paymentAttempt.createMany({ data: {
        ...observation, orderId, amountMinor: attempt.amountMinor, currency: attempt.currency,
        captured: attempt.captured, completedAt: attempt.completedAt,
      }, skipDuplicates: true });
      const observed = await tx.paymentAttempt.findUniqueOrThrow({
        where: { provider_mode_paymentId_status: observation },
      });
      if (observed.orderId !== orderId || (attempt.status === "SUCCESS" && (
        observed.amountMinor !== BigInt(attempt.amountMinor) || observed.currency !== attempt.currency
      ))) return review("ATTEMPT_MISMATCH");
      // The API may expose SUCCESS before capture. Preserve the later capture as a separate observation.
      if (attempt.status === "SUCCESS" && attempt.captured && !observed.captured) {
        await tx.paymentAttempt.createMany({ data: {
          ...observation, status: "CAPTURED", orderId, amountMinor: attempt.amountMinor, currency: attempt.currency,
          captured: true, completedAt: attempt.completedAt,
        }, skipDuplicates: true });
      }
    }

    const successes = await tx.paymentAttempt.findMany({ where: {
      orderId, status: { in: ["SUCCESS", "CAPTURED"] }, captured: true,
    } });
    const ids = new Set(successes.map(attempt => attempt.paymentId));
    if (ids.size > 1 || (intent.captureId && ids.size > 0 && !ids.has(intent.captureId))) {
      return review("MULTIPLE_CAPTURES");
    }
    const capture = successes[0];
    if (capture && (capture.amountMinor !== intent.amountMinor || capture.currency !== intent.currency)) {
      return review("PAYMENT_AMOUNT_MISMATCH");
    }
    if (intent.reviewReason) {
      if (intent.status === "RESERVED" && intent.expiresAt <= now) await releaseReservation(tx, orderId, now);
      return false;
    }
    if (!intent.captureId && capture && remote.status === "PAID" &&
        attempts.some(attempt => attempt.id === capture.paymentId && attempt.status === "SUCCESS" && attempt.captured)) {
      // If expiry already released the hold, or the capture itself was late, the order stays cancelled.
      const onTime = intent.status === "RESERVED" && capture.completedAt !== null && capture.completedAt <= intent.expiresAt;
      if (!onTime && intent.status === "RESERVED") await releaseReservation(tx, orderId, now);
      await tx.paymentIntent.update({ where: { orderId }, data: {
        status: onTime ? "CAPTURED" : "LATE_CAPTURE", captureId: capture.paymentId,
      } });
      await tx.order.update({ where: { id: orderId }, data: {
        paymentStatus: "PAID", ...(onTime && { status: "CONFIRMED", confirmedAt: now }),
      }, select: { id: true } });
      await paymentAudit(tx, orderId, onTime ? "payment.capture" : "payment.late_capture");
      await enqueueOrderEmail(tx, orderId, onTime ? "PAYMENT_CONFIRMED" : "LATE_PAYMENT");
      return false;
    }
    if (intent.status === "RESERVED" && (intent.expiresAt <= now || ["EXPIRED", "TERMINATED"].includes(remote.status))) {
      await releaseReservation(tx, orderId, now);
      return false;
    }
    return intent.status === "RESERVED" && remote.status === "ACTIVE" && !capture;
  });
}

export async function reconcilePayment(gateway: PaymentGateway, orderId: string,
  { db = prisma, openCheckout = false, recoverCreate = false }: {
    db?: PrismaClient; openCheckout?: boolean; recoverCreate?: boolean;
  } = {}) {
  if (openCheckout) await db.paymentIntent.updateMany({
    where: { orderId, provider: gateway.provider, mode: gateway.mode, status: "RESERVED",
      checkoutRequestedAt: null, expiresAt: { gt: new Date() }, reviewReason: null },
    data: { checkoutRequestedAt: new Date() },
  });
  const intent = await db.paymentIntent.findUnique({ where: { orderId }, include: {
    order: { select: { userId: true, customerPhone: true } },
  } });
  if (!intent || !matchesGateway(intent, gateway)) return null;

  try {
    let remote = await gateway.getOrder(orderId);
    if (!remote && (openCheckout || recoverCreate) && intent.checkoutRequestedAt &&
        !intent.providerOrderId && !intent.reviewReason &&
        intent.status === "RESERVED" && intent.expiresAt > new Date() && intent.order.userId) {
      try {
        remote = await gateway.createOrder({
          id: orderId, key: intent.createKey, amountMinor: Number(intent.amountMinor),
          expiresAt: intent.expiresAt, customerId: intent.order.userId, phone: intent.order.customerPhone,
        });
      } catch (error) {
        remote = await gateway.getOrder(orderId);
        if (!remote) throw error;
      }
    }
    if (!remote) return null;
    const attempts = orderMatches(intent, remote) ? await gateway.getAttempts(orderId) : [];
    const resumable = await applySnapshot(db, orderId, remote, attempts);
    if (openCheckout && resumable && remote.sessionId) {
      return { provider: gateway.provider, mode: gateway.mode, paymentSessionId: remote.sessionId };
    }
    return null;
  } finally {
    if (intent.status === "RESERVED" && intent.expiresAt <= new Date()) await expireReservation(orderId, db);
  }
}

export function paymentConflict(message: string) {
  return new ApiError({ statusCode: 409, code: "PAYMENT_CONFLICT", message });
}
