"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { catalogueError, isCatalogueAccessError } from "@/lib/api/admin-catalogue";
import { getAdminOrder, getAdminOrders, type AdminOrder } from "@/lib/api/admin-orders";
import { formatCurrency } from "@/lib/format-currency";
import { formatOrderDate, getOrderStatusLabel, getPaymentStatusLabel, orderSupportLabels, orderSupportStatusLabels } from "@/lib/orders";
import type { OrderStatus, PaymentStatus } from "@/types/order";
import { fieldClass, panelClass } from "./AdminCatalogueEditors";
import AdminOrderDetails from "./AdminOrderDetails";

const statuses: OrderStatus[] = ["PENDING", "CONFIRMED", "PROCESSING", "PACKED", "SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED", "REFUNDED"];
const paymentStatuses: PaymentStatus[] = ["PENDING", "AUTHORIZED", "PAID", "FAILED", "REFUNDED", "PARTIALLY_REFUNDED"];
const filterNames = ["search", "status", "paymentStatus", "requestKind", "requestStatus", "paymentAttention"];

type OrderList = Awaited<ReturnType<typeof getAdminOrders>>;

export default function AdminOrders({ onAccessError }: { onAccessError: () => void }) {
  const [filters, setFilters] = useState(new URLSearchParams());
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const [list, setList] = useState<OrderList>();
  const [selectedId, setSelectedId] = useState<string>();
  const [details, setDetails] = useState<AdminOrder>();
  const [listError, setListError] = useState("");
  const [detailError, setDetailError] = useState("");
  const [notice, setNotice] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams(filters);
    query.set("page", String(page));
    void getAdminOrders(query.toString(), controller.signal).then(result => {
      if (!controller.signal.aborted) { setList(result); setListError(""); }
    }, error => {
      if (controller.signal.aborted) return;
      if (isCatalogueAccessError(error)) onAccessError();
      else setListError(catalogueError(error));
    });
    return () => controller.abort();
  }, [filters, page, version, onAccessError]);

  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    void getAdminOrder(selectedId, controller.signal).then(({ order }) => {
      if (!controller.signal.aborted) { setDetails(order); setDetailError(""); }
    }, error => {
      if (controller.signal.aborted) return;
      if (isCatalogueAccessError(error)) onAccessError();
      else setDetailError(catalogueError(error));
    });
    return () => controller.abort();
  }, [selectedId, version, onAccessError]);

  useEffect(() => { if (selectedId) panel.current?.focus(); }, [selectedId]);

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const query = new URLSearchParams();
    for (const name of filterNames) {
      const value = String(fields.get(name) ?? "").trim();
      if (value) query.set(name, value);
    }
    setListError("");
    setFilters(query);
    setPage(1);
  }

  function reload() { setVersion(value => value + 1); }
  function updated() { setNotice("Order updated."); reload(); }
  const pagination = list?.pagination;
  const order = details?.id === selectedId ? details : undefined;

  return <div className={`grid min-w-0 items-start gap-5 ${selectedId ? "xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]" : ""}`}>
    <section className={panelClass} aria-labelledby="admin-orders-title">
      <h2 id="admin-orders-title" className="text-xl font-semibold">Orders</h2>
      <form onSubmit={search} className="space-y-3">
        <label className="block space-y-1 text-sm">Search orders<input name="search" type="search" maxLength={120} placeholder="Order number, name or email" className={fieldClass} /></label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm">Order status<select name="status" className={fieldClass}><option value="">Any status</option>
            {statuses.map(status => <option key={status} value={status}>{getOrderStatusLabel(status)}</option>)}
          </select></label>
          <label className="text-sm">Payment status<select name="paymentStatus" className={fieldClass}><option value="">Any payment status</option>
            {paymentStatuses.map(status => <option key={status} value={status}>{getPaymentStatusLabel(status, "CARD")}</option>)}
          </select></label>
          <label className="text-sm">Request type<select name="requestKind" className={fieldClass}><option value="">Any request type</option>
            {Object.entries(orderSupportLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <label className="text-sm">Request status<select name="requestStatus" className={fieldClass}><option value="">Any request status</option>
            {Object.entries(orderSupportStatusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input name="paymentAttention" value="true" type="checkbox" /> Payments that need review
        </label>
        <Button type="submit" variant="outline" className="min-h-11">Apply order filters</Button>
      </form>
      {listError && <p role="alert">{listError} <button type="button" className="min-h-11 underline" onClick={reload}>Reload orders</button></p>}
      {!list && !listError && <p role="status">Loading orders…</p>}
      {pagination && <p role="status" className="text-sm text-muted-foreground">{pagination.totalItems} orders</p>}
      {list?.orders.length ? <ul className="divide-y border-y">
        {list.orders.map(item => <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <p className="font-semibold">{item.orderNumber}</p>
            <p className="text-sm">{item.customerName} · {getOrderStatusLabel(item.status)} · {formatCurrency(Number(item.total))}</p>
            <p className="text-sm text-muted-foreground">{formatOrderDate(item.placedAt)} · {getPaymentStatusLabel(item.paymentStatus, item.paymentMethod, item.status)}</p>
            {item.paymentAttention && <p className="text-sm">Payment review required</p>}
            {item.supportRequests.map(request => <p key={request.kind} className="text-sm">{orderSupportLabels[request.kind]} · {orderSupportStatusLabels[request.status]}</p>)}
          </div>
          <Button type="button" variant="outline" className="min-h-11" aria-label={`Open order ${item.orderNumber}`} onClick={event => {
            opener.current = event.currentTarget; setSelectedId(item.id); setNotice(""); setDetailError("");
          }}>Open order</Button>
        </li>)}
      </ul> : list && <p>No orders match these filters.</p>}
      {pagination && (pagination.totalPages > 1 || pagination.page > 1) && <div className="flex flex-wrap items-center gap-2" aria-label="Order pages">
        <Button type="button" variant="outline" className="min-h-11" disabled={pagination.page <= 1} onClick={() => setPage(pagination.page - 1)}>Previous</Button>
        <span className="text-sm">Page {pagination.page} of {Math.max(1, pagination.totalPages)}</span>
        <Button type="button" variant="outline" className="min-h-11" disabled={pagination.page >= pagination.totalPages} onClick={() => setPage(pagination.page + 1)}>Next</Button>
      </div>}
    </section>
    {selectedId && <div ref={panel} role="region" aria-label="Selected order" tabIndex={-1} className="min-w-0 scroll-mt-24 space-y-3">
      <Button variant="outline" type="button" className="min-h-11" onClick={() => { opener.current?.focus(); setSelectedId(undefined); }}>Close order</Button>
      {notice && <p role="status">{notice}</p>}
      {detailError && <p role="alert">{detailError} <button type="button" className="min-h-11 underline" onClick={reload}>Reload order</button></p>}
      {!order && !detailError && <p role="status">Loading order…</p>}
      {order && <AdminOrderDetails key={`${order.id}/${order.updatedAt}`} order={order} onUpdated={updated} onReload={reload} onAccessError={onAccessError} />}
    </div>}
  </div>;
}
