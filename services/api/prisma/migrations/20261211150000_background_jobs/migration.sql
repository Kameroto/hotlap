BEGIN;
SET LOCAL TIME ZONE 'UTC';

-- CreateEnum
CREATE TYPE "BackgroundJobKind" AS ENUM ('REGISTER_REQUEST', 'RESET_REQUEST', 'REGISTER_LINK', 'RESET_LINK', 'ORDER_CONFIRMED', 'ORDER_DISPATCHED', 'ORDER_DELIVERED', 'ORDER_CANCELLED', 'RETURN_APPROVED', 'RETURN_REJECTED', 'RETURN_RESOLVED', 'PAYMENT_CONFIRMED', 'RESERVATION_EXPIRED', 'LATE_PAYMENT', 'REFUND_REQUESTED', 'REFUND_PENDING', 'REFUND_SUCCEEDED', 'REFUND_REJECTED');

-- CreateEnum
CREATE TYPE "BackgroundJobStatus" AS ENUM ('READY', 'RUNNING', 'SUCCEEDED', 'FAILED', 'EXPIRED');

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "recoveryWatermark" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "payment_intents" ADD COLUMN     "checkoutRequestedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "background_jobs" (
    "id" UUID NOT NULL,
    "kind" "BackgroundJobKind" NOT NULL,
    "dedupKey" TEXT NOT NULL,
    "orderId" TEXT,
    "encryptedPayload" TEXT,
    "status" "BackgroundJobStatus" NOT NULL DEFAULT 'READY',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC'),
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC'),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "leaseId" UUID,
    "leaseUntil" TIMESTAMP(3),
    "failedAt" TIMESTAMP(3),
    "failureCode" TEXT,
    "manualRetries" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "background_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "background_jobs_dedupKey_key" ON "background_jobs"("dedupKey");

-- CreateIndex
CREATE INDEX "background_jobs_status_availableAt_createdAt_idx" ON "background_jobs"("status", "availableAt", "createdAt");

-- CreateIndex
CREATE INDEX "background_jobs_status_leaseUntil_idx" ON "background_jobs"("status", "leaseUntil");

-- CreateIndex
CREATE INDEX "background_jobs_expiresAt_idx" ON "background_jobs"("expiresAt");

-- CreateIndex
CREATE INDEX "background_jobs_status_failedAt_idx" ON "background_jobs"("status", "failedAt");

-- CreateIndex
CREATE INDEX "operator_challenges_expiresAt_idx" ON "operator_challenges"("expiresAt");

-- CreateIndex
CREATE INDEX "operator_mfa_grants_expiresAt_idx" ON "operator_mfa_grants"("expiresAt");


ALTER TABLE public.background_jobs ADD CONSTRAINT background_job_leases
    CHECK ((status = 'RUNNING' AND "leaseId" IS NOT NULL AND "leaseUntil" IS NOT NULL)
        OR (status <> 'RUNNING' AND "leaseId" IS NULL AND "leaseUntil" IS NULL)),
    ADD CONSTRAINT background_job_attempts CHECK (attempts BETWEEN 0 AND 6 AND "manualRetries" BETWEEN 0 AND 3),
    ADD CONSTRAINT background_job_failure_code CHECK ("failureCode" IS NULL OR "failureCode" IN
      ('DELIVERY_FAILED', 'PROCESSING_FAILED', 'LEASE_EXHAUSTED', 'EXPIRED')),
    ADD CONSTRAINT background_job_data CHECK (
      (kind IN ('REGISTER_REQUEST', 'RESET_REQUEST', 'REGISTER_LINK', 'RESET_LINK') AND "orderId" IS NULL AND
        ((status IN ('SUCCEEDED', 'EXPIRED') AND "encryptedPayload" IS NULL) OR
         (status NOT IN ('SUCCEEDED', 'EXPIRED') AND "encryptedPayload" IS NOT NULL)))
      OR (kind NOT IN ('REGISTER_REQUEST', 'RESET_REQUEST', 'REGISTER_LINK', 'RESET_LINK') AND
        "orderId" IS NOT NULL AND "encryptedPayload" IS NULL)
    );

