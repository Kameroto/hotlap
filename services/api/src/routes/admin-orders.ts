import type { FastifyPluginAsync } from "fastify";
import { audit, authorizeAdmin, verifyMutationAuthority } from "../admin/security.js";
import { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import { operatorAction, orderListQuery, orderResource, parseOrderOperation } from "../orders/order-operation-schemas.js";
import { knownOperationError, orderActionPermission, performOrderAction } from "../orders/order-operations.js";
import { getOperatorOrderDetails } from "../orders/order-service.js";
import { ApiError } from "../utils/api-error.js";

export const adminOrderRoutes: FastifyPluginAsync = async app => {
  app.get("/orders", async request => {
    await authorizeAdmin(request, "order.read", "orders");
    const { search, status, paymentStatus, paymentAttention, requestKind, requestStatus, page, pageSize } = parseOrderOperation(orderListQuery, request.query);
    const where: Prisma.OrderWhereInput = {
      ...(status && { status }), ...(paymentStatus && { paymentStatus }),
      ...(paymentAttention && { AND: [{ OR: [
        { paymentIntent: { reviewReason: { not: null } } },
        { paymentIntent: { status: "LATE_CAPTURE" }, paymentStatus: { not: "REFUNDED" } },
      ] }] }),
      ...((requestKind || requestStatus) && { supportRequests: { some: {
        ...(requestKind && { kind: requestKind }), ...(requestStatus && { status: requestStatus }),
      } } }),
    };
    if (search) {
      const contains = { contains: search.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" } as const;
      where.OR = [{ orderNumber: contains }, { customerName: contains }, { customerEmail: contains }];
    }
    const [orders, totalItems] = await prisma.$transaction([
      prisma.order.findMany({ where, orderBy: [{ placedAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize, take: pageSize,
        select: { id: true, orderNumber: true, customerName: true, status: true, paymentStatus: true,
          paymentIntent: { select: { status: true, reviewReason: true } },
          paymentMethod: true, total: true, placedAt: true,
          supportRequests: { select: { kind: true, status: true } } },
      }),
      prisma.order.count({ where }),
    ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    return { orders: orders.map(({ paymentIntent, ...order }) => ({
      ...order, paymentAttention: !!paymentIntent?.reviewReason ||
        (paymentIntent?.status === "LATE_CAPTURE" && order.paymentStatus !== "REFUNDED"),
    })), pagination: { page, pageSize, totalItems, totalPages: Math.ceil(totalItems / pageSize) } };
  });

  app.get("/orders/:orderId", async request => {
    await authorizeAdmin(request, "order.read", "order");
    const { orderId } = parseOrderOperation(orderResource, request.params);
    return getOperatorOrderDetails(orderId, request.user.role);
  });

  app.post("/orders/:orderId/actions", async request => {
    const body = request.body;
    const permission = orderActionPermission(body && typeof body === "object" && "action" in body ? body.action : undefined);
    const params = orderResource.safeParse(request.params);
    let resource = params.success ? `order:${params.data.orderId}` : "order";
    await authorizeAdmin(request, permission, resource);
    try {
      const { orderId } = parseOrderOperation(orderResource, request.params);
      const input = parseOrderOperation(operatorAction, body);
      resource += `/${input.action.toLowerCase()}`;
      if ("requestId" in input) resource += `/request:${input.requestId}`;
      await prisma.$transaction(async tx => {
        await verifyMutationAuthority(tx, request, permission);
        await performOrderAction(tx, orderId, input, { id: request.user.sub, correlationId: request.id });
        await audit(request, permission, resource, "SUCCEEDED", tx);
      });
      return { id: orderId };
    } catch (error) {
      const failure = knownOperationError(error);
      await audit(request, permission, resource, failure instanceof ApiError ? "DENIED" : "FAILED");
      throw failure;
    }
  });
};
