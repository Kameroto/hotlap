import { z } from "zod";
import { OrderStatus, OrderSupportKind, OrderSupportStatus, PaymentStatus } from "../generated/prisma/client.js";
import { ApiError } from "../utils/api-error.js";

const id = z.uuid();
const revision = z.iso.datetime({ precision: 3 }).transform(value => new Date(value));
const quantity = z.number().int().min(0).max(2_147_483_647);
const text = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{Cc}]+$/u, "Enter a single line of text.");
const note = text(500);
const tracking = { carrier: text(80), trackingReference: text(120) };
const requestLine = z.strictObject({ orderItemId: id, quantity: quantity.min(1) });
const inspectionLine = z.strictObject({ orderItemId: id, acceptedQuantity: quantity, restockQuantity: quantity });
const uniqueLines = (lines: { orderItemId: string }[]) => new Set(lines.map(line => line.orderItemId)).size === lines.length;
const requestLines = z.array(requestLine).min(1).max(500).refine(uniqueLines, "Use each order line once.");
const inspectionLines = z.array(inspectionLine).min(1).max(500).refine(uniqueLines, "Use each order line once.");

export const orderResource = z.strictObject({ orderId: id });
export const orderListQuery = z.strictObject({
  search: z.string().trim().max(120).optional(), status: z.enum(OrderStatus).optional(),
  paymentStatus: z.enum(PaymentStatus).optional(),
  paymentAttention: z.literal("true").optional(), requestKind: z.enum(OrderSupportKind).optional(),
  requestStatus: z.enum(OrderSupportStatus).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(40).default(20),
});

export const customerRequest = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("CANCELLATION"), reason: note, updatedAt: revision }),
  z.strictObject({ kind: z.literal("RETURN"), reason: note, updatedAt: revision, items: requestLines }),
]);

const action = <Name extends string>(name: Name) => ({ action: z.literal(name), updatedAt: revision });
const requestAction = <Name extends string>(name: Name) => ({ ...action(name), requestId: id, note });
export const operatorAction = z.discriminatedUnion("action", [
  z.strictObject(action("CONFIRM")),
  z.strictObject(action("START_PROCESSING")),
  z.strictObject(action("PACK")),
  z.strictObject({ ...action("DISPATCH"), ...tracking }),
  z.strictObject({ ...action("UPDATE_TRACKING"), ...tracking }),
  z.strictObject(action("OUT_FOR_DELIVERY")),
  z.strictObject(action("DELIVER_PREPAID")),
  z.strictObject({ ...action("DELIVER"), collectionReference: text(120),
    collectedAmount: z.string().trim().regex(/^\d{1,10}(?:\.\d{1,2})?$/, "Enter the exact amount collected.") }),
  z.strictObject({ ...action("CANCEL"), note }),
  z.strictObject(requestAction("APPROVE")),
  z.strictObject(requestAction("REJECT")),
  z.strictObject({ ...requestAction("INSPECT"), items: inspectionLines }),
  z.strictObject(requestAction("RESOLVE")),
]);

export type OperatorAction = z.output<typeof operatorAction>;
export type CustomerRequest = z.output<typeof customerRequest>;

export function parseOrderOperation<Schema extends z.ZodType>(schema: Schema, input: unknown): z.output<Schema> {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  throw new ApiError({ statusCode: 400, code: "INVALID_ORDER_OPERATION", message: "Check the order form values.",
    details: parsed.error.issues.map(({ path, message }) => ({ field: path.join("."), message })) });
}
