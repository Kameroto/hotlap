import { audit } from "../admin/security.js";
import type { PaymentOptions } from "./payments.js";
import { prisma } from "../lib/prisma.js";
import { customerRequest, orderResource, parseOrderOperation } from "../orders/order-operation-schemas.js";
import { knownOperationError, requestOrderSupport } from "../orders/order-operations.js";
import type {
  FastifyPluginAsync,
} from "fastify";

import {
  authenticateRequest,
} from "../auth/authenticate.js";

import {
  createOrderBodySchema,
  directQuoteBodySchema,
  orderIdParamsSchema,
  orderIdempotencyKeySchema,
  type CreateOrderBody,
  type OrderIdParams,
} from "../orders/order-schemas.js";

import {
  createOrder,
  getDirectCheckoutQuote,
  getOrderDetails,
  getOrders,
} from "../orders/order-service.js";

import {
  ApiError,
} from "../utils/api-error.js";

export const orderRoutes: FastifyPluginAsync<PaymentOptions> =
  async (app, { gateway, onlineEnabled }) => {
    app.addHook(
      "preHandler",
      authenticateRequest,
    );

    app.get(
      "/orders",
      async (request) => {
        return getOrders(
          request.user.sub,
        );
      },
    );

    app.get<{
      Params: OrderIdParams;
    }>(
      "/orders/:orderId",
      async (request) => {
        const parsedParams =
          orderIdParamsSchema.safeParse(
            request.params,
          );

        if (!parsedParams.success) {
          throw new ApiError({
            statusCode: 400,
            code:
              "INVALID_ORDER_ID",
            message:
              "The order ID is invalid.",
          });
        }

        return getOrderDetails({
          userId:
            request.user.sub,

          orderId:
            parsedParams.data.orderId,
        });
      },
    );

    app.post("/orders/:orderId/requests", async (request, reply) => {
      const { orderId } = parseOrderOperation(orderResource, request.params);
      const input = parseOrderOperation(customerRequest, request.body);
      try {
        const submitted = await prisma.$transaction(async tx => {
          const record = await requestOrderSupport(tx, orderId, request.user.sub, input);
          await audit(request, "order.request.create", `order:${orderId}/request:${record.id}`, "SUCCEEDED", tx);
          return record;
        });
        return reply.code(201).send(submitted);
      } catch (error) {
        throw knownOperationError(error);
      }
    });

    app.post("/orders/direct-quote", async (request, reply) => {
      const parsed = directQuoteBodySchema.safeParse(request.body);
      if (!parsed.success) {
        throw new ApiError({
          statusCode: 400,
          code: "INVALID_DIRECT_QUOTE",
          message: "The direct checkout details are invalid.",
        });
      }
      reply.header("Cache-Control", "no-store");
      return getDirectCheckoutQuote(parsed.data);
    });

    app.post<{
      Body: CreateOrderBody;
    }>(
      "/orders",
      async (request, reply) => {
        const parsedBody =
          createOrderBodySchema.safeParse(
            request.body,
          );

        if (!parsedBody.success) {
          throw new ApiError({
            statusCode: 400,
            code:
              "INVALID_ORDER_INFORMATION",
            message:
              "The checkout information is invalid.",

            details:
              parsedBody.error.flatten()
                .fieldErrors,
          });
        }

        const key = orderIdempotencyKeySchema.safeParse(
          request.headers["idempotency-key"],
        );
        if (!key.success) {
          throw new ApiError({
            statusCode: 400,
            code: "INVALID_IDEMPOTENCY_KEY",
            message: "Provide a UUID Idempotency-Key header.",
          });
        }

        const order =
          await createOrder({
            idempotencyKey: key.data,
            gateway: onlineEnabled ? gateway : undefined,
            correlationId: request.id,
            userId:
              request.user.sub,

            information:
              parsedBody.data,
          });

        return reply
          .code(201)
          .send(order);
      },
    );
  };