CREATE VIEW public.failed_background_jobs AS
    SELECT id, kind, "orderId", attempts, "failedAt", "failureCode",
      "expiresAt" > (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') AND "manualRetries" < 3 AS "canRetry"
    FROM public.background_jobs WHERE status = 'FAILED';

CREATE FUNCTION public.retry_background_job(job_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    UPDATE public.background_jobs
       SET status = 'READY', attempts = 0, "manualRetries" = "manualRetries" + 1,
           "availableAt" = clock_timestamp() AT TIME ZONE 'UTC', "failedAt" = NULL, "failureCode" = NULL
     WHERE id = job_id AND status = 'FAILED' AND "expiresAt" > (clock_timestamp() AT TIME ZONE 'UTC') AND "manualRetries" < 3;
    RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.retry_background_job(uuid) FROM PUBLIC;

CREATE INDEX users_pending_registration_cleanup_idx ON public.users ("updatedAt")
    WHERE "registrationPending" AND NOT "isActive";

CREATE FUNCTION public.prune_expired_auth() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    pruned integer := 0;
    affected integer;
    cutoff timestamp := statement_timestamp() AT TIME ZONE 'UTC';
BEGIN
    DELETE FROM public.password_resets WHERE "userId" IN (
        SELECT "userId" FROM public.password_resets WHERE "expiresAt" <= cutoff
        ORDER BY "expiresAt" LIMIT 250 FOR UPDATE SKIP LOCKED);
    GET DIAGNOSTICS affected = ROW_COUNT; pruned := pruned + affected;

    DELETE FROM public.auth_rate_limits WHERE key IN (
        SELECT key FROM public.auth_rate_limits WHERE "expiresAt" <= cutoff
        ORDER BY "expiresAt" LIMIT 250 FOR UPDATE SKIP LOCKED);
    GET DIAGNOSTICS affected = ROW_COUNT; pruned := pruned + affected;

    DELETE FROM public.operator_challenges WHERE "sessionId" IN (
        SELECT "sessionId" FROM public.operator_challenges WHERE "expiresAt" <= cutoff
        ORDER BY "expiresAt" LIMIT 250 FOR UPDATE SKIP LOCKED);
    GET DIAGNOSTICS affected = ROW_COUNT; pruned := pruned + affected;

    DELETE FROM public.operator_mfa_grants WHERE "userId" IN (
        SELECT "userId" FROM public.operator_mfa_grants WHERE "expiresAt" <= cutoff
        ORDER BY "expiresAt" LIMIT 250 FOR UPDATE SKIP LOCKED);
    GET DIAGNOSTICS affected = ROW_COUNT; pruned := pruned + affected;

    DELETE FROM public.sessions WHERE id IN (
        SELECT id FROM public.sessions WHERE
          "expiresAt" <= cutoff - interval '7 days' OR "revokedAt" <= cutoff - interval '7 days'
        ORDER BY LEAST("expiresAt", "revokedAt") LIMIT 250 FOR UPDATE SKIP LOCKED);
    GET DIAGNOSTICS affected = ROW_COUNT; pruned := pruned + affected;
    DELETE FROM public.users WHERE id IN (
        SELECT u.id FROM public.users AS u
        WHERE u."registrationPending" AND NOT u."isActive" AND u.role = 'CUSTOMER'
          AND u."emailVerifiedAt" IS NULL AND u."updatedAt" <= cutoff - interval '14 days'
          AND u."passwordHash" = 'pending-email-verification'
          AND NOT EXISTS (SELECT 1 FROM public.password_resets r WHERE r."userId" = u.id)
          AND NOT EXISTS (SELECT 1 FROM public.sessions s WHERE s."userId" = u.id)
          AND NOT EXISTS (SELECT 1 FROM public.orders o WHERE o."userId" = u.id)
          AND NOT EXISTS (SELECT 1 FROM public.admin_audit a WHERE a.actor = u.id)
        ORDER BY u."updatedAt" LIMIT 250 FOR UPDATE OF u SKIP LOCKED);
    GET DIAGNOSTICS affected = ROW_COUNT; pruned := pruned + affected;
    RETURN pruned;
END;
$$;
REVOKE ALL ON FUNCTION public.prune_expired_auth() FROM PUBLIC;

COMMIT;
