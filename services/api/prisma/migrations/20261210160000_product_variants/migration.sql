BEGIN;

ALTER TABLE products ADD COLUMN "hasVariants" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE product_variants (
    id TEXT PRIMARY KEY,
    "productId" TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    sku TEXT NOT NULL UNIQUE,
    "colourName" TEXT NOT NULL CHECK (length(btrim("colourName")) > 0),
    "colourHex" VARCHAR(7) NOT NULL CHECK ("colourHex" ~ '^#[0-9A-Fa-f]{6}$'),
    "stockQuantity" INTEGER NOT NULL DEFAULT 0 CHECK ("stockQuantity" >= 0),
    "priceOverride" DECIMAL(12,2) CHECK ("priceOverride" > 0),
    images JSONB NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(images) = 'array'),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    UNIQUE (id, "productId")
);
CREATE INDEX "product_variants_productId_isActive_idx" ON product_variants ("productId", "isActive");

ALTER TABLE cart_items ADD COLUMN "variantId" TEXT,
    ADD CONSTRAINT "cart_items_variantId_productId_fkey" FOREIGN KEY ("variantId", "productId")
    REFERENCES product_variants(id, "productId") ON DELETE RESTRICT ON UPDATE CASCADE;
-- Install both identity constraints before retiring the legacy index.
CREATE UNIQUE INDEX cart_items_base_identity ON cart_items ("cartId", "productId") WHERE "variantId" IS NULL;
CREATE UNIQUE INDEX cart_items_variant_identity ON cart_items ("cartId", "variantId") WHERE "variantId" IS NOT NULL;
DROP INDEX "cart_items_cartId_productId_key";
CREATE INDEX "cart_items_variantId_productId_idx" ON cart_items ("variantId", "productId");

ALTER TABLE order_items ADD COLUMN "variantId" TEXT,
    ADD COLUMN "variantColour" TEXT,
    ADD COLUMN "variantImageUrl" TEXT,
    ADD COLUMN "variantImageAlt" TEXT,
    ADD CONSTRAINT order_items_variant_product_present CHECK ("variantId" IS NULL OR "productId" IS NOT NULL),
    ADD CONSTRAINT "order_items_variantId_productId_fkey" FOREIGN KEY ("variantId", "productId")
    REFERENCES product_variants(id, "productId") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "order_items_variantId_productId_idx" ON order_items ("variantId", "productId");

ALTER TABLE inventory_adjustments ADD COLUMN "variantId" TEXT,
    ADD CONSTRAINT "inventory_adjustments_variantId_productId_fkey" FOREIGN KEY ("variantId", "productId")
    REFERENCES product_variants(id, "productId") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "inventory_adjustments_variantId_productId_idx" ON inventory_adjustments ("variantId", "productId");

ALTER TABLE order_stock_restorations ADD COLUMN "variantId" TEXT,
    ADD CONSTRAINT "order_stock_restorations_variantId_productId_fkey" FOREIGN KEY ("variantId", "productId")
    REFERENCES product_variants(id, "productId") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "order_stock_restorations_variantId_productId_idx" ON order_stock_restorations ("variantId", "productId");

-- Both types of catalogue item share the same SKU namespace.
CREATE TABLE catalogue_skus (sku TEXT PRIMARY KEY);
LOCK TABLE products IN SHARE ROW EXCLUSIVE MODE;
INSERT INTO catalogue_skus SELECT sku FROM products;

CREATE FUNCTION public.sync_catalogue_sku() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND NEW.sku IS NOT DISTINCT FROM OLD.sku THEN
        RETURN NEW;
    END IF;
    IF TG_OP <> 'DELETE' THEN
        INSERT INTO public.catalogue_skus (sku) VALUES (NEW.sku);
    END IF;
    IF TG_OP <> 'INSERT' THEN
        DELETE FROM public.catalogue_skus WHERE sku = OLD.sku;
    END IF;
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.sync_catalogue_sku() FROM PUBLIC;
CREATE TRIGGER products_catalogue_sku AFTER INSERT OR UPDATE OF sku OR DELETE ON products
    FOR EACH ROW EXECUTE FUNCTION public.sync_catalogue_sku();
CREATE TRIGGER variants_catalogue_sku AFTER INSERT OR UPDATE OF sku OR DELETE ON product_variants
    FOR EACH ROW EXECUTE FUNCTION public.sync_catalogue_sku();

COMMIT;
