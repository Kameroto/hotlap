"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { ApiClientError } from "@/lib/api/client";
import { createOrderSupportRequest } from "@/lib/api/orders";
import { getOrderStatusLabel, orderSupportLabels, orderSupportStatusLabels } from "@/lib/orders";
import type { CreateOrderSupportRequest, OrderDetails, OrderSupportKind } from "@/types/order";

const field = "min-h-11 w-full min-w-0 rounded-lg border border-border bg-background px-3 py-2";

export default function CustomerOrderSupport({ order, onReload }: { order: OrderDetails; onReload: () => void }) {
  const [kind, setKind] = useState<OrderSupportKind>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sending = useRef(false);
  const reason = useRef<HTMLTextAreaElement>(null);
  const available = order.availableRequests ?? [];
  const requests = order.supportRequests ?? [];

  useEffect(() => { if (kind) reason.current?.focus(); }, [kind]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!kind || sending.current) return;
    const fields = new FormData(event.currentTarget);
    const details = { updatedAt: order.updatedAt, reason: String(fields.get("reason") ?? "").trim() };
    if (!details.reason) { setError("Enter a reason for your request."); return; }
    const items = order.items.map(item => ({ orderItemId: item.id, quantity: Number(fields.get(item.id)) })).filter(item => item.quantity > 0);
    if (kind === "RETURN" && !items.length) { setError("Choose at least one item to return."); return; }
    const request: CreateOrderSupportRequest = kind === "RETURN" ? { ...details, kind, items } : { ...details, kind };
    sending.current = true;
    setBusy(true);
    setError("");
    try {
      await createOrderSupportRequest(order.id, request);
      setKind(undefined);
      onReload();
    } catch (failure) {
      setError(failure instanceof ApiClientError && failure.statusCode < 500
        ? failure.message : "The request could not be confirmed. Refresh the order before submitting again.");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return <>
    {order.shipment && <section className="min-w-0 space-y-2 rounded-3xl border border-border bg-card/90 p-5 [overflow-wrap:anywhere] sm:p-7" aria-labelledby="tracking-title">
      <h2 id="tracking-title" className="text-xl font-bold">Shipment tracking</h2>
      <p>{getOrderStatusLabel(order.status)}</p>
      <dl className="text-sm">
        <div><dt className="font-medium">Carrier</dt><dd>{order.shipment.carrier}</dd></div>
        <div><dt className="font-medium">Tracking reference</dt><dd>{order.shipment.trackingReference}</dd></div>
      </dl>
    </section>}
    {(available.length > 0 || requests.length > 0) && <section className="min-w-0 space-y-4 rounded-3xl border border-border bg-card/90 p-5 [overflow-wrap:anywhere] sm:p-7" aria-labelledby="order-support-title">
      <h2 id="order-support-title" className="text-xl font-bold">Cancellations and returns</h2>
      {requests.map(request => <section key={request.id} className="space-y-2 rounded-lg border p-3 text-sm">
        <h3 className="font-medium">{orderSupportLabels[request.kind]} · {orderSupportStatusLabels[request.status]}</h3>
        <p>{request.reason}</p>
        {request.lines.map(line => <p key={line.orderItemId}>{order.items.find(item => item.id === line.orderItemId)?.productName ?? "Order item"} · {line.quantity} requested
          {line.acceptedQuantity !== null && ` · ${line.acceptedQuantity} accepted`}</p>)}
        {request.refundPending && <p>Refund review pending</p>}
      </section>)}
      {available.length > 0 && <div className="flex flex-wrap gap-2">{available.map(option =>
        <Button key={option} type="button" variant="outline" className="min-h-11" disabled={busy} onClick={() => { setKind(option); setError(""); }}>
          {option === "CANCELLATION" ? "Request cancellation" : "Request return"}
        </Button>,
      )}</div>}
      {kind && available.includes(kind) && <form onSubmit={submit} key={kind} className="space-y-3" aria-label={`${orderSupportLabels[kind]} request`}>
        <fieldset disabled={busy} className="min-w-0 space-y-3">
          {kind === "RETURN" && <>
            <p className="text-sm">Select the items for your return. Returns can be requested within 14 days of delivery.</p>
            {order.items.map(item => <label key={item.id} className="block space-y-1 text-sm">Return quantity for {item.productName}
              <input className={field} type="number" name={item.id} min={0} max={item.quantity} step={1} defaultValue={0} required />
            </label>)}
          </>}
          <label className="block text-sm">Reason<textarea ref={reason} className={field} name="reason" maxLength={500} rows={2} required /></label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" className="min-h-11">Submit request</Button>
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setKind(undefined)}>Close form</Button>
          </div>
        </fieldset>
        {busy && <p role="status">Submitting request…</p>}
        {error && <p role="alert">{error} <button type="button" className="min-h-11 underline" onClick={onReload}>Refresh order</button></p>}
      </form>}
    </section>}
  </>;
}
