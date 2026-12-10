import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import type { BackgroundJob, BackgroundJobKind, Prisma, PrismaClient } from "../generated/prisma/client.js";

const day = 86_400_000;
export const linkLifetimeMs = 30 * 60_000;
const maxAttempts = 6;

export type AuthJobKind = "REGISTER_REQUEST" | "RESET_REQUEST" | "REGISTER_LINK" | "RESET_LINK";
export type OrderJobKind = Exclude<BackgroundJobKind, AuthJobKind>;
export const authKinds: AuthJobKind[] = ["REGISTER_REQUEST", "RESET_REQUEST", "REGISTER_LINK", "RESET_LINK"];
export const orderKinds: OrderJobKind[] = [
  "ORDER_CONFIRMED", "ORDER_DISPATCHED", "ORDER_DELIVERED", "ORDER_CANCELLED",
  "RETURN_APPROVED", "RETURN_REJECTED", "RETURN_RESOLVED", "PAYMENT_CONFIRMED",
  "RESERVATION_EXPIRED", "LATE_PAYMENT", "REFUND_REQUESTED", "REFUND_PENDING",
  "REFUND_SUCCEEDED", "REFUND_REJECTED",
];

export function enqueueOrderEmail(tx: Prisma.TransactionClient, orderId: string, kind: OrderJobKind, subjectId = orderId) {
  return insertJob(tx, { id: randomUUID(), kind, orderId, dedupKey: `${kind}:${subjectId}`,
    expiresAt: new Date(Date.now() + 30 * day) });
}

function insertJob(tx: Prisma.TransactionClient, data: {
  id: string; kind: BackgroundJobKind; dedupKey: string; expiresAt: Date;
  orderId?: string; encryptedPayload?: string;
}) {
  return tx.$executeRaw`
    INSERT INTO background_jobs (id, kind, "dedupKey", "orderId", "encryptedPayload", "expiresAt")
    VALUES (${data.id}::uuid, ${data.kind}::"BackgroundJobKind", ${data.dedupKey},
      ${data.orderId ?? null}, ${data.encryptedPayload ?? null}, ${data.expiresAt})
    ON CONFLICT DO NOTHING
  `;
}

export function enqueueEncryptedJob(tx: Prisma.TransactionClient, key: Buffer, kind: AuthJobKind,
  dedupKey: string, payload: object, expiresAt: Date) {
  const id = randomUUID();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(`${id}:${kind}`));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  const encryptedPayload = Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64url");
  return insertJob(tx, { id, kind, dedupKey, encryptedPayload, expiresAt });
}

export function decryptJob(job: BackgroundJob, key: Buffer): unknown {
  const bytes = Buffer.from(job.encryptedPayload ?? "", "base64url");
  const cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from(`${job.id}:${job.kind}`));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString("utf8"));
}

export async function claimJob(db: PrismaClient, kinds: BackgroundJobKind[]) {
  const [job] = await db.$queryRaw<BackgroundJob[]>`
    WITH candidate AS (
      SELECT id FROM background_jobs
      WHERE kind::text = ANY(${kinds}::text[]) AND attempts < ${maxAttempts}
        AND "expiresAt" > statement_timestamp() AT TIME ZONE 'UTC'
        AND ((status = 'READY' AND "availableAt" <= statement_timestamp() AT TIME ZONE 'UTC')
          OR (status = 'RUNNING' AND "leaseUntil" <= statement_timestamp() AT TIME ZONE 'UTC'))
      ORDER BY "availableAt", "createdAt", id
      LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE background_jobs AS job
    SET status = 'RUNNING', attempts = attempts + 1, "leaseId" = ${randomUUID()}::uuid,
        "leaseUntil" = (statement_timestamp() AT TIME ZONE 'UTC') + interval '60 seconds'
    FROM candidate WHERE job.id = candidate.id RETURNING job.*
  `;
  return job;
}

export async function expireJobs(db: PrismaClient) {
  // An expired lease on the final attempt must become visible even if the worker crashed before recording failure.
  await db.$executeRaw`
    WITH stale AS (
      SELECT id, "expiresAt" <= statement_timestamp() AT TIME ZONE 'UTC' AS expired
      FROM background_jobs
      WHERE (status IN ('READY', 'FAILED') OR
            (status = 'RUNNING' AND "leaseUntil" <= statement_timestamp() AT TIME ZONE 'UTC'))
        AND ("expiresAt" <= statement_timestamp() AT TIME ZONE 'UTC' OR (status = 'RUNNING' AND attempts >= ${maxAttempts}))
      ORDER BY "expiresAt" LIMIT 100 FOR UPDATE SKIP LOCKED
    )
    UPDATE background_jobs AS job
      SET status = CASE WHEN expired THEN 'EXPIRED'::"BackgroundJobStatus" ELSE 'FAILED'::"BackgroundJobStatus" END,
      "leaseId" = NULL, "leaseUntil" = NULL,
      "encryptedPayload" = CASE WHEN expired THEN NULL ELSE "encryptedPayload" END,
      "failedAt" = statement_timestamp() AT TIME ZONE 'UTC',
      "failureCode" = CASE WHEN expired THEN 'EXPIRED' ELSE 'LEASE_EXHAUSTED' END
    FROM stale WHERE job.id = stale.id
  `;
}

export function completeJob(tx: Prisma.TransactionClient, job: BackgroundJob) {
  return tx.backgroundJob.updateMany({
    where: { id: job.id, status: "RUNNING", leaseId: job.leaseId },
    data: { status: "SUCCEEDED", encryptedPayload: null, leaseId: null, leaseUntil: null },
  });
}

export function failJob(db: PrismaClient, job: BackgroundJob, code: "DELIVERY_FAILED" | "PROCESSING_FAILED") {
  const terminal = job.attempts >= maxAttempts;
  const backoff = 5_000 * 2 ** (job.attempts - 1);
  return db.backgroundJob.updateMany({
    where: { id: job.id, status: "RUNNING", leaseId: job.leaseId },
    data: { status: terminal ? "FAILED" : "READY", leaseId: null, leaseUntil: null,
      availableAt: new Date(Date.now() + backoff), failedAt: terminal ? new Date() : null, failureCode: code },
  });
}
