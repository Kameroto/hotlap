import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { audit, authorizeAdmin, recentMfaCutoff } from "../admin/security.js";
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../utils/api-error.js";
import { adminJobRoutes } from "./admin-jobs.js";
import { adminOrderRoutes } from "./admin-orders.js";
import { adminCatalogueRoutes } from "./admin-catalogue.js";
import { adminPromotionRoutes } from "./admin-promotions.js";
import { adminBusinessSettingsRoutes } from "./business-settings.js";

const targetSchema = z.object({ userId: z.uuid() });
const changeSchema = z.strictObject({ role: z.enum(["CUSTOMER", "STAFF"]) });

export const adminRoutes: FastifyPluginAsync = async app => {
  await app.register(adminCatalogueRoutes);
  await app.register(adminPromotionRoutes);
  await app.register(adminOrderRoutes);
  await app.register(adminJobRoutes);
  await app.register(adminBusinessSettingsRoutes);
  app.put("/users/:userId/role", async request => {
    const target = targetSchema.safeParse(request.params);
    const resource = target.success ? `user:${target.data.userId}` : "user:invalid";
    await authorizeAdmin(request, "operator.change", resource);
    try {
      const change = changeSchema.safeParse(request.body);
      if (!target.success || !change.success) {
        throw new ApiError({ statusCode: 400, code: "VALIDATION_ERROR", message: "Invalid role change." });
      }
      const { userId } = target.data;
      const actor = request.user;
      const role = change.data.role;
      return await prisma.$transaction(async transaction => {
        const users = await transaction.$queryRaw<{
          id: string; role: string; isActive: boolean; emailVerifiedAt: Date | null;
        }[]>`
          SELECT id, role, "isActive", "emailVerifiedAt" FROM "users"
          WHERE id IN (${actor.sub}, ${userId}) ORDER BY id FOR UPDATE
        `;
        const operator = users.find(user => user.id === actor.sub);
        const active = await transaction.session.findFirst({
          where: { id: actor.sid, userId: actor.sub, revokedAt: null, expiresAt: { gt: new Date() },
            operatorMfaAt: { gt: recentMfaCutoff() } },
          select: { id: true },
        });
        const customer = users.find(user => user.id === userId);
        if (!operator?.isActive || operator.role !== "ADMIN" || !active || userId === actor.sub ||
            !customer?.isActive || !customer.emailVerifiedAt || customer.role === "ADMIN") {
          throw new ApiError({ statusCode: 403, code: "FORBIDDEN", message: "Role change denied." });
        }
        if (customer.role !== role) {
          await transaction.user.update({ where: { id: userId }, data: { role, recoveryWatermark: new Date() } });
          await transaction.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
          await transaction.passwordReset.deleteMany({ where: { userId } });
        }
        await audit(request, "operator.change", `${resource}/role:${role}`, "SUCCEEDED", transaction);
        return { role };
      });
    } catch (error) {
      await audit(request, "operator.change", resource, error instanceof ApiError ? "DENIED" : "FAILED");
      throw error;
    }
  });
};
