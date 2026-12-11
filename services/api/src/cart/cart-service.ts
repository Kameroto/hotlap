import { createHash } from "node:crypto";
import {
  DiscountType,
  type Prisma,
} from "../generated/prisma/client.js";

import { prisma } from "../lib/prisma.js";
import { amountMinor } from "../payments/money.js";
import { toProductResponse } from "../products/product-response.js";
import { getPurchaseProduct, resolveOffer } from "../products/product-variants.js";
import { resolveUserCart } from "./cart-context.js";
import { ApiError } from "../utils/api-error.js";

export type CartCouponResponse = {
  code: string;
  name: string;
  description: string | null;
  isValid: boolean;
  discountAmount: number;
  message: string;
};

export type CartResponse = {
  id: string;

  items: Array<{
    id: string;
    variantId: string | null;
    quantity: number;
    lineTotal: number;
    isPurchasable: boolean;
    product: ReturnType<
      typeof toProductResponse
    >;
  }>;

  totalQuantity: number;
  subtotal: number;
  checkoutQuoteToken?: string | undefined;
  discountAmount: number;
  totalBeforeShipping: number;

  coupon:
    | CartCouponResponse
    | null;

  updatedAt: string;
};

export function cartCheckoutQuoteToken(
  cartId: string,
  lines: { productId: string; variantId: string | null; quantity: number; unitPriceMinor: number }[],
  coupon: CartCouponResponse | null,
) {
  if (!lines.some(line => line.variantId)) return undefined;
  const items = lines.map(line => [line.productId, line.variantId, line.quantity, line.unitPriceMinor]).sort();
  return createHash("sha256").update(JSON.stringify([
    cartId, items, coupon?.code ?? null, coupon?.isValid ?? null, coupon?.discountAmount ?? 0,
  ])).digest("hex");
}

function roundCurrency(
  value: number,
): number {
  return (
    Math.round(
      (value +
        Number.EPSILON) *
        100,
    ) / 100
  );
}

type CouponDatabase = Pick<
  Prisma.TransactionClient,
  "coupon"
>;

export async function evaluateCoupon(
  couponCode: string | null,
  subtotal: number,
  database: CouponDatabase = prisma,
  evaluatedAt: Date = new Date(),
): Promise<CartCouponResponse | null> {
  if (!couponCode) {
    return null;
  }

  const coupon =
    await database.coupon.findUnique({
      where: {
        code: couponCode,
      },
    });

  if (!coupon) {
    return {
      code: couponCode,
      name: couponCode,
      description: null,
      isValid: false,
      discountAmount: 0,
      message:
        "This coupon no longer exists.",
    };
  }

  if (!coupon.isActive) {
    return {
      code: coupon.code,
      name: coupon.name,
      description:
        coupon.description,
      isValid: false,
      discountAmount: 0,
      message:
        "This coupon is inactive.",
    };
  }

  if (
    coupon.startsAt &&
    coupon.startsAt > evaluatedAt
  ) {
    return {
      code: coupon.code,
      name: coupon.name,
      description:
        coupon.description,
      isValid: false,
      discountAmount: 0,
      message:
        "This coupon is not active yet.",
    };
  }

  if (
    coupon.expiresAt &&
    coupon.expiresAt < evaluatedAt
  ) {
    return {
      code: coupon.code,
      name: coupon.name,
      description:
        coupon.description,
      isValid: false,
      discountAmount: 0,
      message:
        "This coupon has expired.",
    };
  }

  if (
    coupon.usageLimit !== null &&
    coupon.usageCount >=
      coupon.usageLimit
  ) {
    return {
      code: coupon.code,
      name: coupon.name,
      description:
        coupon.description,
      isValid: false,
      discountAmount: 0,
      message:
        "This coupon has reached its usage limit.",
    };
  }

  const minimumSubtotal =
    coupon.minimumSubtotal.toNumber();

  if (subtotal < minimumSubtotal) {
    const amountRequired =
      roundCurrency(
        minimumSubtotal - subtotal,
      );

    return {
      code: coupon.code,
      name: coupon.name,
      description:
        coupon.description,
      isValid: false,
      discountAmount: 0,
      message: `Add ₹${amountRequired.toLocaleString(
        "en-IN",
      )} more to use this coupon.`,
    };
  }

  const subtotalMinor = amountMinor(subtotal);
  const discountValue = amountMinor(coupon.discountValue.toFixed(2));
  // The percentage has two decimal places, so it is stored in basis points.
  const discountMinor = coupon.discountType === DiscountType.PERCENTAGE
    ? Number((BigInt(subtotalMinor) * BigInt(discountValue) + 5000n) / 10000n)
    : discountValue;
  const maximumMinor = coupon.maximumDiscount === null
    ? subtotalMinor : amountMinor(coupon.maximumDiscount.toFixed(2));
  const discountAmount = Math.min(subtotalMinor, maximumMinor, discountMinor) / 100;

  return {
    code: coupon.code,
    name: coupon.name,
    description:
      coupon.description,
    isValid: true,
    discountAmount,
    message:
      "Coupon applied successfully.",
  };
}

