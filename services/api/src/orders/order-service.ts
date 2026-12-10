import { enqueueOrderEmail } from "../jobs/outbox.js";
import {
  randomUUID,
} from "node:crypto";

import {
  OrderStatus,
  PaymentStatus,
  ProductStatus,
  Prisma,
  ShippingMethod,
  type UserRole,
} from "../generated/prisma/client.js";

import {
  evaluateCoupon,
} from "../cart/cart-service.js";

import { prisma } from "../lib/prisma.js";
import { amountMinor, rupees } from "../payments/money.js";
import { paymentSummary } from "../payments/payment-summary.js";
import type { PaymentGateway } from "../payments/gateway.js";
import { ApiError } from "../utils/api-error.js";
import { customerOperations, operatorOperations, operationsRelations, orderNotFound } from "./order-operations.js";
import { hashOrderRequest, resolveOrderReplay } from "./order-request.js";

import type {
  CreateOrderBody,
  DeliveryAddress,
} from "./order-schemas.js";

const FREE_STANDARD_SHIPPING_THRESHOLD =
  5000;

const STANDARD_SHIPPING_COST = 199;
const EXPRESS_SHIPPING_COST = 499;

type StoredDeliveryAddress = {
  recipientName: string;
  phone: string;
  addressLine1: string;
  addressLine2: string | null;
  city: string;
  state: string;
  postalCode: string;
  country: string;
};

type OrderWithDetails =
  Prisma.OrderGetPayload<{
    include: {
      items: {
        include: {
          product: {
            include: {
              images: true;
            };
          };
        };
      };
      coupon: true;
    };
  }>;

function createOrderNumber(): string {
  return `HL-${randomUUID()
    .replaceAll("-", "")
    .slice(0, 8)
    .toUpperCase()}`;
}

function hasPrismaErrorCode(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === code
  );
}

function getShippingCostMinor(
  shippingMethod: ShippingMethod,
  subtotal: number,
): number {
  if (
    shippingMethod ===
    ShippingMethod.EXPRESS
  ) {
    return EXPRESS_SHIPPING_COST * 100;
  }

  return subtotal >=
    FREE_STANDARD_SHIPPING_THRESHOLD * 100
    ? 0
    : STANDARD_SHIPPING_COST * 100;
}

function normalizeDeliveryAddress(
  address: DeliveryAddress,
): StoredDeliveryAddress {
  return {
    recipientName:
      address.recipientName,

    phone:
      address.phone,

    addressLine1:
      address.addressLine1,

    addressLine2:
      address.addressLine2 ??
      null,

    city:
      address.city,

    state:
      address.state,

    postalCode:
      address.postalCode,

    country:
      address.country,
  };
}

function parseStoredDeliveryAddress(
  value: Prisma.JsonValue,
): StoredDeliveryAddress {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    throw new ApiError({
      statusCode: 500,
      code:
        "INVALID_ORDER_ADDRESS",
      message:
        "The stored order address is invalid.",
    });
  }

  const address =
    value as Record<
      string,
      Prisma.JsonValue
    >;

  function readRequiredString(
    key: keyof StoredDeliveryAddress,
  ): string {
    const field = address[key];

    if (typeof field !== "string") {
      throw new ApiError({
        statusCode: 500,
        code:
          "INVALID_ORDER_ADDRESS",
        message:
          "The stored order address is invalid.",
      });
    }

    return field;
  }

  const addressLine2Value =
    address.addressLine2;

  return {
    recipientName:
      readRequiredString(
        "recipientName",
      ),

    phone:
      readRequiredString("phone"),

    addressLine1:
      readRequiredString(
        "addressLine1",
      ),

    addressLine2:
      typeof addressLine2Value ===
      "string"
        ? addressLine2Value
        : null,

    city:
      readRequiredString("city"),

    state:
      readRequiredString("state"),

    postalCode:
      readRequiredString(
        "postalCode",
      ),

    country:
      readRequiredString(
        "country",
      ),
  };
}

