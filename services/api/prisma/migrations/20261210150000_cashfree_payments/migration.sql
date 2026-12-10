BEGIN;

-- CreateEnum
CREATE TYPE "PaymentIntentStatus" AS ENUM ('RESERVED', 'EXPIRED', 'CAPTURED', 'LATE_CAPTURE');

-- CreateEnum
CREATE TYPE "PaymentRefundStatus" AS ENUM ('REQUESTED', 'PENDING', 'SUCCEEDED', 'REJECTED');

-- AlterEnum
ALTER TYPE "PaymentMethod" ADD VALUE 'ONLINE';

-- CreateTable
CREATE TABLE "payment_intents" (
    "orderId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "createKey" UUID NOT NULL,
    "providerOrderId" TEXT,
    "amountMinor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'INR',
    "status" "PaymentIntentStatus" NOT NULL DEFAULT 'RESERVED',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "captureId" TEXT,
    "reviewReason" TEXT,
    "nextCheckAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_intents_pkey" PRIMARY KEY ("orderId")
);

-- CreateTable
CREATE TABLE "payment_attempts" (
    "provider" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "amountMinor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "captured" BOOLEAN NOT NULL,
    "completedAt" TIMESTAMP(3),
    "observedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_attempts_pkey" PRIMARY KEY ("provider","mode","paymentId","status")
);

-- CreateTable
CREATE TABLE "payment_events" (
    "id" CHAR(64) NOT NULL,
    "orderId" TEXT NOT NULL,
    "paymentId" TEXT,
    "refundId" TEXT,
    "kind" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "nextCheckAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),

    CONSTRAINT "payment_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_refunds" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "requestKey" UUID NOT NULL,
    "method" TEXT NOT NULL,
    "amountMinor" BIGINT NOT NULL,
    "status" "PaymentRefundStatus" NOT NULL DEFAULT 'REQUESTED',
    "providerRefundId" TEXT,
    "externalRef" TEXT,
    "reason" VARCHAR(250) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "nextCheckAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_refunds_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payment_intents_createKey_key" ON "payment_intents"("createKey");

-- CreateIndex
CREATE INDEX "payment_intents_provider_mode_nextCheckAt_idx" ON "payment_intents"("provider", "mode", "nextCheckAt");

-- CreateIndex
CREATE INDEX "payment_intents_status_expiresAt_idx" ON "payment_intents"("status", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "payment_intents_provider_mode_providerOrderId_key" ON "payment_intents"("provider", "mode", "providerOrderId");

-- CreateIndex
CREATE INDEX "payment_attempts_orderId_idx" ON "payment_attempts"("orderId");

-- CreateIndex
CREATE INDEX "payment_events_processedAt_nextCheckAt_idx" ON "payment_events"("processedAt", "nextCheckAt");

-- CreateIndex
CREATE INDEX "payment_refunds_status_nextCheckAt_idx" ON "payment_refunds"("status", "nextCheckAt");

-- CreateIndex
CREATE UNIQUE INDEX "payment_refunds_orderId_requestKey_key" ON "payment_refunds"("orderId", "requestKey");

-- CreateIndex
CREATE UNIQUE INDEX "payment_refunds_orderId_externalRef_key" ON "payment_refunds"("orderId", "externalRef");

-- AddForeignKey
ALTER TABLE "payment_intents" ADD CONSTRAINT "payment_intents_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_attempts" ADD CONSTRAINT "payment_attempts_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "payment_intents"("orderId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_events" ADD CONSTRAINT "payment_events_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "payment_intents"("orderId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "payment_intents" ADD CONSTRAINT "payment_intent_amount"
    CHECK ("amountMinor" BETWEEN 100 AND 999999999999 AND currency = 'INR'),
    ADD CONSTRAINT "payment_intent_capture"
    CHECK ((status IN ('CAPTURED', 'LATE_CAPTURE')) = ("captureId" IS NOT NULL));
ALTER TABLE "payment_attempts" ADD CONSTRAINT "payment_attempt_amount" CHECK ("amountMinor" >= 0);
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refund_amount"
    CHECK ("amountMinor" BETWEEN 1 AND 999999999999),
    ADD CONSTRAINT "payment_refund_method"
    CHECK ((method = 'COD' AND "externalRef" IS NOT NULL AND status = 'SUCCEEDED' AND "providerRefundId" IS NULL)
        OR (method = 'GATEWAY' AND "externalRef" IS NULL));

CREATE UNIQUE INDEX "payment_refunds_orderId_providerRefundId_key"
    ON "payment_refunds"("orderId", "providerRefundId");

COMMIT;