export async function getCartResponse(
  cartId: string,
): Promise<CartResponse> {
  const cart =
    await prisma.cart.findUnique({
      where: {
        id: cartId,
      },

      include: {
        items: {
          orderBy: {
            createdAt: "asc",
          },

          include: {
            variant: true,
            product: {
              include: {
                category: true,

                images: {
                  orderBy: [
                    {
                      isPrimary: "desc",
                    },
                    {
                      sortOrder: "asc",
                    },
                  ],
                },
              },
            },
          },
        },
      },
    });

  if (!cart) {
    throw new ApiError({
      statusCode: 404,
      code: "CART_NOT_FOUND",
      message:
        "The requested cart was not found.",
    });
  }

  const items = cart.items.map(
    (item) => {
      const offer = resolveOffer(item.product, item.variant);
      return {
        id: item.id,
        variantId: item.variantId,
        quantity: item.quantity,
        isPurchasable: offer.available && offer.stockQuantity > 0,
        lineTotal: roundCurrency(offer.price.toNumber() * item.quantity),
        product: toProductResponse({ ...item.product, variants: item.variant ? [item.variant] : [] },
          { variantId: item.variantId, allVariants: true }),
      };
    },
  );

  const totalQuantity =
    items.reduce(
      (total, item) =>
        total + item.quantity,
      0,
    );

  const subtotal = roundCurrency(
    items.reduce(
      (total, item) =>
        total + item.lineTotal,
      0,
    ),
  );

  const coupon =
    await evaluateCoupon(
      cart.appliedCouponCode,
      subtotal,
    );

  const discountAmount =
    coupon?.isValid
      ? coupon.discountAmount
      : 0;

  return {
    id: cart.id,
    items,
    totalQuantity,
    subtotal,
    discountAmount,

    totalBeforeShipping:
      roundCurrency(
        Math.max(
          subtotal -
            discountAmount,
          0,
        ),
      ),

    coupon,
    checkoutQuoteToken: cartCheckoutQuoteToken(cart.id, items.map(item => ({
      productId: item.product.id, variantId: item.variantId, quantity: item.quantity,
      unitPriceMinor: amountMinor(item.product.price),
    })), coupon),
    updatedAt:
      cart.updatedAt.toISOString(),
  };
}

type CartLineIdentity = { cartId: string; productId: string; variantId?: string | undefined };

function lineFilter({ cartId, productId, variantId }: CartLineIdentity) {
  return { cartId, productId, variantId: variantId ?? null };
}

