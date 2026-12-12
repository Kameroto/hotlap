import type { FastifyPluginAsync } from "fastify";
import { prisma } from "../lib/prisma.js";
import { toProductResponse } from "../products/product-response.js";
import { purchaseRelations } from "../products/product-variants.js";

export async function listPromotions(now = new Date()) {
  return prisma.$transaction(async tx => {
    const rows = await tx.promotionalBanner.findMany({
      where: {
        status: "ACTIVE",
        AND: [
          { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
          { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
        ],
        product: {
          status: "ACTIVE", category: { isActive: true },
          OR: [
            { hasVariants: false, stockQuantity: { gt: 0 } },
            { hasVariants: true, variants: { some: { isActive: true, stockQuantity: { gt: 0 } } } },
          ],
        },
      },
      orderBy: [{ priority: "asc" }, { id: "asc" }],
      include: { product: { include: { images: true, category: true, ...purchaseRelations } } },
    });
    const initialized = rows.length > 0 || !!await tx.promotionalBanner.findFirst({ select: { id: true } });
    return {
      initialized,
      banners: rows.map(({ id, imageUrl, heading, description, ctaLabel, product }) => ({
        id, imageUrl, heading, description, ctaLabel, product: toProductResponse(product),
      })),
    };
  }, { isolationLevel: "RepeatableRead" });
}

export const promotionRoutes: FastifyPluginAsync = async app => {
  app.get("/promotions", async (_request, reply) => {
    reply.header("Cache-Control", "no-store");
    return listPromotions();
  });
};
