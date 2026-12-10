import type { OrderDetails, OrderReturnLine, OrderSummary, OrderSupportRequest, Shipment } from "@/types/order";
import { apiRequest } from "./client";

export const orderActionLabels = {
  CONFIRM: "Confirm order", START_PROCESSING: "Start processing", PACK: "Mark packed", DISPATCH: "Record dispatch",
  UPDATE_TRACKING: "Update tracking", OUT_FOR_DELIVERY: "Mark out for delivery", DELIVER: "Record delivery and COD collection",
  CANCEL: "Cancel order", APPROVE: "Approve request", REJECT: "Reject request", INSPECT: "Record receipt and inspection", RESOLVE: "Resolve return",
} as const;

export type OrderActionName = keyof typeof orderActionLabels;
export type AdminOrderAction = { updatedAt: string } & (
  | { action: "CONFIRM" | "START_PROCESSING" | "PACK" | "OUT_FOR_DELIVERY" }
  | ({ action: "DISPATCH" | "UPDATE_TRACKING" } & Shipment)
  | { action: "DELIVER"; collectionReference: string; collectedAmount: string }
  | { action: "CANCEL"; note: string }
  | { action: "APPROVE" | "REJECT" | "RESOLVE"; requestId: string; note: string }
  | { action: "INSPECT"; requestId: string; note: string; items: Pick<OrderReturnLine, "orderItemId" | "acceptedQuantity" | "restockQuantity">[] }
);

export type AdminOrder = Omit<OrderDetails, "supportRequests"> & {
  actions: OrderActionName[];
  codCollectionReference: string | null;
  cancellationNote: string | null;
  supportRequests: AdminSupportRequest[];
};

export type AdminSupportRequest = OrderSupportRequest & {
  actions: OrderActionName[];
  decisionNote: string | null;
  inspectionNote: string | null;
  resolutionNote: string | null;
};

type OrderList = {
  orders: (Pick<OrderSummary, "id" | "orderNumber" | "status" | "paymentStatus" | "paymentMethod" | "placedAt"> & {
    customerName: string;
    total: string;
    supportRequests: Pick<OrderSupportRequest, "kind" | "status">[];
  })[];
  pagination: { page: number; pageSize: number; totalItems: number; totalPages: number };
};

export function getAdminOrders(query: string, signal: AbortSignal) {
  return apiRequest<OrderList>(`/admin/orders?${query}`, { signal });
}

export function getAdminOrder(id: string, signal: AbortSignal) {
  return apiRequest<{ order: AdminOrder }>(`/admin/orders/${encodeURIComponent(id)}`, { signal });
}

export function submitAdminOrderAction(id: string, input: AdminOrderAction) {
  return apiRequest<{ id: string }>(`/admin/orders/${encodeURIComponent(id)}/actions`, {
    method: "POST", body: JSON.stringify(input),
  }, { retryAfterRefresh: false });
}
