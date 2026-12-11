import { Prisma, type Product, type ProductVariant } from "../generated/prisma/client.js";
import { ApiError } from "../utils/api-error.js";

export const purchaseRelations = {
  variants: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
} as const satisfies Prisma.ProductInclude;

export function variantImages(variant: Pick<ProductVariant, "id" | "images">) {
  if (!Array.isArray(variant.images)) return [];
  return variant.images.flatMap((image, sortOrder) => {
    if (!image || typeof image !== "object" || Array.isArray(image) ||
        typeof image.url !== "string" || typeof image.alt !== "string") return [];
    return [{ id: `${variant.id}-${sortOrder}`, url: image.url, alt: image.alt, sortOrder, isPrimary: sortOrder === 0 }];
  });
}

export function resolveOffer(product: Product, variant: ProductVariant | null) {
  const matching = variant?.productId === product.id ? variant : null;
  return {
    variant: matching,
    price: matching?.priceOverride ?? product.price,
    stockQuantity: matching?.stockQuantity ?? (product.hasVariants ? 0 : product.stockQuantity),
    available: product.status === "ACTIVE" &&
      (product.hasVariants ? matching?.isActive === true : variant === null),
    images: matching ? variantImages(matching) : [],
  };
}

export async function getPurchaseProduct(
  db: Pick<Prisma.TransactionClient, "product">, productId: string, variantId?: string,
) {
  const product = await db.product.findUnique({
    where: { id: productId },
    include: { variants: { where: { id: variantId ?? "", isActive: true } } },
  });
  const offer = product && resolveOffer(product, product.variants[0] ?? null);
  if (!product || !offer?.available || (variantId && !offer.variant)) {
    throw new ApiError({ statusCode: 409, code: "PRODUCT_UNAVAILABLE",
      message: "The selected product or colour is no longer available." });
  }
  return { ...product, ...offer, sku: offer.variant?.sku ?? product.sku };
}

type StockIdentity = { productId: string; variantId: string | null };

export function compareStockIdentity(a: StockIdentity, b: StockIdentity) {
  return a.productId.localeCompare(b.productId) || (a.variantId ?? "").localeCompare(b.variantId ?? "");
}

const maxStock = 2_147_483_647;

export async function changeStock(
  tx: Prisma.TransactionClient, line: StockIdentity, delta: number,
): Promise<number | undefined> {
  const variant = line.variantId !== null;
  const table = variant ? Prisma.sql`product_variants` : Prisma.sql`products`;
  const identity = variant
    ? Prisma.sql`id = ${line.variantId} AND "productId" = ${line.productId}`
    : Prisma.sql`id = ${line.productId}`;
  const condition = delta < 0
    ? Prisma.sql`AND "stockQuantity" >= ${-delta} AND ${variant ? Prisma.sql`"isActive"` : Prisma.sql`status = 'ACTIVE' AND NOT "hasVariants"`}`
    : Prisma.sql`AND "stockQuantity" <= ${maxStock - delta}`;
  const [row] = await tx.$queryRaw<{ stockQuantity: number }[]>`
    UPDATE ${table} SET "stockQuantity" = "stockQuantity" + ${delta}::integer,
      "updatedAt" = GREATEST(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', "updatedAt" + interval '1 millisecond')
    WHERE ${identity} ${condition}
    RETURNING "stockQuantity"
  `;
  return row?.stockQuantity;
}

export async function deductStock(tx: Prisma.TransactionClient, line: StockIdentity, quantity: number, name: string) {
  if (await changeStock(tx, line, -quantity) === undefined) {
    throw new ApiError({ statusCode: 409, code: "INSUFFICIENT_STOCK",
      message: `${name} is no longer available in the requested quantity.` });
  }
}

export function snapshotVariant(variant: ProductVariant | null) {
  const image = variant && variantImages(variant)[0];
  return {
    variantId: variant?.id ?? null, variantColour: variant?.colourName ?? null,
    variantImageUrl: image?.url ?? null, variantImageAlt: image?.alt ?? null,
  };
}
