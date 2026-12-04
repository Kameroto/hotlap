import type { FastifyReply, FastifyRequest } from "fastify";
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../utils/api-error.js";

export async function verifyActiveSession(request: FastifyRequest, code = "UNAUTHORIZED"): Promise<void> {
  const unauthorized = () => new ApiError({
    statusCode: 401, code, message: "A valid access session is required.",
  });
  try {
    await request.jwtVerify();
  } catch {
    throw unauthorized();
  }

  const { sid, sub } = request.user;
  if (typeof sid !== "string" || typeof sub !== "string") throw unauthorized();

  const session = await prisma.session.findFirst({
    where: { id: sid, userId: sub, revokedAt: null, expiresAt: { gt: new Date() }, user: { isActive: true } },
    select: { user: { select: { email: true, role: true } } },
  });
  if (!session) throw unauthorized();
  request.user = { sub, sid, ...session.user };
}

export async function authenticateRequest(request: FastifyRequest, _reply: FastifyReply): Promise<void> {
  await verifyActiveSession(request);
}
