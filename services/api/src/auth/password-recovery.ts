import { createHash, createHmac, randomBytes } from "node:crypto";
import { env } from "../config/env.js";
import { prisma } from "../lib/prisma.js";
import type { RegisterBody } from "./auth-schemas.js";
import { hashPassword } from "./password.js";

export type PasswordResetDelivery = (message: {
  recipient: string;
  resetUrl: string;
}) => Promise<void>;

export function configuredResetDelivery(): PasswordResetDelivery | undefined {
  const { PASSWORD_RESET_RELAY_URL: url, PASSWORD_RESET_RELAY_TOKEN: token } = env;
  if (!url || !token) return;
  return async message => {
    const response = await fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(message),
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    await response.body?.cancel();
    if (!response.ok) throw new Error("Password reset relay rejected the request");
  };
}

export const resetRequestMessage =
  "If an eligible account exists, password reset instructions will be sent.";

export async function consumeAuthBudget(scope: string, value: string, limit: number): Promise<boolean> {
  const key = createHmac("sha256", env.ACCESS_TOKEN_SECRET)
    .update(JSON.stringify([scope, value])).digest("hex");
  const changed = await prisma.$executeRaw`
    INSERT INTO "auth_rate_limits" ("key", "count", "expiresAt")
    VALUES (${key}, 1, CURRENT_TIMESTAMP + INTERVAL '15 minutes')
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "auth_rate_limits"."expiresAt" <= CURRENT_TIMESTAMP
                     THEN 1 ELSE "auth_rate_limits"."count" + 1 END,
      "expiresAt" = CASE WHEN "auth_rate_limits"."expiresAt" <= CURRENT_TIMESTAMP
                         THEN EXCLUDED."expiresAt" ELSE "auth_rate_limits"."expiresAt" END
    WHERE "auth_rate_limits"."expiresAt" <= CURRENT_TIMESTAMP OR "auth_rate_limits"."count" < ${limit}
  `;
  return changed === 1;
}

export function hashResetToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function issuePasswordReset(
  email: string, deliver: PasswordResetDelivery, registration?: RegisterBody,
): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  const tokenHash = hashResetToken(token);
  const identity = await prisma.$transaction(async transaction => {
    if (registration) {
      await transaction.user.createMany({
        data: { ...registration, passwordHash: "pending-email-verification", isActive: false, registrationPending: true },
        skipDuplicates: true,
      });
    }
    const [user] = await transaction.$queryRaw<{ id: string; email: string; registrationPending: boolean }[]>`
      SELECT id, email, "registrationPending" FROM "users" WHERE email = ${email}
        AND role = 'CUSTOMER' AND ("isActive" OR "registrationPending") FOR UPDATE
    `;
    if (registration && !user?.registrationPending) return null;
    if (!user) return null;

    const expiresAt = new Date(Date.now() + 30 * 60_000);
    await transaction.passwordReset.upsert({
      where: { userId: user.id },
      create: { userId: user.id, tokenHash, expiresAt },
      update: { tokenHash, expiresAt },
    });
    return user;
  });
  if (!identity) return;

  const url = new URL("/reset-password", env.WEB_ORIGIN);
  url.hash = new URLSearchParams({ token }).toString();
  await deliver({ recipient: identity.email, resetUrl: url.toString() });
}

export async function confirmPasswordReset(token: string, password: string): Promise<boolean> {
  const tokenHash = hashResetToken(token);
  const reset = await prisma.passwordReset.findUnique({ where: { tokenHash } });
  if (!reset || reset.expiresAt <= new Date()) return false;
  const passwordHash = await hashPassword(password);

  return prisma.$transaction(async transaction => {
    const [user] = await transaction.$queryRaw<{ id: string; registrationPending: boolean }[]>`
      SELECT id, "registrationPending" FROM "users" WHERE id = ${reset.userId}
        AND role = 'CUSTOMER' AND ("isActive" OR "registrationPending") FOR UPDATE
    `;
    if (!user) return false;
    const now = new Date();
    const claimed = await transaction.passwordReset.deleteMany({
      where: { userId: user.id, tokenHash, expiresAt: { gt: now } },
    });
    if (claimed.count !== 1) return false;

    await transaction.user.update({ where: { id: user.id }, data: { passwordHash, emailVerifiedAt: now, ...(user.registrationPending ? { isActive: true, registrationPending: false } : {}) } });
    await transaction.session.updateMany({
      where: { userId: user.id, revokedAt: null }, data: { revokedAt: now },
    });
    return true;
  });
}
