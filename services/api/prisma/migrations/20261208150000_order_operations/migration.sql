BEGIN;

ALTER TYPE "OrderStatus" ADD VALUE 'PACKED' BEFORE 'SHIPPED';
CREATE TYPE "OrderSupportKind" AS ENUM ('CANCELLATION', 'RETURN');
CREATE TYPE "OrderSupportStatus" AS ENUM ('REQUESTED', 'APPROVED', 'REJECTED', 'INSPECTED', 'RESOLVED');

ALTER TABLE "orders" ADD COLUMN "packedAt" TIMESTAMP(3), ADD COLUMN "codCollectionReference" VARCHAR(120),
    ADD COLUMN "cancellationNote" VARCHAR(500);

CREATE TABLE "shipments" (
    "orderId" TEXT PRIMARY KEY REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "carrier" VARCHAR(80) NOT NULL CHECK (length(btrim("carrier")) > 0),
    "trackingReference" VARCHAR(120) NOT NULL CHECK (length(btrim("trackingReference")) > 0),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE TABLE "order_support_requests" (
    "id" TEXT PRIMARY KEY,
    "orderId" TEXT NOT NULL REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "requesterId" TEXT NOT NULL,
    "kind" "OrderSupportKind" NOT NULL,
    "status" "OrderSupportStatus" NOT NULL DEFAULT 'REQUESTED',
    "reason" VARCHAR(500) NOT NULL CHECK (length(btrim("reason")) > 0),
    "decisionNote" VARCHAR(500),
    "inspectionNote" VARCHAR(500),
    "resolutionNote" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "order_support_requests_cancellation_status" CHECK (
        "kind" = 'RETURN' OR "status" IN ('REQUESTED', 'APPROVED', 'REJECTED')
    )
);
CREATE UNIQUE INDEX "order_support_requests_orderId_kind_key" ON "order_support_requests"("orderId", "kind");
CREATE INDEX "order_support_requests_status_orderId_idx" ON "order_support_requests"("status", "orderId");

CREATE TABLE "order_return_lines" (
    "requestId" TEXT NOT NULL REFERENCES "order_support_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "orderItemId" TEXT NOT NULL REFERENCES "order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "quantity" INTEGER NOT NULL CHECK ("quantity" > 0),
    "acceptedQuantity" INTEGER,
    "restockQuantity" INTEGER,
    PRIMARY KEY ("requestId", "orderItemId"),
    CONSTRAINT "order_return_lines_inspection_quantities" CHECK (
        ("acceptedQuantity" IS NULL AND "restockQuantity" IS NULL) OR
        ("acceptedQuantity" IS NOT NULL AND "restockQuantity" IS NOT NULL AND
            0 <= "restockQuantity" AND "restockQuantity" <= "acceptedQuantity" AND "acceptedQuantity" <= "quantity")
    )
);
CREATE INDEX "order_return_lines_orderItemId_idx" ON "order_return_lines"("orderItemId");

CREATE TABLE "order_stock_restorations" (
    "orderItemId" TEXT PRIMARY KEY REFERENCES "order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "productId" TEXT NOT NULL REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "kind" "OrderSupportKind" NOT NULL,
    "quantity" INTEGER NOT NULL CHECK ("quantity" > 0),
    "previous" INTEGER NOT NULL CHECK ("previous" >= 0),
    "resulting" INTEGER NOT NULL,
    "actor" TEXT NOT NULL,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "order_stock_restorations_valid_change" CHECK ("previous"::BIGINT + "quantity" = "resulting")
);
CREATE INDEX "order_stock_restorations_productId_createdAt_idx" ON "order_stock_restorations"("productId", "createdAt");
CREATE INDEX "order_stock_restorations_correlationId_idx" ON "order_stock_restorations"("correlationId");
CREATE TRIGGER order_stock_restorations_append_only
    BEFORE UPDATE OR DELETE OR TRUNCATE ON "order_stock_restorations"
    FOR EACH STATEMENT EXECUTE FUNCTION public.reject_admin_audit_mutation();

COMMIT;
