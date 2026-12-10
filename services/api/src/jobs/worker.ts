import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../generated/prisma/client.js";
import { connectDatabase } from "../lib/prisma.js";
import type { PaymentGateway } from "../payments/gateway.js";
import { reconcilePayments, releaseExpiredReservations } from "../payments/reconciliation.js";
import type { EmailConfiguration } from "./email.js";
import { runNotificationJobs } from "./notifications.js";

export function pruneAuth(db: PrismaClient) {
  return db.$queryRaw<{ pruned: number }[]>`SELECT public.prune_expired_auth() AS pruned`;
}

export function startBackgroundWork(
  app: FastifyInstance, databaseUrl: string, email?: EmailConfiguration, gateway?: PaymentGateway,
) {
  const db = connectDatabase(databaseUrl);
  const timers: NodeJS.Timeout[] = [];
  const active = new Set<Promise<void>>();
  let stopping = false;
  const isStopping = () => stopping;
  const warn = (message: string) => app.log.warn(message);

  function schedule(interval: number, label: string, action: () => Promise<unknown>) {
    let current: Promise<void> | undefined;
    const tick = () => {
      if (stopping || current) return;
      const task = Promise.resolve().then(action).then(() => {}).catch(() => { warn(label); }).finally(() => {
        current = undefined;
        active.delete(task);
      });
      current = task;
      active.add(task);
    };
    const timer = setInterval(tick, interval);
    timer.unref();
    timers.push(timer);
    tick();
  }

  app.addHook("onListen", () => {
    schedule(2_000, "Notification worker deferred.", () => runNotificationJobs(db, email, isStopping));
    schedule(5_000, "Reservation expiry sweep deferred.", () => releaseExpiredReservations(db, warn, isStopping));
    if (gateway) schedule(5_000, "Payment reconciliation deferred.", () => reconcilePayments(gateway, warn, db, isStopping));
    schedule(60_000, "Authentication cleanup deferred.", () => pruneAuth(db));
  });
  app.addHook("onClose", async () => {
    stopping = true;
    for (const timer of timers) clearInterval(timer);
    await Promise.allSettled(active);
    await db.$disconnect();
  });
}
