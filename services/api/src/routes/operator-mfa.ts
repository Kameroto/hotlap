import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { z } from "zod";
import { audit, may, recentMfaCutoff } from "../admin/security.js";
import { loginBodySchema } from "../auth/auth-schemas.js";
import { verifyPassword } from "../auth/password.js";
import { verifyActiveSession } from "../auth/authenticate.js";
import { consumeAuthBudget } from "../auth/password-recovery.js";
import { createRefreshToken, getRefreshTokenExpiry, hashRefreshToken } from "../auth/refresh-token.js";
import { getRequestMetadata, setRefreshCookie } from "../auth/session-cookie.js";
import { env } from "../config/env.js";
import type { OperatorMfaPurpose, Prisma, UserRole } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../utils/api-error.js";

const challengeLifetime = 5 * 60 * 1000;
const rpId = new URL(env.WEB_ORIGIN).hostname;
const resource = "operator:passkeys";
const credentialIdSchema = z.string().min(1).max(1400).regex(/^[A-Za-z0-9_-]+$/);
const optionsSchema = z.discriminatedUnion("purpose", [
  z.strictObject({ purpose: z.literal("VERIFY") }),
  z.strictObject({ purpose: z.enum(["ENROLL", "RECOVER"]), password: loginBodySchema.shape.password }),
  z.strictObject({ purpose: z.literal("REPLACE"), credentialId: credentialIdSchema,
    password: loginBodySchema.shape.password }),
]);
const finishSchema = z.strictObject({
  challengeId: z.uuid(),
  credential: z.unknown(),
});
const credentialSchema = z.object({
  id: credentialIdSchema, rawId: credentialIdSchema, type: z.literal("public-key"),
  clientExtensionResults: z.object({}),
});
const base64url = z.string().min(1).regex(/^[A-Za-z0-9_-]+$/);
const assertionSchema = credentialSchema.extend({ response: z.object({
  clientDataJSON: base64url, authenticatorData: base64url, signature: base64url,
  userHandle: base64url.nullish(),
}) });
const attestationSchema = credentialSchema.extend({ response: z.object({
  clientDataJSON: base64url, attestationObject: base64url,
}) });
const actions = {
  VERIFY: "operator.mfa.verify",
  ENROLL: "operator.mfa.enroll",
  REPLACE: "operator.mfa.replace",
  RECOVER: "operator.mfa.recover",
} as const;

function denied() {
  return new ApiError({ statusCode: 403, code: "OPERATOR_MFA_DENIED", message: "Passkey verification or authorization failed." });
}

async function operator(request: FastifyRequest) {
  if (!await consumeAuthBudget("operator-mfa-ip", request.ip, 30)) {
    throw new ApiError({ statusCode: 429, code: "AUTH_RATE_LIMITED", message: "Too many attempts." });
  }
  const mfaAt = await verifyActiveSession(request);
  if (!may(request.user.role, "database.read")) throw denied();
  if (!await consumeAuthBudget("operator-mfa-user", request.user.sub, 20)) {
    throw new ApiError({ statusCode: 429, code: "AUTH_RATE_LIMITED", message: "Too many attempts." });
  }
  return mfaAt;
}

async function lockedOperator(tx: Prisma.TransactionClient, { sub, sid }: FastifyRequest["user"]) {
  const [user] = await tx.$queryRaw<{ role: UserRole; isActive: boolean }[]>`
    SELECT role, "isActive" FROM users WHERE id = ${sub} FOR UPDATE
  `;
  if (!user?.isActive || !may(user.role, "database.read")) throw denied();
  const [session] = await tx.$queryRaw<{ operatorMfaAt: Date | null }[]>`
    SELECT "operatorMfaAt" FROM sessions WHERE id = ${sid} AND "userId" = ${sub}
      AND "revokedAt" IS NULL AND "expiresAt" > CURRENT_TIMESTAMP FOR UPDATE
  `;
  if (!session) throw denied();
  return session.operatorMfaAt;
}

