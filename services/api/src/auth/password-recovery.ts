import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { accessTokenSecret } from "../config/env.js";
import type { BackgroundJob, Prisma } from "../generated/prisma/client.js";
import { enqueueEncryptedJob, linkLifetimeMs } from "../jobs/outbox.js";
import { prisma } from "../lib/prisma.js";
import type { RegisterBody } from "./auth-schemas.js";
import { hashPassword } from "./password.js";

export const resetRequestMessage =
  "If an eligible account exists, password reset instructions will be sent.";

export async function consumeAuthBudget(scope: string, value: string, limit: number): Promise<boolean> {
  const key = createHmac("sha256", accessTokenSecret())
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

export async function issuePasswordReset(transaction: Prisma.TransactionClient,
  email: string, job: BackgroundJob, key: Buffer, registration?: RegisterBody): Promise<void> {
  if (registration) {
    await transaction.$executeRaw`
      INSERT INTO users (id, email, "firstName", "lastName", phone, "passwordHash", "isActive",
        "registrationPending", "updatedAt")
      VALUES (${randomUUID()}, ${registration.email}, ${registration.firstName}, ${registration.lastName},
        ${registration.phone}, 'pending-email-verification', false, true, statement_timestamp() AT TIME ZONE 'UTC')
      ON CONFLICT DO NOTHING
    `;
  }
  const [user] = await transaction.$queryRaw<{
    id: string; email: string; registrationPending: boolean; recoveryWatermark: Date | null;
  }[]>`
    SELECT id, email, "registrationPending", "recoveryWatermark" FROM "users" WHERE email = ${email}
      AND role = 'CUSTOMER' AND ("isActive" OR "registrationPending") FOR UPDATE
  `;
  if (!user || (registration && !user.registrationPending) ||
      (user.recoveryWatermark && user.recoveryWatermark >= job.createdAt)) return;

  const token = randomBytes(32).toString("base64url");
  const tokenHash = hashResetToken(token);
  const expiresAt = new Date(Date.now() + linkLifetimeMs);
  await transaction.user.updateMany({ where: { id: user.id }, data: { recoveryWatermark: job.createdAt } });
  await transaction.passwordReset.upsert({
    where: { userId: user.id },
    create: { userId: user.id, tokenHash, expiresAt },
    update: { tokenHash, expiresAt },
  });
  await enqueueEncryptedJob(transaction, key, user.registrationPending ? "REGISTER_LINK" : "RESET_LINK",
    `recovery-link:${job.id}`, { userId: user.id, recipient: user.email, token }, expiresAt);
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

    await transaction.user.update({ where: { id: user.id }, data: { passwordHash, recoveryWatermark: now, emailVerifiedAt: now, ...(user.registrationPending ? { isActive: true, registrationPending: false } : {}) } });
    await transaction.session.updateMany({
      where: { userId: user.id, revokedAt: null }, data: { revokedAt: now },
    });
    return true;
  });
}
