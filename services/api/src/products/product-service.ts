import { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import type { ProductQuery } from "./product-query-schema.js";
import { toProductResponse, type ProductListResponse, type ProductResponse } from "./product-response.js";
import { purchaseRelations } from "./product-variants.js";

const relations = {
  category: true,
  images: true,
  ...purchaseRelations,
} as const satisfies Prisma.ProductInclude;

const sortColumns: Record<ProductQuery["sort"], Prisma.Sql> = {
  featured: Prisma.sql`"isFeatured" DESC, "createdAt" DESC`,
  newest: Prisma.sql`"createdAt" DESC`,
  "price-asc": Prisma.sql`price ASC, name ASC`,
  "price-desc": Prisma.sql`price DESC, name ASC`,
  rating: Prisma.sql`"ratingAverage" DESC, "reviewCount" DESC`,
  name: Prisma.sql`name ASC`,
};

export async function listProducts(query: ProductQuery): Promise<ProductListResponse> {
  const search = `%${query.search?.replace(/[\\%_]/g, "\\$&") ?? ""}%`;
  const scope = [
    Prisma.sql`p.status = 'ACTIVE'`,
    ...(query.category ? [Prisma.sql`c.slug = ${query.category} AND c."isActive"`] : []),
    ...(query.search ? [Prisma.sql`(
      p.name ILIKE ${search} OR p.brand ILIKE ${search} OR p.sku ILIKE ${search}
      OR p."shortDescription" ILIKE ${search} OR p.description ILIKE ${search}
      OR EXISTS (SELECT 1 FROM product_variants v WHERE v."productId" = p.id AND v."isActive" AND v.sku ILIKE ${search})
    )`] : []),
    ...(query.brand ? [Prisma.sql`lower(p.brand) = lower(${query.brand})`] : []),
    ...(query.featured === undefined ? [] : [Prisma.sql`p."isFeatured" = ${query.featured}`]),
  ];
  const priceMatches = Prisma.join([
    Prisma.sql`TRUE`,
    ...(query.minimumPrice === undefined ? [] : [Prisma.sql`price >= ${query.minimumPrice}::numeric`]),
    ...(query.maximumPrice === undefined ? [] : [Prisma.sql`price <= ${query.maximumPrice}::numeric`]),
  ], " AND ");
  const stockMatches = query.inStock === undefined ? Prisma.sql`TRUE` : Prisma.sql`in_stock = ${query.inStock}`;
  type Facets = ProductListResponse["facets"];
  type Selection = { id: string; variantId: string | null };
  const { products, totalItems, facets } = await prisma.$transaction(async tx => {
    const [result] = await tx.$queryRaw<(Facets & { totalItems: number; picks: Selection[] })[]>`
      WITH scoped AS (
        SELECT p.* FROM products p JOIN categories c ON c.id = p."categoryId"
        WHERE ${Prisma.join(scope, " AND ")}
      ), offers AS (
        SELECT p.id, p.price, p."stockQuantity" > 0 AS in_stock, NULL::text AS "variantId"
        FROM scoped p WHERE NOT p."hasVariants"
        UNION ALL
        SELECT p.id, COALESCE(v."priceOverride", p.price), v."stockQuantity" > 0, v.id
        FROM scoped p JOIN product_variants v ON v."productId" = p.id
        WHERE p."hasVariants" AND v."isActive"
      ), priced AS (
        SELECT * FROM offers WHERE ${priceMatches}
      ), selected AS (
        SELECT DISTINCT ON (id) id, price, "variantId" FROM priced WHERE ${stockMatches}
        ORDER BY id, in_stock DESC, price ASC, "variantId" ASC
      ), ranked AS (
        SELECT s.id, s."variantId", row_number() OVER (ORDER BY ${sortColumns[query.sort]}, s.id ASC) AS position
        FROM selected s
        JOIN (SELECT id, "isFeatured", "createdAt", "ratingAverage", "reviewCount", name FROM scoped) p ON p.id = s.id
      )
      SELECT
        (SELECT count(*)::int FROM selected) AS "totalItems",
        (SELECT min(price)::float8 FROM offers WHERE ${stockMatches}) AS "minimumPrice",
        (SELECT max(price)::float8 FROM offers WHERE ${stockMatches}) AS "maximumPrice",
        (SELECT count(DISTINCT id)::int FROM priced WHERE in_stock) AS "inStock",
        (SELECT count(DISTINCT id)::int FROM priced WHERE NOT in_stock) AS "outOfStock",
        COALESCE((SELECT jsonb_agg(jsonb_build_object('id', id, 'variantId', "variantId") ORDER BY position)
          FROM ranked WHERE position > ${(query.page - 1) * query.pageSize}
          AND position <= ${query.page * query.pageSize}), '[]'::jsonb) AS picks
    `;
    if (!result) throw new Error("Catalogue query returned no result.");
    const { picks, totalItems, ...facets } = result;
    const rows = await tx.product.findMany({ where: { id: { in: picks.map(pick => pick.id) } }, include: relations });
    const byId = new Map(rows.map(row => [row.id, row]));
    const products = picks.flatMap(pick => {
      const row = byId.get(pick.id);
      return row ? [toProductResponse(row, pick)] : [];
    });
    return { products, totalItems, facets };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });

  const totalPages = Math.ceil(totalItems / query.pageSize);
  return {
    products, facets,
    pagination: { page: query.page, pageSize: query.pageSize, totalItems, totalPages,
      hasPreviousPage: query.page > 1, hasNextPage: query.page < totalPages },
    filters: {
      search: query.search ?? null, category: query.category ?? null, brand: query.brand ?? null,
      minimumPrice: query.minimumPrice ?? null, maximumPrice: query.maximumPrice ?? null,
      inStock: query.inStock ?? null, featured: query.featured ?? null, sort: query.sort,
    },
  };
}

export async function listFeaturedProducts(limit: number): Promise<ProductResponse[]> {
  const products = await prisma.product.findMany({
    where: { status: "ACTIVE", isFeatured: true, OR: [{ hasVariants: false }, { variants: { some: { isActive: true } } }] },
    orderBy: [{ ratingAverage: "desc" }, { createdAt: "desc" }, { id: "asc" }],
    take: limit,
    include: relations,
  });
  return products.map(product => toProductResponse(product));
}

export async function findProductBySlug(slug: string): Promise<ProductResponse | null> {
  const product = await prisma.product.findFirst({
    where: { slug, status: "ACTIVE", OR: [{ hasVariants: false }, { variants: { some: { isActive: true } } }] },
    include: relations,
  });
  return product ? toProductResponse(product) : null;
}
