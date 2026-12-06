import type { FastifyRequest } from "fastify";
import type { Prisma, UserRole } from "../generated/prisma/client.js";
import { verifyActiveSession } from "../auth/authenticate.js";
import { consumeAuthBudget } from "../auth/password-recovery.js";
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../utils/api-error.js";

type AuditAction = Permission | "operator.mfa.verify" | "operator.mfa.enroll" |
  "operator.mfa.replace" | "operator.mfa.recover" | "operator.mfa.status";
type Permission = "database.read" | "operator.change";
const permissions: Record<Permission, readonly UserRole[]> = {
  "database.read": ["ADMIN", "STAFF"],
  "operator.change": ["ADMIN"],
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
