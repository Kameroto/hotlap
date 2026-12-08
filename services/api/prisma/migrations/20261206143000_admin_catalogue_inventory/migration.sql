BEGIN;

ALTER TABLE "products" ADD CONSTRAINT "products_nonnegative_stock" CHECK ("stockQuantity" >= 0);

CREATE TABLE "inventory_adjustments" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "delta" INTEGER NOT NULL,
    "previous" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "reason" VARCHAR(240) NOT NULL,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "inventory_adjustments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "inventory_adjustments_productId_fkey" FOREIGN KEY ("productId")
        REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "inventory_adjustments_valid_change" CHECK (
        "previous" >= 0 AND "quantity" >= 0 AND "delta" <> 0
        AND "previous"::BIGINT + "delta" = "quantity" AND length(btrim("reason")) > 0
    )
);

CREATE UNIQUE INDEX "inventory_adjustments_correlationId_key" ON "inventory_adjustments"("correlationId");
CREATE INDEX "inventory_adjustments_productId_createdAt_idx" ON "inventory_adjustments"("productId", "createdAt");

CREATE TRIGGER inventory_adjustments_append_only
    BEFORE UPDATE OR DELETE OR TRUNCATE ON "inventory_adjustments"
    FOR EACH STATEMENT EXECUTE FUNCTION public.reject_admin_audit_mutation();

COMMIT;
