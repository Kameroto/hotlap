import { randomUUID } from "node:crypto";

import type {
  FastifyReply,
  FastifyRequest,
} from "fastify";

import { getOptionalUserId } from "../auth/optional-authenticate.js";
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../utils/api-error.js";

export const GUEST_CART_HEADER =
  "x-cart-token";

export type CartContext = {
  cartId: string;
  userId: string | null;
  guestCartToken: string | null;
};

function readGuestCartToken(
  request: FastifyRequest,
): string | null {
  const headerValue =
    request.headers[
      GUEST_CART_HEADER
    ];

  const token = Array.isArray(
    headerValue,
  )
    ? headerValue[0]
    : headerValue;

  if (
    typeof token !== "string" ||
    token.trim().length === 0
  ) {
    return null;
  }

  const normalizedToken =
    token.trim();

  if (
    normalizedToken.length < 16 ||
    normalizedToken.length > 200
  ) {
    throw new ApiError({
      statusCode: 400,
      code: "INVALID_CART_TOKEN",
      message:
        "The guest cart token is invalid.",
    });
  }

  return normalizedToken;
}

const firstCart = [{ createdAt: "asc" }, { id: "asc" }] as const;

export async function resolveUserCart(userId: string) {
  const query = { where: { userId }, orderBy: [...firstCart] };
  return await prisma.cart.findFirst(query) ?? prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
    return await tx.cart.findFirst(query) ?? tx.cart.create({ data: { userId } });
  });
}

export async function resolveCartContext(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<CartContext> {
  const userId =
    await getOptionalUserId(request);

  if (userId) {
    const cart = await resolveUserCart(userId);

    return {
      cartId: cart.id,
      userId,
      guestCartToken: null,
    };
  }

  const providedToken =
    readGuestCartToken(request);

  const guestCartToken =
    providedToken ?? randomUUID();

  const existingGuestCart =
    await prisma.cart.findUnique({
      where: {
        token: guestCartToken,
      },

      select: {
        id: true,
      },
    });

  if (!existingGuestCart) {
    await prisma.cart.createMany({ data: { token: guestCartToken }, skipDuplicates: true });
  }
  const cart = existingGuestCart ?? await prisma.cart.findUniqueOrThrow({ where: { token: guestCartToken }, select: { id: true } });

  reply.header(
    GUEST_CART_HEADER,
    guestCartToken,
  );

  return {
    cartId: cart.id,
    userId: null,
    guestCartToken,
  };
}