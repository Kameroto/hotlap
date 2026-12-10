import { createHash } from "node:crypto";
import type { PaymentEvent, PrismaClient } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import type { GatewayEvent, PaymentGateway } from "./gateway.js";
import { due, expireReservation, reconcilePayment } from "./payment-service.js";
import { reconcileOrderRefunds, reconcileRefund } from "./refunds.js";

const minute = 60_000;
const day = 24 * 60 * minute;
const batchSize = 10;

export async function receivePaymentEvent(gateway: PaymentGateway, event: GatewayEvent, raw: Buffer) {
  const intent = await prisma.paymentIntent.findFirst({
    where: { orderId: event.orderId, provider: gateway.provider, mode: gateway.mode },
    select: { orderId: true },
  });
  if (!intent) return;
  const id = createHash("sha256").update(gateway.provider).update(gateway.mode).update(raw).digest("hex");
  await prisma.paymentEvent.createMany({ data: { ...event, id }, skipDuplicates: true });
}

async function processEvent(db: PrismaClient, gateway: PaymentGateway, event: PaymentEvent) {
  await reconcilePayment(gateway, event.orderId, { db });
  if (event.refundId) {
    const refunds = await reconcileOrderRefunds(gateway, event.orderId, db);
    if (!refunds.some(refund => refund.reference === event.refundId && refund.status !== "PENDING")) return;
  } else if (event.kind === "PAYMENT_SUCCESS_WEBHOOK" || event.kind === "OPERATOR_RECONCILE") {
    const intent = await db.paymentIntent.findUniqueOrThrow({ where: { orderId: event.orderId } });
    if (event.kind === "OPERATOR_RECONCILE") {
      if (intent.captureId) await reconcileOrderRefunds(gateway, event.orderId, db);
    } else if (intent.captureId !== event.paymentId && !intent.reviewReason) return;
  }
  await db.paymentEvent.update({ where: { id: event.id }, data: { processedAt: new Date() } });
}

export async function reconcilePayments(gateway: PaymentGateway, warn: (message: string) => void, db = prisma, isStopping = () => false) {
  const now = new Date();
  const scope = { provider: gateway.provider, mode: gateway.mode };
  const [events, intents, refunds] = await Promise.all([
    db.paymentEvent.findMany({
      where: { intent: scope, processedAt: null, nextCheckAt: { lte: now } },
      orderBy: { nextCheckAt: "asc" }, take: batchSize,
    }),
    db.paymentIntent.findMany({
      where: { ...scope, nextCheckAt: { lte: now }, expiresAt: { gte: due(-30 * day) } },
      orderBy: { nextCheckAt: "asc" }, take: batchSize,
    }),
    db.paymentRefund.findMany({
      where: { status: { in: ["REQUESTED", "PENDING"] }, nextCheckAt: { lte: now },
        order: { paymentIntent: scope } },
      orderBy: { nextCheckAt: "asc" }, take: batchSize, select: { id: true },
    }),
  ]);

  for (const event of events) {
    if (isStopping()) return;
    try {
      const claim = await db.paymentEvent.updateMany({
        where: { id: event.id, processedAt: null, nextCheckAt: { lte: now } },
        data: { nextCheckAt: due(minute) },
      });
      if (claim.count) await processEvent(db, gateway, event);
    } catch { warn("Payment notification reconciliation deferred."); }
  }

  for (const intent of intents) {
    if (isStopping()) return;
    try {
      const delay = intent.status === "RESERVED" ? minute :
        intent.expiresAt > due(-day) ? 5 * minute : day;
      const claim = await db.paymentIntent.updateMany({
        where: { orderId: intent.orderId, nextCheckAt: { lte: now } }, data: { nextCheckAt: due(delay) },
      });
      if (!claim.count) continue;
      await reconcilePayment(gateway, intent.orderId, { db, recoverCreate: true });
      const current = await db.paymentIntent.findUniqueOrThrow({ where: { orderId: intent.orderId } });
      if (current.captureId) await reconcileOrderRefunds(gateway, intent.orderId, db);
    } catch { warn("Payment order reconciliation deferred."); }
  }


  for (const refund of refunds) {
    if (isStopping()) return;
    try {
      const claim = await db.paymentRefund.updateMany({
        where: { id: refund.id, nextCheckAt: { lte: now } }, data: { nextCheckAt: due(minute) },
      });
      if (claim.count) await reconcileRefund(gateway, refund.id, db);
    } catch { warn("Payment refund reconciliation deferred."); }
  }
}

export async function releaseExpiredReservations(db: PrismaClient, warn: (message: string) => void, isStopping = () => false) {
  const now = new Date();
  // Release expired stock even when the gateway is unavailable or work is queued.
  const expired = await db.paymentIntent.findMany({
    where: { status: "RESERVED", expiresAt: { lte: now } },
    orderBy: { expiresAt: "asc" }, select: { orderId: true }, take: batchSize,
  });
  for (const { orderId } of expired) {
    if (isStopping()) return;
    try { await expireReservation(orderId, db); }
    catch { warn("Payment reservation release deferred."); }
  }

}