async function lockCart(tx: Prisma.TransactionClient, cartId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM carts WHERE id = ${cartId} FOR UPDATE`;
  return rows.length > 0;
}

function checkQuantity(quantity: number, available: number) {
  if (quantity > available || quantity > 99) {
    throw new ApiError({
      statusCode: 409, code: "INSUFFICIENT_STOCK",
      message: `Only ${Math.min(available, 99)} units can be added to your cart.`,
    });
  }
}

export async function addCartItem(input: CartLineIdentity & { quantity: number }): Promise<CartResponse> {
  await prisma.$transaction(async tx => {
    if (!await lockCart(tx, input.cartId)) throw new ApiError({
      statusCode: 404, code: "CART_NOT_FOUND", message: "The requested cart was not found.",
    });
    const offer = await getPurchaseProduct(tx, input.productId, input.variantId);
    if (!offer.stockQuantity) throw new ApiError({
      statusCode: 409, code: "PRODUCT_OUT_OF_STOCK", message: "This product is currently out of stock.",
    });
    const where = lineFilter(input);
    const existing = await tx.cartItem.findFirst({ where });
    const quantity = (existing?.quantity ?? 0) + input.quantity;
    checkQuantity(quantity, offer.stockQuantity);
    if (existing) await tx.cartItem.update({ where: { id: existing.id }, data: { quantity } });
    else await tx.cartItem.create({ data: { ...where, quantity } });
  });
  return getCartResponse(input.cartId);
}

export async function updateCartItem(input: CartLineIdentity & { quantity: number }): Promise<CartResponse> {
  await prisma.$transaction(async tx => {
    await lockCart(tx, input.cartId);
    const offer = await getPurchaseProduct(tx, input.productId, input.variantId);
    checkQuantity(input.quantity, offer.stockQuantity);
    const updated = await tx.cartItem.updateMany({ where: lineFilter(input), data: { quantity: input.quantity } });
    if (!updated.count) throw new ApiError({
      statusCode: 404, code: "CART_ITEM_NOT_FOUND", message: "The product is not in this cart.",
    });
  });
  return getCartResponse(input.cartId);
}

export async function removeCartItem(input: CartLineIdentity): Promise<CartResponse> {
  await prisma.$transaction(async tx => {
    await lockCart(tx, input.cartId);
    await tx.cartItem.deleteMany({ where: lineFilter(input) });
  });
  return getCartResponse(input.cartId);
}

export async function applyCartCoupon({
  cartId,
  code,
}: {
  cartId: string;
  code: string;
}): Promise<CartResponse> {
  const currentCart =
    await getCartResponse(cartId);

  if (
    currentCart.items.length === 0
  ) {
    throw new ApiError({
      statusCode: 400,
      code: "EMPTY_CART",
      message:
        "Add products before applying a coupon.",
    });
  }

  const coupon =
    await evaluateCoupon(
      code,
      currentCart.subtotal,
    );

  if (!coupon || !coupon.isValid) {
    throw new ApiError({
      statusCode: 400,
      code: "INVALID_COUPON",
      message:
        coupon?.message ??
        "This coupon is invalid.",
    });
  }

  await prisma.cart.update({
    where: {
      id: cartId,
    },

    data: {
      appliedCouponCode: code,
    },
  });

  return getCartResponse(cartId);
}

export async function removeCartCoupon(
  cartId: string,
): Promise<CartResponse> {
  await prisma.cart.update({
    where: {
      id: cartId,
    },

    data: {
      appliedCouponCode: null,
    },
  });

  return getCartResponse(cartId);
}

export async function mergeGuestCart({
  userId,
  guestCartToken,
}: {
  userId: string;
  guestCartToken: string;
}): Promise<CartResponse> {
  const resolvedUserCart = await resolveUserCart(userId);

  await prisma.$transaction(async tx => {
    await lockCart(tx, resolvedUserCart.id);
    const guest = await tx.cart.findUnique({ where: { token: guestCartToken }, select: { id: true, userId: true } });
    if (!guest || guest.userId !== null || !await lockCart(tx, guest.id)) {
      throw new ApiError({ statusCode: 404, code: "GUEST_CART_NOT_FOUND", message: "The guest cart was not found." });
    }
    const guestCart = await tx.cart.findUniqueOrThrow({
      where: { id: guest.id }, include: { items: { include: { product: true, variant: true } } },
    });

    for (const item of guestCart.items) {
      const offer = resolveOffer(item.product, item.variant);
      if (!offer.available || !offer.stockQuantity) continue;
      const where = { cartId: resolvedUserCart.id, productId: item.productId, variantId: item.variantId };
      const existing = await tx.cartItem.findFirst({ where });
      const quantity = Math.min((existing?.quantity ?? 0) + item.quantity, offer.stockQuantity, 99);
      if (existing) await tx.cartItem.update({ where: { id: existing.id }, data: { quantity } });
      else await tx.cartItem.create({ data: { ...where, quantity } });
    }

    if (guestCart.appliedCouponCode) await tx.cart.updateMany({
      where: { id: resolvedUserCart.id, appliedCouponCode: null },
      data: { appliedCouponCode: guestCart.appliedCouponCode },
    });
    await tx.cart.delete({ where: { id: guestCart.id } });
  });
  return getCartResponse(resolvedUserCart.id);
}
