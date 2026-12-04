import type {
  FastifyPluginAsync,
  FastifyReply,
  FastifyRequest,
} from "fastify";

import {
  Prisma,
  UserRole,
} from "../generated/prisma/client.js";

import {
  loginBodySchema,
  registerBodySchema,
  recoveryRequestSchema,
  recoveryConfirmationSchema,
  type LoginBody,
  type RegisterBody,
} from "../auth/auth-schemas.js";

import type {
  AccessTokenPayload,
  AuthenticationResponse,
  PublicUser,
} from "../auth/auth-types.js";

import {
  hashPassword,
  verifyPassword,
} from "../auth/password.js";

import {
  createRefreshToken,
  getRefreshTokenExpiry,
  hashRefreshToken,
} from "../auth/refresh-token.js";

import {
  configuredResetDelivery, confirmPasswordReset, consumeAuthBudget, issuePasswordReset, resetRequestMessage,
  type PasswordResetDelivery,
} from "../auth/password-recovery.js";
import { authenticateRequest } from "../auth/authenticate.js";
import { env } from "../config/env.js";
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../utils/api-error.js";

const GENERIC_LOGIN_ERROR =
  "The email address or password is incorrect.";

// Use the same scrypt work for a missing account as for an existing account.
const DUMMY_PASSWORD_HASH = `scrypt$32768$8$1$${"0".repeat(32)}$${"0".repeat(128)}`;

export type AuthRouteOptions = { passwordResetDelivery?: PasswordResetDelivery };

function toPublicUser(user: {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  role: UserRole;
  emailVerifiedAt: Date | null;
  createdAt: Date;
}): PublicUser {
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    phone: user.phone,
    role: user.role,
    emailVerifiedAt:
      user.emailVerifiedAt?.toISOString() ??
      null,
    createdAt: user.createdAt.toISOString(),
  };
}

function getRequestMetadata(
  request: FastifyRequest,
): {
  userAgent: string | null;
  ipAddress: string;
} {
  const userAgentHeader =
    request.headers["user-agent"];

  return {
    userAgent:
      typeof userAgentHeader === "string"
        ? userAgentHeader.slice(0, 500)
        : null,

    ipAddress: request.ip,
  };
}

function setRefreshCookie(
  reply: FastifyReply,
  refreshToken: string,
  expiresAt: Date,
): void {
  reply.setCookie(
    env.REFRESH_COOKIE_NAME,
    refreshToken,
    {
      httpOnly: true,
      secure:
        env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/api/v1/auth",
      expires: expiresAt,
    },
  );
}

function clearRefreshCookie(
  reply: FastifyReply,
): void {
  reply.clearCookie(
    env.REFRESH_COOKIE_NAME,
    {
      httpOnly: true,
      secure:
        env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/api/v1/auth",
    },
  );
}

async function createSession({
  request,
  reply,
  user,
}: {
  request: FastifyRequest;
  reply: FastifyReply;
  user: {
    id: string;
    email: string;
    role: UserRole;
    passwordHash: string;
  };
}): Promise<string> {
  const refreshToken =
    createRefreshToken();

  const tokenHash =
    hashRefreshToken(refreshToken);

  const expiresAt =
    getRefreshTokenExpiry();

  const metadata =
    getRequestMetadata(request);

  const session = await prisma.$transaction(async transaction => {
    const [activeUser] = await transaction.$queryRaw<{ id: string }[]>`
      SELECT id FROM "users" WHERE id = ${user.id}
        AND "isActive" AND "passwordHash" = ${user.passwordHash} FOR UPDATE
    `;
    if (!activeUser) {
      throw new ApiError({ statusCode: 401, code: "INVALID_CREDENTIALS", message: GENERIC_LOGIN_ERROR });
    }
    return transaction.session.create({
      data: { userId: user.id, tokenHash, expiresAt, ...metadata },
    });
  });

  setRefreshCookie(
    reply,
    refreshToken,
    expiresAt,
  );

  const payload: AccessTokenPayload = {
    sub: user.id,
    sid: session.id,
    email: user.email,
    role: user.role,
  };

  return reply.jwtSign(payload, {
    expiresIn:
      env.ACCESS_TOKEN_EXPIRES_IN,
  });
}

