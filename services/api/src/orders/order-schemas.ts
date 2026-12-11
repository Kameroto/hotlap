import { z } from "zod";
import { applyCouponBodySchema } from "../cart/cart-schemas.js";

export const directQuoteBodySchema = z.strictObject({
  variantId: z.uuid().optional(),
  productId: z.uuid("A valid product ID is required."),
  quantity: z.number().int().min(1).max(2_147_483_647),
  couponCode: applyCouponBodySchema.shape.code.optional(),
});

export const deliveryAddressSchema =
  z.object({
    recipientName: z
      .string()
      .trim()
      .min(
        2,
        "Enter the recipient name.",
      )
      .max(150),

    phone: z
      .string()
      .trim()
      .regex(
        /^[6-9]\d{9}$/,
        "Enter a valid 10-digit Indian mobile number.",
      ),

    addressLine1: z
      .string()
      .trim()
      .min(
        5,
        "Enter a complete delivery address.",
      )
      .max(250),

    addressLine2: z
      .string()
      .trim()
      .max(250)
      .nullable()
      .optional(),

    city: z
      .string()
      .trim()
      .min(2)
      .max(100),

    state: z
      .string()
      .trim()
      .min(2)
      .max(100),

    postalCode: z
      .string()
      .trim()
      .regex(
        /^[1-9]\d{5}$/,
        "Enter a valid 6-digit Indian PIN code.",
      ),

    country: z
      .string()
      .trim()
      .min(2)
      .max(100)
      .default("India"),
  });

export const createOrderBodySchema =
  z.object({
    cartQuoteToken: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    directPurchase: directQuoteBodySchema.extend({
      quoteToken: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    }).refine(
      ({ quantity, couponCode, quoteToken, variantId }) => Boolean(quoteToken || (quantity === 1 && !couponCode && !variantId)),
      "Review a current direct checkout quote before placing the order.",
    )
      .optional(),

    addressId: z
      .string()
      .uuid(
        "A valid saved address ID is required.",
      )
      .nullable()
      .optional(),

    deliveryAddress:
      deliveryAddressSchema
        .nullable()
        .optional(),

    shippingMethod: z.enum([
      "STANDARD",
      "EXPRESS",
    ]),

    paymentMethod: z.enum(["CASH_ON_DELIVERY", "ONLINE"]),

    notes: z
      .string()
      .trim()
      .max(
        500,
        "Order notes cannot exceed 500 characters.",
      )
      .nullable()
      .optional(),
  })
  .refine(value => !value.directPurchase || !value.cartQuoteToken, {
    message: "Use one checkout source.", path: ["cartQuoteToken"],
  })
  .refine(
    (value) =>
      Boolean(
        value.addressId ||
          value.deliveryAddress,
      ),
    {
      message:
        "Select a saved address or provide a delivery address.",
      path: ["deliveryAddress"],
    },
  );

export const orderIdParamsSchema =
  z.object({
    orderId: z
      .string()
      .trim()
      .min(
        1,
        "An order ID is required.",
      )
      .max(100),
  });

export type DeliveryAddress =
  z.infer<
    typeof deliveryAddressSchema
  >;

export type CreateOrderBody =
  z.infer<
    typeof createOrderBodySchema
  >;

export type OrderIdParams =
  z.infer<
    typeof orderIdParamsSchema
  >;

export const orderIdempotencyKeySchema = z.uuid().toLowerCase();
export type DirectQuoteBody = z.infer<typeof directQuoteBodySchema>;
