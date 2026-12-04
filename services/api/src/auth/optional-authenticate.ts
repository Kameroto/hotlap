import type { FastifyRequest } from "fastify";

import { verifyActiveSession } from "./authenticate.js";
import { ApiError } from "../utils/api-error.js";

export async function getOptionalUserId(
  request: FastifyRequest,
): Promise<string | null> {
  const authorization =
    request.headers.authorization;

  if (!authorization) {
    return null;
  }

  if (
    !authorization.startsWith("Bearer ")
  ) {
    throw new ApiError({
      statusCode: 401,
      code: "INVALID_AUTHORIZATION_HEADER",
      message:
        "The authorization header is invalid.",
    });
  }

  await verifyActiveSession(request, "INVALID_ACCESS_TOKEN");
  return request.user.sub;
}