async function flow(tx: Prisma.TransactionClient, userId: string, mfaAt: Date | null,
  purpose: OperatorMfaPurpose, oldCredentialId?: string | null) {
  const credentials = await tx.operatorCredential.findMany({ where: { userId }, select: { id: true } });
  const recent = !!mfaAt && mfaAt > recentMfaCutoff();
  const needsGrant = purpose === "RECOVER" || (purpose === "ENROLL" && credentials.length === 0);
  if (needsGrant) {
    const grant = await tx.operatorMfaGrant.findFirst({ where: { userId, purpose, expiresAt: { gt: new Date() } } });
    if (!grant) throw denied();
  } else if (purpose === "VERIFY") {
    if (!credentials.length) throw denied();
  } else {
    if (!recent) throw denied();
    if (purpose === "REPLACE" && !credentials.some(credential => credential.id === oldCredentialId)) throw denied();
    if (purpose === "ENROLL" && credentials.length >= 5) throw denied();
  }
  return { credentials, needsGrant };
}

async function recordDenial(request: FastifyRequest, action: (typeof actions)[OperatorMfaPurpose] | "operator.mfa.status", error: unknown) {
  if (error instanceof ApiError && error.statusCode === 429) return;
  await audit(request, action, resource, error instanceof ApiError ? "DENIED" : "FAILED");
}

