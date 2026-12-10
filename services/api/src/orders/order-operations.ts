import { randomUUID } from "node:crypto";
import { enqueueOrderEmail } from "../jobs/outbox.js";
import { may, type Permission } from "../admin/security.js";
import { Prisma, type OrderSupportKind, type UserRole } from "../generated/prisma/client.js";
import { ApiError } from "../utils/api-error.js";
import type { CustomerRequest, OperatorAction } from "./order-operation-schemas.js";

const maxStock = 2_147_483_647;
const returnWindow = 14 * 24 * 60 * 60 * 1000;

export const operationsRelations = {
  shipment: true,
  paymentIntent: true,
  refunds: { orderBy: { createdAt: "asc" } },
  supportRequests: { orderBy: { kind: "asc" }, include: { lines: { orderBy: { orderItemId: "asc" } } } },
} as const satisfies Prisma.OrderInclude;

const operationRelations = { ...operationsRelations, items: true } as const;
type OperationalOrder = Prisma.OrderGetPayload<{ include: typeof operationRelations }>;
type SupportRequest = OperationalOrder["supportRequests"][number];
type Tx = Prisma.TransactionClient;
type Action = OperatorAction["action"];
type StockLine = { id: string; productId: string | null; quantity: number };
type Actor = { id: string; correlationId: string };

const actionPermissions = {
  CONFIRM: "order.fulfill", START_PROCESSING: "order.fulfill", PACK: "order.fulfill", DISPATCH: "order.fulfill",
  UPDATE_TRACKING: "order.fulfill", OUT_FOR_DELIVERY: "order.fulfill", DELIVER: "order.fulfill", DELIVER_PREPAID: "order.fulfill", CANCEL: "order.cancel",
  APPROVE: "order.review", REJECT: "order.review", INSPECT: "order.inspect", RESOLVE: "order.resolve",
} satisfies Record<Action, Permission>;

export function orderActionPermission(action: unknown): Permission {
  return typeof action === "string" && Object.hasOwn(actionPermissions, action)
    ? actionPermissions[action as Action] : "order.fulfill";
}

export const orderNotFound = () => new ApiError({ statusCode: 404, code: "ORDER_NOT_FOUND", message: "The requested order was not found." });
export const operationConflict = (message: string) => new ApiError({ statusCode: 409, code: "ORDER_OPERATION_CONFLICT", message });
const unavailable = () => operationConflict("This action is unavailable for the current order or request status.");

export function knownOperationError(error: unknown) {
  if (error instanceof Prisma.PrismaClientKnownRequestError &&
      (error.code === "P2034" || ["40001", "40P01"].includes(String(error.meta?.code)))) {
    return operationConflict("The order or stock changed concurrently. Reload before trying again.");
  }
  return error;
}

function canCancel(order: OperationalOrder) {
  const eligible = (order.paymentMethod === "CASH_ON_DELIVERY" && order.paymentStatus === "PENDING") ||
    (order.paymentMethod === "ONLINE" && order.paymentIntent?.status === "CAPTURED" &&
      !order.paymentIntent.reviewReason && order.paymentStatus === "REFUNDED");
  return eligible && !order.shipment && !order.shippedAt &&
    ["PENDING", "CONFIRMED", "PROCESSING", "PACKED"].includes(order.status);
}

function canRequestReturn(order: OperationalOrder, now: Date) {
  const delivered = order.deliveredAt?.getTime();
  const eligible = order.paymentMethod === "CASH_ON_DELIVERY"
    ? ["PENDING", "PAID", "PARTIALLY_REFUNDED", "REFUNDED"].includes(order.paymentStatus)
    : order.paymentMethod === "ONLINE" && ["PAID", "PARTIALLY_REFUNDED", "REFUNDED"].includes(order.paymentStatus);
  return eligible &&
    order.status === "DELIVERED" && delivered !== undefined && delivered <= now.getTime() &&
    now.getTime() - delivered <= returnWindow && order.items.some(line => line.quantity > 0);
}

