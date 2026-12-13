import type { FastifyPluginAsync } from "fastify";
import { validate } from "../admin/catalogue-mutation.js";
import { audit, authorizeAdmin, verifyMutationAuthority } from "../admin/security.js";
import { businessSettingsId, canonicalTimezone, publicBusinessSelect, timezoneOptions, updateBusinessSettings } from "../business/settings.js";
import { env } from "../config/env.js";
import { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../utils/api-error.js";

const where = { id: businessSettingsId };
const resource = "business-settings:1";
const adminSelect = { ...publicBusinessSelect, revision: true, updatedAt: true } as const;

export const publicBusinessSettingsRoutes: FastifyPluginAsync = async app => {
  app.get("/business-settings", async (_request, reply) => {
    reply.header("Cache-Control", "no-store");
    return { settings: await prisma.businessSettings.findUniqueOrThrow({ where, select: publicBusinessSelect }) };
  });
};

export const adminBusinessSettingsRoutes: FastifyPluginAsync = async app => {
  app.get("/business-settings", async request => {
    await authorizeAdmin(request, "business.read", resource);
    const settings = await prisma.businessSettings.findUniqueOrThrow({ where, select: adminSelect });
    return { settings: { ...settings, timezone: settings.timezone && (canonicalTimezone(settings.timezone) ?? settings.timezone) }, timezones: timezoneOptions() };
  });

  app.put("/business-settings", async request => {
    await authorizeAdmin(request, "business.update", resource);
    try {
      if (request.headers.origin !== env.WEB_ORIGIN || request.headers["sec-fetch-site"] === "cross-site") {
        throw new ApiError({ statusCode: 403, code: "ORIGIN_FORBIDDEN", message: "Request origin denied." });
      }
      const { revision, weeklySchedule, operatingHours, ...fields } = validate(updateBusinessSettings, request.body);
      return await prisma.$transaction(async tx => {
        await verifyMutationAuthority(tx, request, "business.update");
        // Older clients omit the schedule. Keep it intact and require its timezone.
        if (weeklySchedule === undefined && fields.timezone === null) {
          const current = await tx.businessSettings.findUnique({ where: { ...where, revision }, select: { weeklySchedule: true } });
          if (current?.weeklySchedule != null) {
            throw new ApiError({ statusCode: 400, code: "VALIDATION_ERROR", message: "Check the highlighted form values.",
              details: [{ field: "timezone", message: "Choose a timezone for the weekly schedule." }] });
          }
        }
        const changed = await tx.businessSettings.updateMany({
          where: { ...where, revision },
          data: {
            ...fields,
            ...(operatingHours !== undefined && { operatingHours }),
            ...(weeklySchedule !== undefined && { weeklySchedule: weeklySchedule ?? Prisma.DbNull }),
            revision: { increment: 1 },
          },
        });
        if (!changed.count) {
          throw new ApiError({ statusCode: 409, code: "BUSINESS_SETTINGS_STALE", message: "Settings changed. Reload before saving again." });
        }
        const settings = await tx.businessSettings.findUniqueOrThrow({ where, select: adminSelect });
        await audit(request, "business.update", resource, "SUCCEEDED", tx);
        return { settings };
      });
    } catch (error) {
      await audit(request, "business.update", resource, error instanceof ApiError ? "DENIED" : "FAILED");
      throw error;
    }
  });
};