function toOrderSummary(
  order: OrderWithDetails,
) {
  const totalQuantity =
    order.items.reduce(
      (total, item) =>
        total + item.quantity,
      0,
    );

  return {
    id: order.id,

    orderNumber:
      order.orderNumber,

    status:
      order.status,

    paymentStatus:
      order.paymentStatus,

    paymentMethod:
      order.paymentMethod,

    shippingMethod:
      order.shippingMethod,

    totalQuantity,

    total:
      order.total.toNumber(),

    placedAt:
      order.placedAt.toISOString(),

    updatedAt:
      order.updatedAt.toISOString(),

    items:
      order.items.map(
        (item) => ({
          id: item.id,

          productId:
            item.product?.status ===
            ProductStatus.ACTIVE
              ? item.productId
              : null,

          productName:
            item.productName,

          productSlug:
            item.productSlug,

          currentProductSlug:
            item.product?.status === ProductStatus.ACTIVE
              ? item.product.slug
              : null,

          sku:
            item.sku,

          quantity:
            item.quantity,

          unitPrice:
            item.unitPrice.toNumber(),

          lineTotal:
            item.lineTotal.toNumber(),

          productImageUrl:
            item.product?.images
              .sort(
                (first, second) => {
                  if (
                    first.isPrimary !==
                    second.isPrimary
                  ) {
                    return first.isPrimary
                      ? -1
                      : 1;
                  }

                  return (
                    first.sortOrder -
                    second.sortOrder
                  );
                },
              )[0]?.url ?? null,

          productImageAlt:
            item.product?.images
              .sort(
                (first, second) => {
                  if (
                    first.isPrimary !==
                    second.isPrimary
                  ) {
                    return first.isPrimary
                      ? -1
                      : 1;
                  }

                  return (
                    first.sortOrder -
                    second.sortOrder
                  );
                },
              )[0]?.alt ??
            item.productName,
        }),
      ),
  };
}

function toOrderDetails(
  order: OrderWithDetails,
) {
  return {
    ...toOrderSummary(order),

    customerEmail:
      order.customerEmail,

    customerPhone:
      order.customerPhone,

    customerName:
      order.customerName,

    deliveryAddress:
      parseStoredDeliveryAddress(
        order.deliveryAddress,
      ),

    subtotal:
      order.subtotal.toNumber(),

    discountAmount:
      order.discountAmount.toNumber(),

    shippingCost:
      order.shippingCost.toNumber(),

    taxAmount:
      order.taxAmount.toNumber(),

    total:
      order.total.toNumber(),

    coupon:
      order.coupon
        ? {
            code:
              order.coupon.code,

            name:
              order.coupon.name,
          }
        : null,

    notes:
      order.notes,

    placedAt:
      order.placedAt.toISOString(),

    confirmedAt:
      order.confirmedAt?.toISOString() ??
      null,

    shippedAt:
      order.shippedAt?.toISOString() ??
      null,

    deliveredAt:
      order.deliveredAt?.toISOString() ??
      null,

    cancelledAt:
      order.cancelledAt?.toISOString() ??
      null,

    createdAt:
      order.createdAt.toISOString(),

    updatedAt:
      order.updatedAt.toISOString(),
  };
}

async function getDeliveryAddress(transaction: Prisma.TransactionClient, {
  userId,
  addressId,
  deliveryAddress,
}: {
  userId: string;
  addressId:
    | string
    | null
    | undefined;
  deliveryAddress:
    | DeliveryAddress
    | null
    | undefined;
}): Promise<{
  addressId: string | null;
  address: StoredDeliveryAddress;
}> {
  if (addressId) {
    const savedAddress =
      await transaction.address.findFirst({
        where: {
          id: addressId,
          userId,
        },
      });

    if (!savedAddress) {
      throw new ApiError({
        statusCode: 404,
        code:
          "ADDRESS_NOT_FOUND",
        message:
          "The selected delivery address was not found.",
      });
    }

    return {
      addressId:
        savedAddress.id,

      address: {
        recipientName:
          savedAddress.recipientName,

        phone:
          savedAddress.phone,

        addressLine1:
          savedAddress.addressLine1,

        addressLine2:
          savedAddress.addressLine2,

        city:
          savedAddress.city,

        state:
          savedAddress.state,

        postalCode:
          savedAddress.postalCode,

        country:
          savedAddress.country,
      },
    };
  }

  if (!deliveryAddress) {
    throw new ApiError({
      statusCode: 400,
      code:
        "DELIVERY_ADDRESS_REQUIRED",
      message:
        "A delivery address is required.",
    });
  }

  return {
    addressId: null,

    address:
      normalizeDeliveryAddress(
        deliveryAddress,
      ),
  };
}