export const operatorMfaRoutes: FastifyPluginAsync = async app => {
  app.get("/", async request => {
    try {
      const mfaAt = await operator(request);
      const userId = request.user.sub;
      const [credentials, grant] = await Promise.all([
        prisma.operatorCredential.findMany({ where: { userId }, select: { id: true, createdAt: true }, orderBy: { createdAt: "asc" } }),
        prisma.operatorMfaGrant.findFirst({ where: { userId, expiresAt: { gt: new Date() } }, select: { purpose: true } }),
      ]);
      return { credentials, verified: !!mfaAt && mfaAt > recentMfaCutoff(), grant: grant?.purpose ?? null };
    } catch (error) {
      await recordDenial(request, "operator.mfa.status", error);
      throw error;
    }
  });

  app.post("/options", async request => {
    const input = optionsSchema.safeParse(request.body);
    const action = input.success ? actions[input.data.purpose] : "operator.mfa.status";
    try {
      await operator(request);
      if (!input.success) throw denied();
      const { sub, sid, email } = request.user;
      const { purpose } = input.data;
      if ("password" in input.data) {
        const current = await prisma.user.findUnique({ where: { id: sub }, select: { passwordHash: true } });
        if (!current || !await verifyPassword(input.data.password, current.passwordHash)) throw denied();
      }
      const credentialId = "credentialId" in input.data ? input.data.credentialId : null;
      return await prisma.$transaction(async tx => {
        const mfaAt = await lockedOperator(tx, request.user);
        const { credentials } = await flow(tx, sub, mfaAt, purpose, credentialId);
        const options = purpose === "VERIFY" ? await generateAuthenticationOptions({
          rpID: rpId, allowCredentials: credentials, userVerification: "required", timeout: challengeLifetime,
        }) : await generateRegistrationOptions({
          rpID: rpId, rpName: "HotLap Operators", userName: email, userID: new TextEncoder().encode(sub),
          attestationType: "none", excludeCredentials: credentials, timeout: challengeLifetime,
          authenticatorSelection: { userVerification: "required", residentKey: "preferred" },
        });
        // A new ceremony replaces any previous challenge for this session.
        await tx.operatorChallenge.deleteMany({ where: { sessionId: sid } });
        const record = await tx.operatorChallenge.create({ data: {
          sessionId: sid, purpose, credentialId, challenge: options.challenge,
          expiresAt: new Date(Date.now() + challengeLifetime),
        }, select: { id: true } });
        return { challengeId: record.id, options };
      });
    } catch (error) {
      await recordDenial(request, action, error);
      throw error;
    }
  });

  app.post("/finish", async (request, reply) => {
    const input = finishSchema.safeParse(request.body);
    let action: (typeof actions)[OperatorMfaPurpose] | "operator.mfa.status" = "operator.mfa.status";
    try {
      await operator(request);
      if (!input.success) throw denied();
      const { sub, sid } = request.user;
      const { challengeId, credential } = input.data;
      const where = { id: challengeId, sessionId: sid, expiresAt: { gt: new Date() } };
      const challenge = await prisma.operatorChallenge.findFirst({ where });
      if (!challenge) throw denied();
      action = actions[challenge.purpose];
      // Commit consumption before inspecting the credential. An invalid proof burns the challenge.
      if ((await prisma.operatorChallenge.deleteMany({ where: { ...where, expiresAt: { gt: new Date() } } })).count !== 1) throw denied();
      const expected = {
        expectedChallenge: challenge.challenge, expectedOrigin: env.WEB_ORIGIN,
        expectedRPID: rpId, requireUserVerification: true,
      };
      if (challenge.purpose === "VERIFY") {
        const assertion = assertionSchema.safeParse(credential);
        if (!assertion.success || assertion.data.id !== assertion.data.rawId) throw denied();
        const saved = await prisma.operatorCredential.findFirst({ where: { id: assertion.data.id, userId: sub } });
        if (!saved) throw denied();
        const { userHandle, ...proof } = assertion.data.response;
        if (userHandle && userHandle !== Buffer.from(sub).toString("base64url")) throw denied();
        const result = await verifyAuthenticationResponse({
          ...expected, response: { ...assertion.data, response: { ...proof, ...(userHandle ? { userHandle } : {}) } },
          credential: { id: saved.id, publicKey: saved.publicKey, counter: Number(saved.counter) },
        }).catch(() => { throw denied(); });
        if (!result.verified) throw denied();
        const token = createRefreshToken();
        const expiresAt = getRefreshTokenExpiry();
        await prisma.$transaction(async tx => {
          await lockedOperator(tx, request.user);
          const advanced = await tx.operatorCredential.updateMany({
            where: { id: saved.id, userId: sub, counter: saved.counter },
            data: { counter: BigInt(result.authenticationInfo.newCounter) },
          });
          if (advanced.count !== 1) throw denied();
          const now = new Date();
          // Rotate the session ID and refresh cookie so a pre-MFA bearer cannot inherit privilege.
          await tx.session.update({ where: { id: sid }, data: { revokedAt: now } });
          await tx.session.create({ data: {
            userId: sub, tokenHash: hashRefreshToken(token), expiresAt, operatorMfaAt: now,
            ...getRequestMetadata(request),
          } });
          await audit(request, "operator.mfa.verify", resource, "SUCCEEDED", tx);
        });
        setRefreshCookie(reply, token, expiresAt);
        return { verified: true };
      }

      const attestation = attestationSchema.safeParse(credential);
      if (!attestation.success || attestation.data.id !== attestation.data.rawId) throw denied();
      const result = await verifyRegistrationResponse({ ...expected, response: attestation.data })
        .catch(() => { throw denied(); });
      if (!result.verified || !result.registrationInfo) throw denied();
      const registered = result.registrationInfo.credential;
      await prisma.$transaction(async tx => {
        const mfaAt = await lockedOperator(tx, request.user);
        const { needsGrant } = await flow(tx, sub, mfaAt, challenge.purpose, challenge.credentialId);
        if (needsGrant && (await tx.operatorMfaGrant.deleteMany({ where: {
          userId: sub, purpose: challenge.purpose, expiresAt: { gt: new Date() },
        } })).count !== 1) throw denied();
        if (challenge.purpose === "RECOVER") await tx.operatorCredential.deleteMany({ where: { userId: sub } });
        if (challenge.purpose === "REPLACE" && challenge.credentialId) {
          await tx.operatorCredential.deleteMany({ where: { id: challenge.credentialId, userId: sub } });
        }
        const inserted = await tx.operatorCredential.createMany({ data: {
          id: registered.id, userId: sub, publicKey: registered.publicKey, counter: BigInt(registered.counter),
        }, skipDuplicates: true });
        if (inserted.count !== 1) throw denied();
        await tx.session.updateMany({ where: { userId: sub, revokedAt: null }, data: { revokedAt: new Date() } });
        await audit(request, action, resource, "SUCCEEDED", tx);
      });
      return { signInAgain: true };
    } catch (error) {
      await recordDenial(request, action, error);
      throw error;
    }
  });
};
