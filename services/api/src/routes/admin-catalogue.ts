import { randomUUID } from "node:crypto";
import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import type { z } from "zod";
import * as schemas from "../admin/catalogue-schemas.js";
import { audit, authorizeAdmin, may, verifyMutationAuthority, type Permission } from "../admin/security.js";
import { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import { toProductResponse } from "../products/product-response.js";
import { isDatabaseConflict, rawSqlState } from "../utils/database-error.js";
import { ApiError } from "../utils/api-error.js";

const relations = { category: true, images: { orderBy: { sortOrder: "asc" } } } as const;
const conflict = (message: string) => new ApiError({ statusCode: 409, code: "CATALOGUE_CONFLICT", message });
const missing = () => new ApiError({ statusCode: 404, code: "CATALOGUE_NOT_FOUND", message: "Catalogue record not found." });
const stale = () => conflict("This record changed. Reload it before trying again.");

type MutationAction = Exclude<Permission, "catalogue.read" | "database.read" | "operator.change">;
type ProductInput = z.output<typeof schemas.createProduct>;

function validate<Schema extends z.ZodType>(schema: Schema, input: unknown): z.output<Schema> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  throw new ApiError({ statusCode: 400, code: "VALIDATION_ERROR", message: "Check the highlighted form values.",
    details: result.error.issues.map(({ path, message }) => ({ field: path.join("."), message })) });
}

async function mutation<Result>(request: FastifyRequest, action: MutationAction, kind: "product" | "category" | "variant",
  work: (tx: Prisma.TransactionClient) => Promise<{ id: string; result: Result }>) {
  const params = schemas.resourceId.safeParse(request.params);
  const variantParams = schemas.variantResourceId.safeParse(request.params);
  const resource = variantParams.success ? `variant:${variantParams.data.variantId}`
    : params.success ? `${kind}:${params.data.id}` : kind;
  await authorizeAdmin(request, action, resource);
  try {
    const { result } = await prisma.$transaction(async tx => {
      await verifyMutationAuthority(tx, request, action);
      const done = await work(tx);
      await audit(request, action, `${kind}:${done.id}`, "SUCCEEDED", tx);
      return done;
    });
    return result;
  } catch (error) {
    let failure = error;
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if ((error.code === "P2002" || rawSqlState(error) === "23505") && action !== "inventory.adjust") {
        failure = conflict(kind === "category" ? "The category slug is already in use." : "The slug or SKU is already in use.");
      }
      if (isDatabaseConflict(error)) failure = stale();
    }
    await audit(request, action, resource, failure instanceof ApiError ? "DENIED" : "FAILED");
    throw failure;
  }
}

async function lockCategory(tx: Prisma.TransactionClient, id: string, mustBeActive = false) {
  const [category] = await tx.$queryRaw<{ isActive: boolean }[]>`
    SELECT "isActive" FROM categories WHERE id = ${id} FOR UPDATE
  `;
  if (!category || (mustBeActive && !category.isActive)) {
    throw new ApiError({ statusCode: 400, code: "INVALID_CATEGORY",
      message: mustBeActive ? "Choose an active category before publishing a product." : "Choose an existing category." });
  }
}

function nextRevision(current: Date) {
  return new Date(Math.max(Date.now(), current.getTime() + 1));
}

function imageRows(images: ProductInput["images"]) {
  return images.map((image, sortOrder) => ({ ...image, sortOrder, isPrimary: sortOrder === 0 }));
}

