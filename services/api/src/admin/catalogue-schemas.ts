import { z } from "zod";

const slug = z.string().trim().max(120).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const maxStock = 2_147_483_647;
const quantity = z.number().int().min(0).max(maxStock);
const money = z.string().trim().regex(/^\d{1,10}(?:\.\d{1,2})?$/);
const booleanText = z.enum(["true", "false"]).transform(value => value === "true");
const status = z.enum(["DRAFT", "ACTIVE", "ARCHIVED"]);
export const revision = z.iso.datetime().transform(value => new Date(value));
const uuid = z.uuid();
const images = z.array(z.strictObject({
  url: z.string().trim().max(260).regex(/^\/(?:products|images)\/(?:[a-z0-9][a-z0-9_-]*\/)*[a-z0-9][a-z0-9_.-]*\.(?:avif|jpe?g|png|webp)$/i,
    "Use a local image under /products/ or /images/."),
  alt: z.string().trim().min(1).max(160),
})).max(12).refine(items => new Set(items.map(item => item.url)).size === items.length, "Image paths must be unique.");

const productFields = z.strictObject({
  name: z.string().trim().min(1).max(140), slug, categoryId: uuid,
  sku: z.string().trim().min(1).max(64).regex(/^[a-z0-9][a-z0-9_.-]*$/i),
  brand: z.string().trim().min(1).max(80),
  shortDescription: z.string().trim().min(1).max(320),
  description: z.string().trim().min(1).max(8000),
  price: money, compareAtPrice: money.nullable(),
  lowStockThreshold: quantity, isFeatured: z.boolean(),
  specifications: z.record(z.string().min(1).max(80), z.string().trim().min(1).max(320))
    .refine(value => Object.keys(value).length <= 32, "Use at most 32 specifications."),
  images,
});

function validPrice(product: { price: string; compareAtPrice: string | null }, context: z.RefinementCtx) {
  if (Number(product.price) <= 0) context.addIssue({ code: "custom", path: ["price"], message: "Enter a positive price." });
  if (product.compareAtPrice !== null && Number(product.compareAtPrice) <= Number(product.price)) {
    context.addIssue({ code: "custom", path: ["compareAtPrice"], message: "Compare-at price must exceed the selling price." });
  }
}

export const createProduct = productFields.superRefine(validPrice);
export const editProduct = productFields.extend({ updatedAt: revision }).superRefine(validPrice);
export const changeStatus = z.strictObject({ active: z.boolean(), updatedAt: revision });
export const resourceId = z.strictObject({ id: uuid });

export const productQuery = z.strictObject({
  search: z.string().trim().max(120).optional(),
  categoryId: uuid.optional(), status: status.optional(),
  stock: z.enum(["available", "low", "out"]).optional(),
  featured: booleanText.optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(40).default(20),
});

export const createCategory = z.strictObject({
  name: z.string().trim().min(1).max(100), slug,
  description: z.string().trim().max(800).nullable(),
  isActive: z.boolean(), sortOrder: z.number().int().min(0).max(100_000),
});
export const editCategory = createCategory.extend({ updatedAt: revision });

export const adjustStock = z.strictObject({
  delta: z.number().int().min(-maxStock).max(maxStock).refine(value => value !== 0, "Enter a nonzero adjustment."),
  expectedQuantity: quantity, updatedAt: revision,
  reason: z.string().trim().min(1).max(240).regex(/^[^\p{Cc}]+$/u, "Use a single-line reason."),
});

export const variantResourceId = resourceId.extend({ variantId: uuid });
const variantFields = z.strictObject({
  sku: productFields.shape.sku,
  colourName: z.string().trim().min(1).max(64),
  colourHex: z.string().regex(/^#[a-f0-9]{6}$/i).transform(value => value.toUpperCase()),
  priceOverride: money.refine(value => Number(value) > 0, "Enter a positive price.").nullable(),
  images,
});
export const writeVariant = variantFields.extend({ updatedAt: revision });
