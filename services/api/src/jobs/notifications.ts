import { z } from "zod";
import { registerBodySchema } from "../auth/auth-schemas.js";
import { hashResetToken, issuePasswordReset } from "../auth/password-recovery.js";
import { env } from "../config/env.js";
import type { BackgroundJob, PrismaClient } from "../generated/prisma/client.js";
import type { EmailConfiguration } from "./email.js";
import {
  authKinds, claimJob, completeJob, decryptJob, expireJobs, failJob, orderKinds, type OrderJobKind,
} from "./outbox.js";

const resetRequest = z.object({ email: z.email() });
const resetLink = z.object({ userId: z.uuid(), recipient: z.email(), token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });

const orderSubjects: Record<OrderJobKind, string> = {
  ORDER_CONFIRMED: "Order confirmed",
  ORDER_DISPATCHED: "Order dispatched",
  ORDER_DELIVERED: "Order delivered",
  ORDER_CANCELLED: "Order cancelled",
  RETURN_APPROVED: "Return approved",
  RETURN_REJECTED: "Return declined",
  RETURN_RESOLVED: "Return inspection complete",
  PAYMENT_CONFIRMED: "Payment and order confirmed",
  RESERVATION_EXPIRED: "Payment window expired",
  LATE_PAYMENT: "Payment received after the reservation closed",
  REFUND_REQUESTED: "Refund requested",
  REFUND_PENDING: "Refund processing",
  REFUND_SUCCEEDED: "Refund confirmed",
  REFUND_REJECTED: "Refund declined",
};

async function processJob(db: PrismaClient, job: BackgroundJob, email: EmailConfiguration) {
  if (job.kind === "RESET_REQUEST" || job.kind === "REGISTER_REQUEST") {
    const input = decryptJob(job, email.key);
    const registration = job.kind === "REGISTER_REQUEST" ? registerBodySchema.parse(input) : undefined;
    const { email: recipient } = registration ?? resetRequest.parse(input);
    await db.$transaction(async tx => {
      // Complete the intake and issue the link in the same transaction. A stale lease has no authority.
      if (!(await completeJob(tx, job)).count) return;
      if (job.expiresAt <= new Date()) return;
      await issuePasswordReset(tx, recipient, job, email.key, registration);
    });
    return;
  }

  if (job.kind === "REGISTER_LINK" || job.kind === "RESET_LINK") {
    const { userId, token, recipient } = resetLink.parse(decryptJob(job, email.key));
    const eligible = await db.passwordReset.findFirst({ where: {
      userId, tokenHash: hashResetToken(token), expiresAt: { gt: new Date() },
      user: { role: "CUSTOMER", email: recipient, OR: [{ isActive: true }, { registrationPending: true }] },
    }, select: { userId: true } });
    if (eligible && job.expiresAt > new Date()) {
      const url = new URL("/reset-password", env.WEB_ORIGIN);
      url.hash = new URLSearchParams({ token }).toString();
      const subject = job.kind === "REGISTER_LINK" ? "Set up your HotLap account" : "Reset your HotLap password";
      await email.provider.send({ id: job.id, kind: job.kind, recipient, subject,
        text: `${subject} using this link within 30 minutes:\n\n${url}`, resetUrl: url.toString() });
    }
  } else if (job.orderId) {
    const order = await db.order.findUniqueOrThrow({
      where: { id: job.orderId }, select: { customerEmail: true, orderNumber: true },
    });
    const subject = orderSubjects[job.kind];
    const url = new URL(`/account/orders/${encodeURIComponent(job.orderId)}`, env.WEB_ORIGIN);
    if (job.expiresAt > new Date()) {
      await email.provider.send({ id: job.id, kind: job.kind, recipient: order.customerEmail,
        subject: `${subject} · ${order.orderNumber}`, text: `${subject} for order ${order.orderNumber}.\n\nView the latest details: ${url}` });
    }
  }
  await completeJob(db, job);
}

export async function runNotificationJobs(db: PrismaClient, email?: EmailConfiguration, isStopping = () => false) {
  await expireJobs(db);
  if (!email) return;
  const kinds = email.provider.orderEmail ? [...authKinds, ...orderKinds] : authKinds;
  for (let index = 0; index < 12 && !isStopping(); index++) {
    const job = await claimJob(db, kinds);
    if (!job) break;
    try {
      await processJob(db, job, email);
    } catch {
      const code = job.kind.endsWith("_REQUEST") ? "PROCESSING_FAILED" : "DELIVERY_FAILED";
      await failJob(db, job, code);
    }
  }
}