export const adminCatalogueRoutes: FastifyPluginAsync = async app => {
  app.get("/products", async request => {
    await authorizeAdmin(request, "catalogue.read", "products");
    const query = validate(schemas.productQuery, request.query);
    const where: Prisma.ProductWhereInput = {};
    if (query.search) {
      const contains = { contains: query.search.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" } as const;
      where.OR = [{ name: contains }, { sku: contains }, { brand: contains }, { slug: contains },
        { variants: { some: { sku: contains } } }];
    }
    if (query.status) where.status = query.status;
    if (query.categoryId) where.categoryId = query.categoryId;
    if (query.featured !== undefined) where.isFeatured = query.featured;
    if (query.stock) {
      const low = query.stock === "low";
      const positive = { isActive: true, stockQuantity: { gt: 0 } };
      const baseStock = query.stock === "out" ? { equals: 0 }
        : low ? { gt: 0, lte: prisma.product.fields.lowStockThreshold } : { gt: 0 };
      // Comparing a variant column with its parent's threshold requires a cross-table predicate.
      const lowVariantIds = low ? await prisma.$queryRaw<{ productId: string }[]>`
        SELECT DISTINCT v."productId" FROM product_variants v JOIN products p ON p.id = v."productId"
        WHERE v."isActive" AND v."stockQuantity" BETWEEN 1 AND p."lowStockThreshold"
      ` : [];
      where.AND = [{ OR: [
        { hasVariants: false, stockQuantity: baseStock },
        { hasVariants: true, ...(low ? { id: { in: lowVariantIds.map(row => row.productId) } }
          : { variants: query.stock === "out" ? { none: positive } : { some: positive } }) },
      ] }];
    }

    const [products, totalItems, categories] = await prisma.$transaction([
      prisma.product.findMany({
        where, orderBy: [{ name: "asc" }, { id: "asc" }], skip: (query.page - 1) * query.pageSize, take: query.pageSize,
        select: { id: true, name: true, sku: true, status: true, brand: true, price: true, currency: true,
          stockQuantity: true, hasVariants: true, lowStockThreshold: true, updatedAt: true,
          variants: { where: { isActive: true }, select: { stockQuantity: true } },
          category: { select: { id: true, name: true } } },
      }),
      prisma.product.count({ where }),
      prisma.category.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }, { id: "asc" }] }),
    ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    return { products: products.map(({ variants, ...product }) => ({
      ...product,
      stockQuantity: product.hasVariants ? variants.reduce((sum, variant) => sum + variant.stockQuantity, 0) : product.stockQuantity,
      isLowStock: product.hasVariants ? variants.some(variant => variant.stockQuantity > 0 && variant.stockQuantity <= product.lowStockThreshold)
        : product.stockQuantity > 0 && product.stockQuantity <= product.lowStockThreshold,
    })), categories, canManageCatalogue: may(request.user.role, "catalogue.product.create"),
      pagination: { page: query.page, pageSize: query.pageSize, totalItems, totalPages: Math.ceil(totalItems / query.pageSize) } };
  });

  app.get("/products/:id", async request => {
    await authorizeAdmin(request, "catalogue.read", "product");
    const { id } = validate(schemas.resourceId, request.params);
    const product = await prisma.product.findUnique({ where: { id }, include: {
      ...relations, variants: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] }, inventoryAdjustments: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 20 },
    } });
    if (!product) throw missing();
    return {
      product: { ...toProductResponse(product, { variantId: null }), status: product.status, sku: product.sku,
        price: product.price.toNumber(), stockQuantity: product.stockQuantity, images: product.images,
        compareAtPrice: product.compareAtPrice?.toNumber() ?? null },
      variants: product.variants, adjustments: product.inventoryAdjustments,
    };
  });

  app.post("/products", async (request, reply) => {
    const product = await mutation(request, "catalogue.product.create", "product", async tx => {
      const input = validate(schemas.createProduct, request.body);
      await lockCategory(tx, input.categoryId);
      const id = randomUUID();
      // Leave publication, stock, currency and review values to database defaults.
      const inserted = await tx.$executeRaw`
        INSERT INTO products (id, "categoryId", name, slug, sku, brand, "shortDescription", description,
          price, "compareAtPrice", "lowStockThreshold", "isFeatured", specifications, "updatedAt")
        VALUES (${id}, ${input.categoryId}, ${input.name}, ${input.slug}, ${input.sku}, ${input.brand},
          ${input.shortDescription}, ${input.description}, ${input.price}::numeric, ${input.compareAtPrice}::numeric,
          ${input.lowStockThreshold}, ${input.isFeatured}, ${JSON.stringify(input.specifications)}::jsonb, CURRENT_TIMESTAMP)
        ON CONFLICT DO NOTHING
      `;
      if (inserted !== 1) throw conflict("The slug or SKU is already in use.");
      if (input.images.length) {
        await tx.productImage.createMany({ data: imageRows(input.images).map(row => ({ ...row, productId: id })) });
      }
      return { id, result: { id } };
    });
    return reply.code(201).send(product);
  });

  app.put("/products/:id", request => mutation(request, "catalogue.product.update", "product", async tx => {
    const { id } = validate(schemas.resourceId, request.params);
    const { images, updatedAt, ...details } = validate(schemas.editProduct, request.body);
    const product = await tx.product.findUnique({ where: { id }, include: relations });
    if (!product) throw missing();
    if (product.updatedAt.getTime() !== updatedAt.getTime()) throw stale();
    await lockCategory(tx, details.categoryId, product.status === "ACTIVE");
    const count = await tx.product.updateMany({ where: { id, updatedAt }, data: { ...details, updatedAt: nextRevision(updatedAt) } });
    if (count.count !== 1) throw stale();
    const rows = imageRows(images);
    const previous = product.images.toSorted((a, b) => a.sortOrder - b.sortOrder);
    const same = rows.length === previous.length && rows.every((row, index) => {
      const old = previous[index];
      return old?.url === row.url && old.alt === row.alt && old.sortOrder === row.sortOrder && old.isPrimary === row.isPrimary;
    });
    if (!same) {
      await tx.productImage.deleteMany({ where: { productId: product.id } });
      if (rows.length) await tx.productImage.createMany({ data: rows.map(row => ({ ...row, productId: product.id })) });
    }
    return { id: product.id, result: { id: product.id } };
  }));

  app.patch("/products/:id/status", request => mutation(request, "catalogue.product.status", "product", async tx => {
    const { id } = validate(schemas.resourceId, request.params);
    const { active, updatedAt } = validate(schemas.changeStatus, request.body);
    const product = await tx.product.findUnique({ where: { id }, select: { id: true, categoryId: true, updatedAt: true } });
    if (!product) throw missing();
    if (product.updatedAt.getTime() !== updatedAt.getTime()) throw stale();
    await lockCategory(tx, product.categoryId, active);
    const status = active ? "ACTIVE" : "ARCHIVED";
    const changed = await tx.product.updateMany({ where: { id, updatedAt }, data: { status, updatedAt: nextRevision(updatedAt) } });
    if (changed.count !== 1) throw stale();
    return { id: product.id, result: { status } };
  }));

  app.post("/categories", async (request, reply) => {
    const category = await mutation(request, "catalogue.category.create", "category", async tx => {
      const category = await tx.category.create({ data: validate(schemas.createCategory, request.body) });
      return { id: category.id, result: category };
    });
    return reply.code(201).send(category);
  });

  app.put("/categories/:id", request => mutation(request, "catalogue.category.update", "category", async tx => {
    const { id } = validate(schemas.resourceId, request.params);
    const { updatedAt, ...details } = validate(schemas.editCategory, request.body);
    const category = await tx.category.findUnique({ where: { id }, select: { id: true } });
    if (!category) throw missing();
    await lockCategory(tx, category.id);
    if (!details.isActive && await tx.product.count({ where: { categoryId: category.id, status: "ACTIVE" } })) {
      throw conflict("Deactivate or move active products before deactivating this category.");
    }
    const changed = await tx.category.updateMany({ where: { id, updatedAt }, data: { ...details, updatedAt: nextRevision(updatedAt) } });
    if (changed.count !== 1) throw stale();
    return { id: category.id, result: { id: category.id } };
  }));

  app.post("/products/:id/variants", async (request, reply) => {
    const variant = await mutation(request, "catalogue.variant.create", "variant", async tx => {
      const { id } = validate(schemas.resourceId, request.params);
      const { updatedAt, ...fields } = validate(schemas.writeVariant, request.body);
      const product = await tx.product.findUnique({ where: { id } });
      if (!product) throw missing();
      if (product.updatedAt.getTime() !== updatedAt.getTime()) throw stale();
      if (!product.hasVariants && product.stockQuantity !== 0) {
        throw conflict("Adjust the existing product stock to zero before adding its first variant.");
      }
      const updated = await tx.product.updateMany({
        where: { id, updatedAt }, data: { hasVariants: true, updatedAt: nextRevision(updatedAt) },
      });
      if (!updated.count) throw stale();
      const result = await tx.productVariant.create({ data: { ...fields, productId: id } });
      return { id: result.id, result };
    });
    return reply.code(201).send(variant);
  });

  app.put("/products/:id/variants/:variantId", request => mutation(request, "catalogue.variant.update", "variant", async tx => {
    const { id, variantId } = validate(schemas.variantResourceId, request.params);
    const { updatedAt, ...fields } = validate(schemas.writeVariant, request.body);
    const changed = await tx.productVariant.updateMany({
      where: { id: variantId, productId: id, updatedAt }, data: { ...fields, updatedAt: nextRevision(updatedAt) },
    });
    if (!changed.count) throw stale();
    return { id: variantId, result: { id: variantId } };
  }));

  app.patch("/products/:id/variants/:variantId/status", request => mutation(request, "catalogue.variant.status", "variant", async tx => {
    const { id, variantId } = validate(schemas.variantResourceId, request.params);
    const { updatedAt, active } = validate(schemas.changeStatus, request.body);
    const changed = await tx.productVariant.updateMany({
      where: { id: variantId, productId: id, updatedAt }, data: { isActive: active, updatedAt: nextRevision(updatedAt) },
    });
    if (!changed.count) throw stale();
    return { id: variantId, result: { isActive: active } };
  }));

  app.post("/products/:id/variants/:variantId/stock-adjustments", request => mutation(request, "inventory.adjust", "variant", async tx => {
    const { id, variantId } = validate(schemas.variantResourceId, request.params);
    const { delta, expectedQuantity, reason, updatedAt } = validate(schemas.adjustStock, request.body);
    const quantity = expectedQuantity + delta;
    if (quantity < 0 || quantity > 2_147_483_647) throw conflict("The adjustment would put stock outside the permitted range.");
    const changed = await tx.productVariant.updateMany({
      where: { id: variantId, productId: id, stockQuantity: expectedQuantity, updatedAt },
      data: { stockQuantity: { increment: delta }, updatedAt: nextRevision(updatedAt) },
    });
    if (!changed.count) throw stale();
    const result = await tx.inventoryAdjustment.create({ data: {
      productId: id, variantId, actor: request.user.sub, previous: expectedQuantity, quantity, delta,
      reason, correlationId: request.id,
    } });
    return { id: variantId, result };
  }));

  app.post("/products/:id/stock-adjustments", request => mutation(request, "inventory.adjust", "product", async tx => {
    const { id } = validate(schemas.resourceId, request.params);
    const { delta, expectedQuantity, reason, updatedAt } = validate(schemas.adjustStock, request.body);
    const quantity = expectedQuantity + delta;
    if (quantity < 0 || quantity > 2_147_483_647) throw conflict("The adjustment would put stock outside the permitted range.");
    const product = await tx.product.findUnique({ where: { id }, select: { id: true } });
    if (!product) throw missing();
    const inventory = await tx.product.updateMany({ where: { id, stockQuantity: expectedQuantity, updatedAt, ...(delta > 0 ? { hasVariants: false } : {}) },
      data: { stockQuantity: { increment: delta }, updatedAt: nextRevision(updatedAt) } });
    if (inventory.count !== 1) throw stale();
    const adjustment = await tx.inventoryAdjustment.create({ data: {
      productId: product.id, actor: request.user.sub, previous: expectedQuantity, quantity, delta, reason, correlationId: request.id,
    } });
    return { id: product.id, result: adjustment };
  }));
};
