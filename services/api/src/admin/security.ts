import type { FastifyRequest } from "fastify";
import type { Prisma, UserRole } from "../generated/prisma/client.js";
import { verifyActiveSession } from "../auth/authenticate.js";
import { consumeAuthBudget } from "../auth/password-recovery.js";
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../utils/api-error.js";

type AuditAction = Permission | "operator.mfa.verify" | "operator.mfa.enroll" |
  "operator.mfa.replace" | "operator.mfa.recover" | "operator.mfa.status" | "order.request.create";
export type Permission = "jobs.read" | "jobs.retry" | "database.read" | "operator.change" | "catalogue.read" |
  "catalogue.product.create" | "catalogue.product.update" | "catalogue.product.status" |
  "catalogue.variant.create" | "catalogue.variant.update" | "catalogue.variant.status" |
  "catalogue.category.create" | "catalogue.category.update" | "inventory.adjust" |
  "promotion.read" | "promotion.create" | "promotion.update" | "promotion.restore" | "promotion.duplicate" |
  "payment.refund" | "payment.reconcile" | "order.read" | "order.fulfill" | "order.cancel" | "order.review" | "order.inspect" | "order.resolve" |
  "business.read" | "business.update";
const permissions: Record<Permission, readonly UserRole[]> = {
  "jobs.read": ["ADMIN", "STAFF"],
  "jobs.retry": ["ADMIN"],
  "database.read": ["ADMIN", "STAFF"],
  "operator.change": ["ADMIN"],
  "catalogue.read": ["ADMIN", "STAFF"],
  "catalogue.product.create": ["ADMIN"],
  "catalogue.product.update": ["ADMIN"],
  "catalogue.product.status": ["ADMIN"],
  "catalogue.category.create": ["ADMIN"],
  "catalogue.category.update": ["ADMIN"],
  "catalogue.variant.create": ["ADMIN"],
  "catalogue.variant.update": ["ADMIN"],
  "catalogue.variant.status": ["ADMIN"],
  "inventory.adjust": ["ADMIN", "STAFF"],
  "promotion.read": ["ADMIN"],
  "promotion.create": ["ADMIN"],
  "promotion.update": ["ADMIN"],
  "promotion.restore": ["ADMIN"],
  "promotion.duplicate": ["ADMIN"],
  "payment.refund": ["ADMIN"],
  "payment.reconcile": ["ADMIN"],
  "order.read": ["ADMIN", "STAFF"],
  "order.fulfill": ["ADMIN", "STAFF"],
  "order.cancel": ["ADMIN"],
  "order.review": ["ADMIN"],
  "order.inspect": ["ADMIN", "STAFF"],
  "order.resolve": ["ADMIN"],
  "business.read": ["ADMIN"],
  "business.update": ["ADMIN"],
};

export function may(role: UserRole, action: Permission): boolean {
  return permissions[action].includes(role);
}

export function audit(request: FastifyRequest, action: AuditAction, resource: string,
  outcome: "SUCCEEDED" | "DENIED" | "FAILED", transaction: Prisma.TransactionClient = prisma) {
  return transaction.adminAudit.createMany({
    data: { actor: request.user?.sub ?? null, action, resource, outcome, correlationId: request.id },
  });
}

export function recentMfaCutoff() {
  return new Date(Date.now() - 15 * 60 * 1000);
}

export async function verifyMutationAuthority(
  transaction: Prisma.TransactionClient, request: FastifyRequest, action: Permission,
) {
  const { sub, sid } = request.user;
  const [operator] = await transaction.$queryRaw<{ role: UserRole }[]>`
    SELECT role FROM users WHERE id = ${sub} AND "isActive" FOR SHARE
  `;
  const [session] = await transaction.$queryRaw<{ id: string }[]>`
    SELECT id FROM sessions WHERE id = ${sid} AND "userId" = ${sub} AND "revokedAt" IS NULL
      AND "expiresAt" > clock_timestamp() AND "operatorMfaAt" > ${recentMfaCutoff()} FOR SHARE
  `;
  if (!operator || !may(operator.role, action) || !session) {
    throw new ApiError({ statusCode: 403, code: "FORBIDDEN", message: "Operator authorization changed. Sign in and verify again." });
  }
}

export async function authorizeAdmin(request: FastifyRequest, action: Permission, resource: string) {
  if (!await consumeAuthBudget("admin-ip", request.ip, 60)) {
    throw new ApiError({ statusCode: 429, code: "AUTH_RATE_LIMITED", message: "Too many attempts." });
  }
  try {
    const mfaAt = await verifyActiveSession(request);
    if (!may(request.user.role, action)) {
      throw new ApiError({ statusCode: 403, code: "FORBIDDEN", message: "Permission denied." });
    }
    if (!mfaAt || mfaAt <= recentMfaCutoff()) {
      throw new ApiError({ statusCode: 403, code: "OPERATOR_MFA_REQUIRED", message: "Verify your passkey to continue." });
    }
  } catch (error) {
    await audit(request, action, resource, error instanceof ApiError ? "DENIED" : "FAILED");
    throw error;
  }
}