function availableRequests(order: OperationalOrder, now: Date): OrderSupportKind[] {
  const kinds: OrderSupportKind[] = [];
  const submitted = order.supportRequests.map(request => request.kind);
  if (order.paymentMethod === "CASH_ON_DELIVERY" && canCancel(order) && !submitted.includes("CANCELLATION")) kinds.push("CANCELLATION");
  if (canRequestReturn(order, now) && !submitted.includes("RETURN")) kinds.push("RETURN");
  return kinds;
}

function orderActions(order: OperationalOrder): Action[] {
  const cod = order.paymentMethod === "CASH_ON_DELIVERY";
  const online = order.paymentMethod === "ONLINE" && order.paymentIntent?.status === "CAPTURED" &&
    !order.paymentIntent.reviewReason;
  if (!cod && !online) return [];
  const canPrepare = cod ? ["PAID", "PENDING"].includes(order.paymentStatus) :
    ["PAID", "PARTIALLY_REFUNDED"].includes(order.paymentStatus) &&
      !order.refunds.some(refund => refund.status === "REQUESTED" || refund.status === "PENDING");
  if (order.supportRequests.some(request => request.kind === "CANCELLATION" && request.status === "REQUESTED")) return [];
  const actions: Action[] = [];
  if (canPrepare && !order.shipment && !order.shippedAt) {
    if (order.status === "PENDING") actions.push("CONFIRM");
    if (order.status === "CONFIRMED") actions.push("START_PROCESSING");
    if (order.status === "PROCESSING") actions.push("PACK");
    if (order.status === "PACKED") actions.push("DISPATCH");
  }
  if (canCancel(order)) actions.push("CANCEL");
  if (["SHIPPED", "OUT_FOR_DELIVERY"].includes(order.status) && (!cod || canPrepare)) {
    actions.push("UPDATE_TRACKING");
    if (order.shipment && order.status === "SHIPPED") actions.push("OUT_FOR_DELIVERY");
    if (order.shipment) actions.push(cod ? "DELIVER" : "DELIVER_PREPAID");
  }
  return actions;
}

function requestActions(order: OperationalOrder, request: SupportRequest): Action[] {
  switch (request.status) {
    case "REQUESTED":
      return request.kind === "RETURN" || canCancel(order) ? ["APPROVE", "REJECT"] : ["REJECT"];
    case "APPROVED": return request.kind === "RETURN" ? ["INSPECT"] : [];
    case "INSPECTED": return ["RESOLVE"];
    default: return [];
  }
}

export function customerOperations(order: OperationalOrder) {
  return {
    packedAt: order.packedAt,
    shipment: order.shipment && { carrier: order.shipment.carrier, trackingReference: order.shipment.trackingReference },
    availableRequests: availableRequests(order, new Date()),
    supportRequests: order.supportRequests.map(request => ({
      id: request.id, kind: request.kind, status: request.status, reason: request.reason,
      createdAt: request.createdAt, updatedAt: request.updatedAt,
      lines: request.lines.map(({ orderItemId, quantity, acceptedQuantity, restockQuantity }) => ({
        orderItemId, quantity, acceptedQuantity, restockQuantity,
      })),
      refundPending: ["PAID", "PARTIALLY_REFUNDED"].includes(order.paymentStatus) && request.status === "RESOLVED" &&
        request.lines.some(line => (line.acceptedQuantity ?? 0) > 0),
    })),
  };
}

export function operatorOperations(order: OperationalOrder, role: UserRole) {
  const allowed = (actions: Action[]) => actions.filter(action => may(role, actionPermissions[action]));
  const customerView = customerOperations(order);
  return {
    ...customerView,
    codCollectionReference: order.codCollectionReference,
    cancellationNote: order.cancellationNote,
    actions: allowed(orderActions(order)),
    supportRequests: customerView.supportRequests.map((view, index) => {
      const record = order.supportRequests[index]!;
      return { ...view, decisionNote: record.decisionNote, inspectionNote: record.inspectionNote,
        resolutionNote: record.resolutionNote, actions: allowed(requestActions(order, record)) };
    }),
  };
}