export const authRoutes: FastifyPluginAsync<AuthRouteOptions> =
  async (app, { passwordResetDelivery = configuredResetDelivery() }) => {
    app.post("/password-reset/request", async (request, reply) => {
      const input = recoveryRequestSchema.safeParse(request.body);
      if (!input.success) {
        throw new ApiError({ statusCode: 400, code: "VALIDATION_ERROR", message: "Enter a valid email address." });
      }

      const allowed = await consumeAuthBudget("reset-request-ip", request.ip, 10) &&
        await consumeAuthBudget("reset-request-email", input.data.email, 3);
      if (allowed && passwordResetDelivery) {
        // Resolve account existence and delivery after sending the generic response.
        reply.raw.once("finish", () => {
          void issuePasswordReset(input.data.email, passwordResetDelivery).catch(() => {
            request.log.warn("Password reset delivery failed");
          });
        });
      }
      return reply.code(202).send({ message: resetRequestMessage });
    });

    app.post("/password-reset/confirm", async (request, reply) => {
      const input = recoveryConfirmationSchema.safeParse(request.body);
      const allowed = await consumeAuthBudget("reset-confirm-ip", request.ip, 20);
      if (!allowed) {
        throw new ApiError({ statusCode: 429, code: "AUTH_RATE_LIMITED", message: "Too many attempts. Try again later." });
      }
      if (!input.success || !await confirmPasswordReset(input.data.token, input.data.password)) {
        throw new ApiError({
          statusCode: 400, code: "INVALID_PASSWORD_RESET",
          message: "This reset link or password is invalid, or the link has expired. Request a new link if needed.",
        });
      }

      clearRefreshCookie(reply);
      return { message: "Password updated. Sign in with your new password." };
    });

    app.post<{
      Body: RegisterBody;
      Reply: AuthenticationResponse;
    }>(
      "/register",
      async (request, reply) => {
        const parsedBody =
          registerBodySchema.safeParse(
            request.body,
          );

        if (!parsedBody.success) {
          throw new ApiError({
            statusCode: 400,
            code: "VALIDATION_ERROR",
            message:
              "The registration information is invalid.",
            details:
              parsedBody.error.flatten()
                .fieldErrors,
          });
        }

        const {
          firstName,
          lastName,
          email,
          phone,
          password,
        } = parsedBody.data;

        if (!await consumeAuthBudget("register-ip", request.ip, 15)) {
          throw new ApiError({ statusCode: 429, code: "AUTH_RATE_LIMITED", message: "Too many attempts. Try again later." });
        }
        const passwordHash =
          await hashPassword(password);

        try {
          const user =
            await prisma.user.create({
              data: {
                firstName,
                lastName,
                email,
                phone,
                passwordHash,
                role: UserRole.CUSTOMER,
              },
            });

          const accessToken =
            await createSession({
              request,
              reply,
              user,
            });

          return reply.code(201).send({
            accessToken,
            user: toPublicUser(user),
          });
        } catch (error) {
          if (
            error instanceof
              Prisma.PrismaClientKnownRequestError &&
            error.code === "P2002"
          ) {
            throw new ApiError({
              statusCode: 409,
              code: "EMAIL_ALREADY_REGISTERED",
              message:
                "An account already exists for this email address.",
            });
          }

          throw error;
        }
      },
    );

    app.post<{
      Body: LoginBody;
      Reply: AuthenticationResponse;
    }>(
      "/login",
      async (request, reply) => {
        const parsedBody =
          loginBodySchema.safeParse(
            request.body,
          );

        if (!parsedBody.success) {
          throw new ApiError({
            statusCode: 400,
            code: "VALIDATION_ERROR",
            message:
              "The login information is invalid.",
            details:
              parsedBody.error.flatten()
                .fieldErrors,
          });
        }

        if (!await consumeAuthBudget("login-ip", request.ip, 40)) {
          throw new ApiError({ statusCode: 429, code: "AUTH_RATE_LIMITED", message: "Too many attempts. Try again later." });
        }
        const user =
          await prisma.user.findUnique({
            where: {
              email:
                parsedBody.data.email,
            },
          });

        const passwordIsValid = await verifyPassword(parsedBody.data.password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);
        if (!user || !user.isActive || !passwordIsValid) {
          throw new ApiError({
            statusCode: 401,
            code: "INVALID_CREDENTIALS",
            message:
              GENERIC_LOGIN_ERROR,
          });
        }

        const accessToken =
          await createSession({
            request,
            reply,
            user,
          });

        return {
          accessToken,
          user: toPublicUser(user),
        };
      },
    );

    app.post<{
      Reply: AuthenticationResponse;
    }>(
      "/refresh",
      async (request, reply) => {
        const refreshToken =
          request.cookies[
            env.REFRESH_COOKIE_NAME
          ];

        if (!refreshToken) {
          throw new ApiError({
            statusCode: 401,
            code:
              "REFRESH_TOKEN_REQUIRED",
            message:
              "A valid refresh session is required.",
          });
        }

        const currentTokenHash =
          hashRefreshToken(
            refreshToken,
          );

        const existingSession =
          await prisma.session.findUnique({
            where: {
              tokenHash:
                currentTokenHash,
            },

            include: {
              user: true,
            },
          });

        if (
          !existingSession ||
          existingSession.revokedAt ||
          existingSession.expiresAt <=
            new Date() ||
          !existingSession.user.isActive
        ) {
          throw new ApiError({
            statusCode: 401,
            code:
              "INVALID_REFRESH_SESSION",
            message:
              "The refresh session is invalid or has expired.",
          });
        }

        const newRefreshToken =
          createRefreshToken();

        const newTokenHash =
          hashRefreshToken(
            newRefreshToken,
          );

        const newExpiresAt =
          getRefreshTokenExpiry();

        const metadata =
          getRequestMetadata(request);

        const rotated = await prisma.session.updateMany({
          where: {
            id: existingSession.id, tokenHash: currentTokenHash, revokedAt: null,
            expiresAt: { gt: new Date() }, user: { isActive: true },
          },

          data: {
            tokenHash:
              newTokenHash,
            expiresAt:
              newExpiresAt,
            userAgent:
              metadata.userAgent,
            ipAddress:
              metadata.ipAddress,
          },
        });

        if (rotated.count !== 1) {
          throw new ApiError({
            statusCode: 401, code: "INVALID_REFRESH_SESSION",
            message: "The refresh session is invalid or has expired.",
          });
        }

        setRefreshCookie(
          reply,
          newRefreshToken,
          newExpiresAt,
        );

        const accessToken =
          await reply.jwtSign(
            {
              sub:
                existingSession.user.id,
              sid: existingSession.id,
              email:
                existingSession.user
                  .email,
              role:
                existingSession.user
                  .role,
            },
            {
              expiresIn:
                env.ACCESS_TOKEN_EXPIRES_IN,
            },
          );

        return {
          accessToken,
          user: toPublicUser(
            existingSession.user,
          ),
        };
      },
    );

    app.get(
      "/me",
      {
        preHandler:
          authenticateRequest,
      },
      async (request) => {
        const user =
          await prisma.user.findUnique({
            where: {
              id: request.user.sub,
            },
          });

        if (!user || !user.isActive) {
          throw new ApiError({
            statusCode: 404,
            code: "USER_NOT_FOUND",
            message:
              "The authenticated user no longer exists.",
          });
        }

        return {
          user: toPublicUser(user),
        };
      },
    );

    app.post(
      "/logout",
      async (request, reply) => {
        const refreshToken =
          request.cookies[
            env.REFRESH_COOKIE_NAME
          ];

        const owners: Prisma.SessionWhereInput[] = [];
        if (refreshToken) owners.push({ tokenHash: hashRefreshToken(refreshToken) });
        if (request.headers.authorization) {
          // A valid access token can revoke its own session even if its cookie rotated.
          const jwt = await request.jwtVerify<AccessTokenPayload>().catch(() => null);
          if (jwt && typeof jwt.sid === "string" && typeof jwt.sub === "string") {
            owners.push({ id: jwt.sid, userId: jwt.sub });
          }
        }
        if (owners.length) {
          await prisma.session.updateMany({
            where: { revokedAt: null, OR: owners }, data: { revokedAt: new Date() },
          });
        }

        clearRefreshCookie(reply);

        return {
          message:
            "You have been signed out.",
        };
      },
    );

    app.post(
      "/logout-all",
      {
        preHandler:
          authenticateRequest,
      },
      async (request, reply) => {
        await prisma.session.updateMany({
          where: {
            userId: request.user.sub,
            revokedAt: null,
          },

          data: {
            revokedAt: new Date(),
          },
        });

        clearRefreshCookie(reply);

        return {
          message:
            "All sessions have been signed out.",
        };
      },
    );
  };