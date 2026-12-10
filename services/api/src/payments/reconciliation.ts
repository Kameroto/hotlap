import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { PaymentEvent } from "../generated/prisma/client.js";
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

async function processEvent(gateway: PaymentGateway, event: PaymentEvent) {
  await reconcilePayment(gateway, event.orderId);
  if (event.refundId) {
    const refunds = await reconcileOrderRefunds(gateway, event.orderId);
    if (!refunds.some(refund => refund.reference === event.refundId && refund.status !== "PENDING")) return;
  } else if (event.kind === "PAYMENT_SUCCESS_WEBHOOK" || event.kind === "OPERATOR_RECONCILE") {
    const intent = await prisma.paymentIntent.findUniqueOrThrow({ where: { orderId: event.orderId } });
    if (event.kind === "OPERATOR_RECONCILE") {
      if (intent.captureId) await reconcileOrderRefunds(gateway, event.orderId);
    } else if (intent.captureId !== event.paymentId && !intent.reviewReason) return;
  }
  await prisma.paymentEvent.update({ where: { id: event.id }, data: { processedAt: new Date() } });
}

export async function reconcilePayments(gateway: PaymentGateway, warn: (message: string) => void) {
  const now = new Date();
  const scope = { provider: gateway.provider, mode: gateway.mode };
  const [events, intents, refunds] = await Promise.all([
    prisma.paymentEvent.findMany({
      where: { intent: scope, processedAt: null, nextCheckAt: { lte: now } },
      orderBy: { nextCheckAt: "asc" }, take: batchSize,
    }),
    prisma.paymentIntent.findMany({
      where: { ...scope, nextCheckAt: { lte: now }, expiresAt: { gte: due(-30 * day) } },
      orderBy: { nextCheckAt: "asc" }, take: batchSize,
    }),
    prisma.paymentRefund.findMany({
      where: { status: { in: ["REQUESTED", "PENDING"] }, nextCheckAt: { lte: now },
        order: { paymentIntent: scope } },
      orderBy: { nextCheckAt: "asc" }, take: batchSize,
    }),
  ]);

  for (const event of events) {
    try {
      const claim = await prisma.paymentEvent.updateMany({
        where: { id: event.id, processedAt: null, nextCheckAt: { lte: now } },
        data: { nextCheckAt: due(minute) },
      });
      if (claim.count) await processEvent(gateway, event);
    } catch { warn("Payment notification reconciliation deferred."); }
  }

  for (const intent of intents) {
    try {
      const delay = intent.status === "RESERVED" ? minute :
        intent.expiresAt > due(-day) ? 5 * minute : day;
      const claim = await prisma.paymentIntent.updateMany({
        where: { orderId: intent.orderId, nextCheckAt: { lte: now } }, data: { nextCheckAt: due(delay) },
      });
      if (!claim.count) continue;
      await reconcilePayment(gateway, intent.orderId);
      const current = await prisma.paymentIntent.findUniqueOrThrow({ where: { orderId: intent.orderId } });
      if (current.captureId) await reconcileOrderRefunds(gateway, intent.orderId);
    } catch { warn("Payment order reconciliation deferred."); }
  }

  // Release expired stock even when the gateway is unavailable or work is queued.
  const expired = await prisma.paymentIntent.findMany({
    where: { status: "RESERVED", expiresAt: { lte: now } },
    orderBy: { expiresAt: "asc" }, select: { orderId: true }, take: batchSize,
  });
  for (const { orderId } of expired) {
    try { await expireReservation(orderId); }
    catch { warn("Payment reservation release deferred."); }
  }

  for (const refund of refunds) {
    try {
      const claim = await prisma.paymentRefund.updateMany({
        where: { id: refund.id, nextCheckAt: { lte: now } }, data: { nextCheckAt: due(minute) },
      });
      if (claim.count) await reconcileRefund(gateway, refund.id);
    } catch { warn("Payment refund reconciliation deferred."); }
  }
}

export function startPaymentReconciliation(app: FastifyInstance, gateway: PaymentGateway) {
  let timer: NodeJS.Timeout;
  let active: Promise<void> | undefined;
  app.addHook("onListen", () => {
    const tick = () => {
      if (active) return;
      active = reconcilePayments(gateway, message => app.log.warn(message))
        .catch(() => app.log.error("Payment reconciliation could not run."))
        .finally(() => { active = undefined; });
    };
    timer = setInterval(tick, 5_000);
    timer.unref();
    tick();
  });
  app.addHook("onClose", async () => {
    clearInterval(timer);
    await active;
  });
}