export async function createOrder({
  userId,
  information,
  idempotencyKey,
  gateway,
  correlationId,
}: {
  userId: string;
  information: CreateOrderBody;
  idempotencyKey: string;
  gateway?: PaymentGateway | undefined;
  correlationId?: string;
}) {
  const online = information.paymentMethod === "ONLINE";
  if (online && !gateway) throw new ApiError({
    statusCode: 409, code: "ONLINE_PAYMENT_UNAVAILABLE", message: "Online checkout is unavailable.",
  });
  const user =
    await prisma.user.findUnique({
      where: {
        id: userId,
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

  const requestHash = hashOrderRequest(information);
  const requestIdentity = { userId, key: idempotencyKey };
  const requestWhere = { userId_key: requestIdentity };
  const readReplay = async () => resolveOrderReplay(
    await prisma.orderRequest.findUnique({ where: requestWhere }),
    requestHash,
  );

  let orderId = await readReplay();
  if (!orderId) {
    try {
      orderId = await prisma.$transaction(async (transaction) => {
        // Claim before reading or changing inventory, coupons, or the cart.
        await transaction.orderRequest.create({
          data: { ...requestIdentity, requestHash },
        });

        const resolvedAddress = await getDeliveryAddress(transaction, {
          userId,
          addressId: information.addressId,
          deliveryAddress: information.deliveryAddress,
        });
        const order = information.directPurchase
          ? await createDirectOrder(transaction, user, information, information.directPurchase, resolvedAddress)
          : await createCartOrder(transaction, user, information, resolvedAddress);

        if (online && gateway) {
          const minor = amountMinor(order.total.toFixed(2));
          if (minor < 100) throw new ApiError({
            statusCode: 409, code: "ONLINE_PAYMENT_MINIMUM", message: "Online checkout requires a total of at least ₹1.",
          });
          await transaction.paymentIntent.create({ data: {
            orderId: order.id, provider: gateway.provider, mode: gateway.mode, createKey: randomUUID(),
            amountMinor: minor, expiresAt: new Date(Date.now() + 30 * 60_000),
          } });
          await transaction.adminAudit.createMany({ data: {
            actor: userId, action: "payment.reserve", resource: `order:${order.id}`,
            outcome: "SUCCEEDED", correlationId: correlationId ?? randomUUID(),
          } });
        } else {
          await enqueueOrderEmail(transaction, order.id, "ORDER_CONFIRMED");
        }
        await transaction.orderRequest.update({
          where: requestWhere,
          data: { orderId: order.id },
        });

        return order.id;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      const transactionConflict = hasPrismaErrorCode(error, "P2034");
      if (!transactionConflict && !hasPrismaErrorCode(error, "P2002")) throw error;

      // The failed transaction has rolled back. A concurrent winner's claim
      // and order are now both visible if it has committed.
      orderId = await readReplay();
      if (!orderId) {
        if (!transactionConflict) throw error;
        throw new ApiError({
          statusCode: 409,
          code: "CHECKOUT_RETRY_REQUIRED",
          message: "Checkout changed while placing your order. Review the details and try again.",
        });
      }
    }
  }

  return getOrderDetails({ userId, orderId });
}

type OrderCustomer = { id: string; email: string };
type ResolvedOrderAddress = Awaited<ReturnType<typeof getDeliveryAddress>>;

async function createDirectOrder(
  transaction: Prisma.TransactionClient,
  { id: userId, email }: OrderCustomer,
  information: CreateOrderBody,
  directPurchase: NonNullable<CreateOrderBody["directPurchase"]>,
  resolvedAddress: ResolvedOrderAddress,
) {
  const product =
    await transaction.product.findUnique({
      where: {
        id:
          directPurchase.productId,
      },
    });

  if (
    !product ||
    product.status !==
      ProductStatus.ACTIVE
  ) {
    throw new ApiError({
      statusCode: 409,
      code:
        "PRODUCT_UNAVAILABLE",
      message:
        "The selected product is no longer available.",
    });
  }

  if (
    product.stockQuantity <
    directPurchase.quantity
  ) {
    throw new ApiError({
      statusCode: 409,
      code:
        "INSUFFICIENT_STOCK",
      message:
        `${product.name} is currently unavailable.`,
    });
  }

  const subtotalMinor = amountMinor(product.price.toFixed(2)) * directPurchase.quantity;
  const shippingMinor = getShippingCostMinor(information.shippingMethod, subtotalMinor);
  const subtotal = rupees(subtotalMinor);
  const shippingCost = rupees(shippingMinor);
  const total = rupees(subtotalMinor + shippingMinor);
  const taxAmount = 0;

  const inventoryUpdate =
    await transaction.product.updateMany({
      where: {
        id: product.id,
        status:
          ProductStatus.ACTIVE,
        stockQuantity: {
          gte:
            directPurchase.quantity,
        },
      },

      data: {
        stockQuantity: {
          decrement:
            directPurchase.quantity,
        },
      },
    });

  if (
    inventoryUpdate.count !==
    1
  ) {
    throw new ApiError({
      statusCode: 409,
      code:
        "INSUFFICIENT_STOCK",
      message:
        `${product.name} is currently unavailable.`,
    });
  }

  return transaction.order.create({
    data: {
      orderNumber:
        createOrderNumber(),

      userId,

      addressId:
        resolvedAddress.addressId,

      couponId: null,

      status:
        information.paymentMethod === "ONLINE" ? OrderStatus.PENDING : OrderStatus.CONFIRMED,

      paymentStatus:
        PaymentStatus.PENDING,

      paymentMethod:
        information.paymentMethod,

      shippingMethod:
        information.shippingMethod,

      customerEmail:
        email,

      customerPhone:
        resolvedAddress.address
          .phone,

      customerName:
        resolvedAddress.address
          .recipientName,

      deliveryAddress:
        resolvedAddress.address,

      subtotal,
      discountAmount: 0,
      shippingCost,
      taxAmount,
      total,

      notes:
        information.notes ??
        null,

      confirmedAt: information.paymentMethod === "ONLINE" ? null : new Date(),

      items: {
        create: {
          productId:
            product.id,

          productName:
            product.name,

          productSlug:
            product.slug,

          sku:
            product.sku,

          quantity:
            directPurchase.quantity,

          unitPrice:
            product.price,

          lineTotal:
            subtotal,
        },
      },
    },
  });
}

async function createCartOrder(
  transaction: Prisma.TransactionClient,
  { id: userId, email }: OrderCustomer,
  information: CreateOrderBody,
  resolvedAddress: ResolvedOrderAddress,
) {
  const cartWithItems =
    await transaction.cart.findFirst({
      where: {
        userId,
      },

      orderBy: {
        createdAt: "asc",
      },

      include: {
        items: {
          include: {
            product: true,
          },
        },
      },
    });

  if (
    !cartWithItems ||
    cartWithItems.items.length === 0
  ) {
    throw new ApiError({
      statusCode: 400,
      code: "EMPTY_CART",
      message:
        "Add products before placing an order.",
    });
  }

  for (
    const cartItem of
    cartWithItems.items
  ) {
    if (
      cartItem.product.status !==
      ProductStatus.ACTIVE
    ) {
      throw new ApiError({
        statusCode: 409,
        code:
          "PRODUCT_UNAVAILABLE",
        message:
          `${cartItem.product.name} is no longer available.`,
      });
    }

    if (
      cartItem.quantity >
      cartItem.product
        .stockQuantity
    ) {
      throw new ApiError({
        statusCode: 409,
        code:
          "INSUFFICIENT_STOCK",
        message:
          `Only ${cartItem.product.stockQuantity} units of ${cartItem.product.name} are currently available.`,
      });
    }
  }

  let subtotalMinor = 0;
  const orderItems = cartWithItems.items.map(cartItem => {
    const lineMinor = amountMinor(cartItem.product.price.toFixed(2)) * cartItem.quantity;
    subtotalMinor += lineMinor;
    return {
      productId: cartItem.productId, productName: cartItem.product.name,
      productSlug: cartItem.product.slug, sku: cartItem.product.sku, quantity: cartItem.quantity,
      unitPrice: cartItem.product.price, lineTotal: rupees(lineMinor),
    };
  });
  const subtotal = rupees(subtotalMinor);

  const couponEvaluatedAt =
    new Date();

  const couponEvaluation =
    await evaluateCoupon(
      cartWithItems.appliedCouponCode,
      subtotalMinor / 100,
      transaction,
      couponEvaluatedAt,
    );

  if (
    cartWithItems.appliedCouponCode &&
    !couponEvaluation?.isValid
  ) {
    throw new ApiError({
      statusCode: 409,
      code:
        "CART_COUPON_INVALID",
      message:
        couponEvaluation?.message ??
        "The applied coupon is no longer valid. Review your cart before checkout.",
    });
  }

  const coupon =
    cartWithItems.appliedCouponCode
      ? await transaction.coupon.findUnique({
          where: {
            code:
              cartWithItems.appliedCouponCode,
          },
        })
      : null;

  if (
    cartWithItems.appliedCouponCode &&
    !coupon
  ) {
    throw new ApiError({
      statusCode: 409,
      code:
        "CART_COUPON_INVALID",
      message:
        "The applied coupon no longer exists. Review your cart before checkout.",
    });
  }

  const discountMinor = couponEvaluation?.isValid ? amountMinor(couponEvaluation.discountAmount) : 0;
  const shippingMinor = getShippingCostMinor(information.shippingMethod, subtotalMinor);
  const discountAmount = rupees(discountMinor);
  const shippingCost = rupees(shippingMinor);
  const taxAmount = 0;
  const total = rupees(subtotalMinor - discountMinor + shippingMinor);

  for (
    const cartItem of
    cartWithItems.items.toSorted((a, b) => a.productId.localeCompare(b.productId))
  ) {
    const inventoryUpdate =
      await transaction.product.updateMany({
        where: {
          id:
            cartItem.productId,

          status:
            ProductStatus.ACTIVE,

          stockQuantity: {
            gte:
              cartItem.quantity,
          },
        },

        data: {
          stockQuantity: {
            decrement:
              cartItem.quantity,
          },
        },
      });

    if (
      inventoryUpdate.count !==
      1
    ) {
      throw new ApiError({
        statusCode: 409,
        code:
          "INSUFFICIENT_STOCK",
        message:
          `${cartItem.product.name} is no longer available in the requested quantity.`,
      });
    }
  }

  if (coupon) {
    const couponUsageUpdate =
      await transaction.coupon.updateMany({
        where: {
          id: coupon.id,
          isActive: true,
          minimumSubtotal: {
            lte: subtotal,
          },
          ...(coupon.usageLimit ===
          null
            ? {}
            : {
                usageCount: {
                  lt:
                    coupon.usageLimit,
                },
              }),
          AND: [
            {
              OR: [
                {
                  startsAt:
                    null,
                },
                {
                  startsAt: {
                    lte:
                      couponEvaluatedAt,
                  },
                },
              ],
            },
            {
              OR: [
                {
                  expiresAt:
                    null,
                },
                {
                  expiresAt: {
                    gte:
                      couponEvaluatedAt,
                  },
                },
              ],
            },
          ],
        },

        data: {
          usageCount: {
            increment: 1,
          },
        },
      });

    if (
      couponUsageUpdate.count !==
      1
    ) {
      throw new ApiError({
        statusCode: 409,
        code:
          "CART_COUPON_INVALID",
        message:
          "The applied coupon is no longer valid. Review your cart before checkout.",
      });
    }
  }

  const order =
    await transaction.order.create({
      data: {
        orderNumber:
          createOrderNumber(),

        userId,

        addressId:
          resolvedAddress.addressId,

        couponId:
          coupon?.id ?? null,

        status:
          information.paymentMethod === "ONLINE" ? OrderStatus.PENDING : OrderStatus.CONFIRMED,

        paymentStatus: PaymentStatus.PENDING,

        paymentMethod:
          information.paymentMethod,

        shippingMethod:
          information.shippingMethod,

        customerEmail:
          email,

        customerPhone:
          resolvedAddress.address
            .phone,

        customerName:
          resolvedAddress.address
            .recipientName,

        deliveryAddress:
          resolvedAddress.address,

        subtotal:
          subtotal,

        discountAmount:
          discountAmount,

        shippingCost,

        taxAmount,

        total,

        notes:
          information.notes ??
          null,

        confirmedAt: information.paymentMethod === "ONLINE" ? null : new Date(),

        items: {
          create: orderItems,
        },
      },
    });

  await transaction.cartItem.deleteMany({
    where: {
      cartId:
        cartWithItems.id,
    },
  });

  await transaction.cart.update({
    where: {
      id:
        cartWithItems.id,
    },

    data: {
      appliedCouponCode:
        null,
    },
  });

  return order;
}

export async function getOrders(
  userId: string,
) {
  const orders =
    await prisma.order.findMany({
      where: {
        userId,
      },

      orderBy: {
        placedAt: "desc",
      },

      include: {
        items: {
          include: {
            product: {
              include: {
                images: true,
              },
            },
          },
        },

        coupon: true,
      },
    });

  return {
    orders:
      orders.map(
        toOrderSummary,
      ),

    totalOrders:
      orders.length,
  };
}

const operationalDetails = {
  items: { include: { product: { include: { images: true } } } },
  coupon: true,
  ...operationsRelations,
} as const satisfies Prisma.OrderInclude;

export async function getOrderDetails({ userId, orderId }: { userId: string; orderId: string }) {
  const order = await prisma.$transaction(tx => tx.order.findFirst({
    where: { userId, OR: [{ id: orderId }, { orderNumber: orderId }] },
    include: operationalDetails,
  }), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  if (!order) throw orderNotFound();
  return { order: { ...toOrderDetails(order), ...customerOperations(order), ...paymentSummary(order) } };
}

export async function getOperatorOrderDetails(orderId: string, role: UserRole) {
  const order = await prisma.$transaction(tx => tx.order.findUnique({ where: { id: orderId }, include: operationalDetails }),
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  if (!order) throw orderNotFound();
  return { order: { ...toOrderDetails(order), ...operatorOperations(order, role), ...paymentSummary(order, role) } };
}
