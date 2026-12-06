import type { FastifyReply, FastifyRequest } from "fastify";
import { env } from "../config/env.js";

export function getRequestMetadata(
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

export function setRefreshCookie(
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
