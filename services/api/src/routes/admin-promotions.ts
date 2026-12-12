import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { resourceId, revision } from "../admin/catalogue-schemas.js";
import { conflict, missing, mutation, nextRevision, stale, validate } from "../admin/catalogue-mutation.js";
import { authorizeAdmin } from "../admin/security.js";
import type { Prisma, PromotionalBanner } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import { approvedBannerImages } from "../promotions/artwork.js";
import { ApiError } from "../utils/api-error.js";

const text = (max: number, min = 1) => z.string().trim().min(min).max(max)
  .refine(value => !/[<>\p{Cc}]/u.test(value), "Enter plain text without markup.");
const time = z.iso.datetime().transform(value => new Date(value)).nullable();
const fields = {
  productId: z.uuid(),
  imageUrl: z.enum(approvedBannerImages),
  heading: text(80),
  description: text(160, 0),
  ctaLabel: text(30),
  priority: z.number().int().min(0).max(9999),
  startsAt: time,
  endsAt: time,
};
function validWindow(input: { startsAt: Date | null; endsAt: Date | null }) {
  return !input.startsAt || !input.endsAt || input.startsAt < input.endsAt;
}

const create = z.strictObject({ ...fields, status: z.enum(["INACTIVE", "ACTIVE"]) })
  .refine(validWindow, { path: ["endsAt"], message: "End must be after start." });
const update = z.strictObject({ ...fields, status: z.enum(["INACTIVE", "ACTIVE", "ARCHIVED"]), updatedAt: revision })
  .refine(validWindow, { path: ["endsAt"], message: "End must be after start." });
const restore = z.strictObject({ updatedAt: revision, confirmed: z.literal(true) });
const duplicate = z.strictObject({ updatedAt: revision });

const product = { select: { id: true, name: true, sku: true, status: true } } as const;
const inactiveWithoutSchedule = { status: "INACTIVE", startsAt: null, endsAt: null } as const;

function checkRevision(current: { updatedAt: Date } | null | undefined, updatedAt: Date): asserts current {
  if (!current) throw missing();
  if (current.updatedAt.getTime() !== updatedAt.getTime()) throw stale();
}

async function requireProduct(tx: Prisma.TransactionClient, id: string) {
  const [match] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM products WHERE id = ${id} FOR KEY SHARE`;
  if (!match) throw new ApiError({ statusCode: 400, code: "INVALID_PRODUCT", message: "Choose an existing product." });
}

export const adminPromotionRoutes: FastifyPluginAsync = async app => {
  app.get("/promotions", async request => {
    await authorizeAdmin(request, "promotion.read", "banners");
    const banners = await prisma.promotionalBanner.findMany({
      orderBy: [{ priority: "asc" }, { id: "asc" }], include: { product },
    });
    return { banners, imageUrls: approvedBannerImages, asOf: new Date().toISOString() };
  });

  app.post("/promotions", async (request, reply) => {
    const banner = await mutation(request, "promotion.create", "banner", async tx => {
      const data = validate(create, request.body);
      await requireProduct(tx, data.productId);
      const result = await tx.promotionalBanner.create({ data, include: { product } });
      return { id: result.id, result };
    });
    return reply.code(201).send(banner);
  });

  app.put("/promotions/:id", request => mutation(request, "promotion.update", "banner", async tx => {
    const { id } = validate(resourceId, request.params);
    const { updatedAt, ...data } = validate(update, request.body);
    const current = await tx.promotionalBanner.findUnique({ where: { id } });
    checkRevision(current, updatedAt);
    if (current.status === "ARCHIVED") throw conflict("Archived banners are read-only.");
    await requireProduct(tx, data.productId);
    const changed = await tx.promotionalBanner.updateMany({
      where: { id, updatedAt, status: { not: "ARCHIVED" } }, data: { ...data, updatedAt: nextRevision(updatedAt) },
    });
    if (!changed.count) throw stale();
    const result = await tx.promotionalBanner.findUniqueOrThrow({ where: { id }, include: { product } });
    return { id, result };
  }));

  app.post("/promotions/:id/restore", request => mutation(request, "promotion.restore", "banner", async tx => {
    const { id } = validate(resourceId, request.params);
    const { updatedAt } = validate(restore, request.body);
    const current = await tx.promotionalBanner.findUnique({ where: { id }, select: { status: true, updatedAt: true } });
    checkRevision(current, updatedAt);
    if (current.status !== "ARCHIVED") throw conflict("Only archived banners can be restored.");
    const changed = await tx.promotionalBanner.updateMany({
      where: { id, updatedAt, status: "ARCHIVED" },
      data: { ...inactiveWithoutSchedule, updatedAt: nextRevision(updatedAt) },
    });
    if (!changed.count) throw stale();
    const result = await tx.promotionalBanner.findUniqueOrThrow({ where: { id }, include: { product } });
    return { id, result };
  }));

  app.post("/promotions/:id/duplicate", async (request, reply) => {
    const banner = await mutation(request, "promotion.duplicate", "banner", async tx => {
      const { id } = validate(resourceId, request.params);
      const { updatedAt } = validate(duplicate, request.body);
      // Keep the source revision stable until the copy and audit record commit together.
      const [source] = await tx.$queryRaw<Pick<PromotionalBanner,
        "productId" | "imageUrl" | "heading" | "description" | "ctaLabel" | "priority" | "updatedAt">[]>`
        SELECT "productId", "imageUrl", heading, description, "ctaLabel", priority, "updatedAt"
        FROM promotional_banners WHERE id = ${id} FOR SHARE
      `;
      checkRevision(source, updatedAt);
      const { productId, imageUrl, heading, description, ctaLabel, priority } = source;
      const result = await tx.promotionalBanner.create({
        data: { productId, imageUrl, heading, description, ctaLabel, priority, ...inactiveWithoutSchedule },
        include: { product },
      });
      return { id: result.id, sourceId: id, result };
    });
    return reply.code(201).send(banner);
  });
};