async function lockOrder(tx: Tx, id: string, updatedAt: Date, userId?: string) {
  const owner = userId === undefined ? Prisma.empty : Prisma.sql`AND "userId" = ${userId}`;
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM orders WHERE id = ${id} ${owner} FOR UPDATE`;
  if (!rows.length) throw orderNotFound();
  const order = await tx.order.findUniqueOrThrow({ where: { id }, include: operationRelations });
  if (order.updatedAt.getTime() !== updatedAt.getTime()) {
    throw operationConflict("The order changed. Reload it before trying again.");
  }
  return order;
}

async function updateOrder(tx: Tx, order: OperationalOrder, now: Date, data: Prisma.OrderUpdateInput = {}) {
  const updatedAt = new Date(Math.max(now.getTime(), order.updatedAt.getTime() + 1));
  await tx.order.update({ where: { id: order.id }, data: { ...data, updatedAt }, select: { id: true } });
}

export async function requestOrderSupport(tx: Tx, orderId: string, userId: string, input: CustomerRequest) {
  const order = await lockOrder(tx, orderId, input.updatedAt, userId);
  const now = new Date();
  if (!availableRequests(order, now).includes(input.kind)) throw unavailable();
  if (input.kind === "RETURN") {
    const purchased = new Map(order.items.map(line => [line.id, line.quantity]));
    if (input.items.some(line => line.quantity > (purchased.get(line.orderItemId) ?? 0))) {
      throw operationConflict("Choose quantities from this order that do not exceed the purchased quantities.");
    }
  }
  const id = randomUUID();
  await tx.$executeRaw`
    INSERT INTO order_support_requests (id, "orderId", "requesterId", kind, reason, "updatedAt")
    VALUES (${id}, ${orderId}, ${userId}, ${input.kind}::"OrderSupportKind", ${input.reason}, ${now})
  `;
  if (input.kind === "RETURN") {
    await tx.orderReturnLine.createMany({ data: input.items.map(line => ({ ...line, requestId: id })) });
  }
  await updateOrder(tx, order, now);
  return { id };
}

async function restoreStock(tx: Tx, lines: StockLine[], kind: OrderSupportKind, actor: Actor) {
  // Shared product rows are acquired in a consistent order across restorations.
  for (const line of lines.toSorted((a, b) => (a.productId ?? "").localeCompare(b.productId ?? "") || a.id.localeCompare(b.id))) {
    if (!line.productId || line.quantity <= 0) continue;
    const [updated] = await tx.$queryRaw<{ stockQuantity: number }[]>`
      UPDATE products SET "stockQuantity" = "stockQuantity" + ${line.quantity}::integer,
        "updatedAt" = GREATEST(CURRENT_TIMESTAMP, "updatedAt" + interval '1 millisecond')
      WHERE id = ${line.productId} AND "stockQuantity" <= ${maxStock - line.quantity}
      RETURNING "stockQuantity"
    `;
    if (!updated) throw operationConflict("The stock restoration exceeds the supported inventory range.");
    await tx.orderStockRestoration.createMany({ data: { orderItemId: line.id, productId: line.productId, kind,
      quantity: line.quantity, previous: updated.stockQuantity - line.quantity, resulting: updated.stockQuantity,
      actor: actor.id, correlationId: actor.correlationId } });
  }
}

async function cancelOrder(tx: Tx, order: OperationalOrder, actor: Actor, now: Date, note: string) {
  await restoreStock(tx, order.items, "CANCELLATION", actor);
  await updateOrder(tx, order, now, { status: "CANCELLED", cancelledAt: now, cancellationNote: note });
  await enqueueOrderEmail(tx, order.id, "ORDER_CANCELLED");
}

async function updateSupportRequest(tx: Tx, order: OperationalOrder, input: Extract<OperatorAction, { requestId: string }>, actor: Actor, now: Date) {
  const request = order.supportRequests.find(item => item.id === input.requestId);
  if (!request || !requestActions(order, request).includes(input.action)) throw unavailable();
  let change: Prisma.OrderSupportRequestUpdateInput;
  switch (input.action) {
    case "APPROVE":
      change = { status: "APPROVED", decisionNote: input.note };
      if (request.kind === "CANCELLATION") await cancelOrder(tx, order, actor, now, input.note);
      break;
    case "REJECT":
      change = { status: "REJECTED", decisionNote: input.note };
      break;
    case "INSPECT": {
      const proposed = new Map(input.items.map(line => [line.orderItemId, line]));
      const products = new Map(order.items.map(line => [line.id, line.productId]));
      if (request.lines.length !== proposed.size || request.lines.some(line => {
        const inspection = proposed.get(line.orderItemId);
        return !inspection || inspection.acceptedQuantity > line.quantity ||
          inspection.restockQuantity > inspection.acceptedQuantity || (inspection.restockQuantity > 0 && !products.get(line.orderItemId));
      })) throw operationConflict("Inspect each requested line. Restock quantities must be accepted and linked to a product.");
      for (const { orderItemId, acceptedQuantity, restockQuantity } of input.items) {
        await tx.orderReturnLine.update({ where: { requestId_orderItemId: { requestId: request.id, orderItemId } },
          data: { acceptedQuantity, restockQuantity } });
      }
      change = { status: "INSPECTED", inspectionNote: input.note };
      break;
    }
    case "RESOLVE": {
      const restock = new Map(request.lines.map(line => [line.orderItemId, line.restockQuantity ?? 0]));
      const eligible = order.items.flatMap(line => {
        const quantity = restock.get(line.id) ?? 0;
        if (quantity === 0) return [];
        if (!line.productId) throw operationConflict("An inspected product is no longer available for restocking.");
        return [{ ...line, quantity }];
      });
      await restoreStock(tx, eligible, "RETURN", actor);
      change = { status: "RESOLVED", resolutionNote: input.note };
      break;
    }
  }
  await tx.orderSupportRequest.update({ where: { id: request.id }, data: change, select: { id: true } });
  if (input.action !== "APPROVE" || request.kind !== "CANCELLATION") await updateOrder(tx, order, now);
  if (request.kind === "RETURN") {
    const decisions = { APPROVE: "RETURN_APPROVED", REJECT: "RETURN_REJECTED", INSPECT: null, RESOLVE: "RETURN_RESOLVED" } as const;
    const kind = decisions[input.action];
    if (kind) await enqueueOrderEmail(tx, order.id, kind, request.id);
  }
}

export async function performOrderAction(tx: Tx, id: string, input: OperatorAction, actor: Actor) {
  const order = await lockOrder(tx, id, input.updatedAt);
  const now = new Date();
  if ("requestId" in input) {
    await updateSupportRequest(tx, order, input, actor, now);
    return;
  }
  if (!orderActions(order).includes(input.action)) throw unavailable();
  switch (input.action) {
    case "CONFIRM":
      await updateOrder(tx, order, now, { status: "CONFIRMED", confirmedAt: now });
      return enqueueOrderEmail(tx, id, "ORDER_CONFIRMED");
    case "START_PROCESSING": return updateOrder(tx, order, now, { status: "PROCESSING" });
    case "PACK": return updateOrder(tx, order, now, { status: "PACKED", packedAt: now });
    case "DISPATCH":
    case "UPDATE_TRACKING": {
      const tracking = { carrier: input.carrier, trackingReference: input.trackingReference };
      await tx.shipment.upsert({ where: { orderId: id }, create: { orderId: id, ...tracking }, update: tracking });
      if (input.action === "UPDATE_TRACKING") return updateOrder(tx, order, now);
      await updateOrder(tx, order, now, { status: "SHIPPED", shippedAt: now });
      return enqueueOrderEmail(tx, id, "ORDER_DISPATCHED");
    }
    case "OUT_FOR_DELIVERY": return updateOrder(tx, order, now, { status: "OUT_FOR_DELIVERY" });
    case "DELIVER_PREPAID":
      await updateOrder(tx, order, now, { status: "DELIVERED", deliveredAt: now });
      return enqueueOrderEmail(tx, id, "ORDER_DELIVERED");
    case "DELIVER":
      if (!order.total.equals(input.collectedAmount)) throw operationConflict("The collected amount must match the order total.");
      await updateOrder(tx, order, now, { status: "DELIVERED", deliveredAt: now,
        paymentStatus: "PAID", codCollectionReference: input.collectionReference });
      return enqueueOrderEmail(tx, id, "ORDER_DELIVERED");
    case "CANCEL": return cancelOrder(tx, order, actor, now, input.note);
  }
}
