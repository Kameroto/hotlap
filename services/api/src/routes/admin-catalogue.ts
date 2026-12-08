import { randomUUID } from "node:crypto";
import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import type { z } from "zod";
import * as schemas from "../admin/catalogue-schemas.js";
import { audit, authorizeAdmin, may, verifyMutationAuthority, type Permission } from "../admin/security.js";
import { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import { toProductResponse } from "../products/product-response.js";
import { ApiError } from "../utils/api-error.js";

const relations = { category: true, images: true } as const;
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

async function mutation<Result>(request: FastifyRequest, action: MutationAction, kind: "product" | "category",
  work: (tx: Prisma.TransactionClient) => Promise<{ id: string; result: Result }>) {
  const params = schemas.resourceId.safeParse(request.params);
  const resource = params.success ? `${kind}:${params.data.id}` : kind;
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
      if (error.code === "P2002" && action !== "inventory.adjust") {
        failure = conflict(kind === "product" ? "The slug or SKU is already in use." : "The category slug is already in use.");
      }
      if (error.code === "P2034") failure = stale();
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
      where.OR = [{ name: contains }, { sku: contains }, { brand: contains }, { slug: contains }];
    }
    if (query.status) where.status = query.status;
    if (query.categoryId) where.categoryId = query.categoryId;
    if (query.featured !== undefined) where.isFeatured = query.featured;
    if (query.stock === "available") where.stockQuantity = { gt: 0 };
    if (query.stock === "out") where.stockQuantity = 0;
    if (query.stock === "low") where.stockQuantity = { gt: 0, lte: prisma.product.fields.lowStockThreshold };

    const [products, totalItems, categories] = await prisma.$transaction([
      prisma.product.findMany({
        where, orderBy: [{ name: "asc" }, { id: "asc" }], skip: (query.page - 1) * query.pageSize, take: query.pageSize,
        select: { id: true, name: true, sku: true, status: true, brand: true, price: true, currency: true,
          stockQuantity: true, lowStockThreshold: true, updatedAt: true,
          category: { select: { id: true, name: true } } },
      }),
      prisma.product.count({ where }),
      prisma.category.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }, { id: "asc" }] }),
    ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    return { products, categories, canManageCatalogue: may(request.user.role, "catalogue.product.create"),
      pagination: { page: query.page, pageSize: query.pageSize, totalItems, totalPages: Math.ceil(totalItems / query.pageSize) } };
  });

  app.get("/products/:id", async request => {
    await authorizeAdmin(request, "catalogue.read", "product");
    const { id } = validate(schemas.resourceId, request.params);
    const product = await prisma.product.findUnique({ where: { id }, include: {
      ...relations, inventoryAdjustments: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 20 },
    } });
    if (!product) throw missing();
    return { product: { ...toProductResponse(product), status: product.status }, adjustments: product.inventoryAdjustments };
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

  app.post("/products/:id/stock-adjustments", request => mutation(request, "inventory.adjust", "product", async tx => {
    const { id } = validate(schemas.resourceId, request.params);
    const { delta, expectedQuantity, reason, updatedAt } = validate(schemas.adjustStock, request.body);
    const quantity = expectedQuantity + delta;
    if (quantity < 0 || quantity > 2_147_483_647) throw conflict("The adjustment would put stock outside the permitted range.");
    const product = await tx.product.findUnique({ where: { id }, select: { id: true } });
    if (!product) throw missing();
    const inventory = await tx.product.updateMany({ where: { id, stockQuantity: expectedQuantity, updatedAt },
      data: { stockQuantity: { increment: delta }, updatedAt: nextRevision(updatedAt) } });
    if (inventory.count !== 1) throw stale();
    const adjustment = await tx.inventoryAdjustment.create({ data: {
      productId: product.id, actor: request.user.sub, previous: expectedQuantity, quantity, delta, reason, correlationId: request.id,
    } });
    return { id: product.id, result: adjustment };
  }));
};
