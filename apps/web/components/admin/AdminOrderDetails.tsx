"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { catalogueError, isCatalogueAccessError } from "@/lib/api/admin-catalogue";
import { orderActionLabels, submitAdminOrderAction, type AdminOrder, type AdminOrderAction,
  type AdminSupportRequest, type OrderActionName } from "@/lib/api/admin-orders";
import { formatCurrency } from "@/lib/format-currency";
import { formatOrderDate, getOrderStatusLabel, getPaymentMethodLabel, getPaymentStatusLabel, getShippingMethodLabel,
  orderSupportLabels, orderSupportStatusLabels } from "@/lib/orders";
import { fieldClass, panelClass } from "./AdminCatalogueEditors";

import AdminOrderPayment from "./AdminOrderPayment";

type SelectedAction = { name: OrderActionName; request?: AdminSupportRequest };
type Props = { order: AdminOrder; onUpdated: () => void; onReload: () => void; onAccessError: () => void };

function formInput(order: AdminOrder, { name, request }: SelectedAction, fields: FormData): AdminOrderAction | undefined {
  const revision = { updatedAt: order.updatedAt };
  const note = String(fields.get("note") ?? "");
  switch (name) {
    case "DISPATCH": case "UPDATE_TRACKING":
      return { action: name, ...revision, carrier: String(fields.get("carrier")), trackingReference: String(fields.get("trackingReference")) };
    case "DELIVER": return { action: name, ...revision, collectionReference: String(fields.get("collectionReference")),
      collectedAmount: String(fields.get("collectedAmount")) };
    case "CANCEL": return { action: name, ...revision, note };
    case "APPROVE": case "REJECT": case "RESOLVE":
      return request && { action: name, ...revision, requestId: request.id, note };
    case "INSPECT":
      return request && { action: name, ...revision, requestId: request.id, note,
        items: request.lines.map(line => ({ orderItemId: line.orderItemId,
          acceptedQuantity: Number(fields.get(`accepted-${line.orderItemId}`)),
          restockQuantity: Number(fields.get(`restock-${line.orderItemId}`)) })) };
    default: return { action: name, ...revision };
  }
}

export default function AdminOrderDetails({ order, onUpdated, onReload, onAccessError }: Props) {
  const [selection, setSelection] = useState<SelectedAction>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const address = order.deliveryAddress;

  useEffect(() => { if (selection) form.current?.focus(); }, [selection]);

  function choose(name: OrderActionName, request?: AdminSupportRequest) {
    setError("");
    setSelection(request ? { name, request } : { name });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selection || inFlight.current) return;
    const input = formInput(order, selection, new FormData(event.currentTarget));
    if (!input) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await submitAdminOrderAction(order.id, input);
      setSelection(undefined);
      onUpdated();
    } catch (failure) {
      if (isCatalogueAccessError(failure)) onAccessError();
      else setError(catalogueError(failure));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return <article className={`${panelClass} [overflow-wrap:anywhere]`}>
    <header>
      <h2 className="text-xl font-semibold">Order {order.orderNumber}</h2>
      <p>{getOrderStatusLabel(order.status)} · {formatOrderDate(order.placedAt)}</p>
      <p className="text-sm">{getPaymentMethodLabel(order.paymentMethod)} · {getPaymentStatusLabel(order.paymentStatus, order.paymentMethod, order.status)}</p>
      {order.codCollectionReference && <p className="text-sm">COD collection reference {order.codCollectionReference}</p>}
      {order.cancellationNote && <p className="text-sm">Cancellation reason {order.cancellationNote}</p>}
    </header>
    {order.actions.length > 0 && <div className="flex flex-wrap gap-2" aria-label="Order actions">{order.actions.map(action =>
      <Button key={action} type="button" variant="outline" className="min-h-11 whitespace-normal" disabled={busy} onClick={() => choose(action)}>{orderActionLabels[action]}</Button>,
    )}</div>}
    {selection && <form ref={form} tabIndex={-1} onSubmit={submit} key={`${selection.name}/${selection.request?.id ?? ""}`}
      aria-label={orderActionLabels[selection.name]} className="scroll-mt-24 space-y-4 rounded-xl border p-3">
      <h3 className="font-semibold">{orderActionLabels[selection.name]}</h3>
      <fieldset disabled={busy} className="min-w-0 space-y-3">
        {(selection.name === "DISPATCH" || selection.name === "UPDATE_TRACKING") && <>
          <label className="block text-sm">Carrier<input name="carrier" required maxLength={80} defaultValue={order.shipment?.carrier} className={fieldClass} /></label>
          <label className="block text-sm">Tracking reference<input name="trackingReference" required maxLength={120} defaultValue={order.shipment?.trackingReference} className={fieldClass} /></label>
        </>}
        {selection.name === "DELIVER" && <>
          <p className="text-sm">Record delivery after verifying collection of {formatCurrency(order.total)}.</p>
          <label className="block text-sm">Collected amount (INR)<input name="collectedAmount" required inputMode="decimal" maxLength={13} className={fieldClass} /></label>
          <label className="block text-sm">COD collection reference<input name="collectionReference" required maxLength={120} className={fieldClass} /></label>
        </>}
        {(selection.request || selection.name === "CANCEL") && <label className="block text-sm">Operator note<input name="note" required maxLength={500} className={fieldClass} /></label>}
        {selection.name === "INSPECT" && selection.request?.lines.map(line => {
          const item = order.items.find(item => item.id === line.orderItemId);
          return <fieldset key={line.orderItemId} className="min-w-0 space-y-2 rounded-lg border p-2">
            <legend className="text-sm font-medium">{item?.productName ?? "Order item"} · {line.quantity} requested</legend>
            <label className="block text-sm">Accepted quantity<input name={`accepted-${line.orderItemId}`} type="number" min={0} max={line.quantity} step={1} defaultValue={0} required className={fieldClass} /></label>
            <label className="block text-sm">Restock quantity<input name={`restock-${line.orderItemId}`} type="number" min={0} max={line.quantity} step={1} defaultValue={0} required className={fieldClass} /></label>
          </fieldset>;
        })}
        {selection.name === "RESOLVE" && <p className="text-sm">This restores the quantities marked for restocking. Refund execution is handled separately.</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" className="min-h-11">Save action</Button>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => setSelection(undefined)}>Close action</Button>
        </div>
      </fieldset>
      {busy && <p role="status">Saving order update…</p>}
      {error && <p role="alert">{error} <button type="button" className="min-h-11 underline" onClick={onReload}>Reload order</button></p>}
    </form>}
    <AdminOrderPayment order={order} onReload={onReload} onAccessError={onAccessError} />
    {order.supportRequests.length > 0 && <section className="space-y-3 border-t pt-4" aria-label="Order requests">
      <h3 className="font-semibold">Order requests</h3>
      {order.supportRequests.map(request => <section key={request.id} className="space-y-2 rounded-lg border p-3 text-sm">
        <h4 className="font-medium">{orderSupportLabels[request.kind]} · {orderSupportStatusLabels[request.status]}</h4>
        <p>{request.reason}</p>
        {request.decisionNote && <p>Decision · {request.decisionNote}</p>}
        {request.inspectionNote && <p>Inspection · {request.inspectionNote}</p>}
        {request.resolutionNote && <p>Resolution · {request.resolutionNote}</p>}
        {request.lines.map(line => <p key={line.orderItemId}>{order.items.find(item => item.id === line.orderItemId)?.productName ?? "Order item"} · {line.quantity} requested
          {line.acceptedQuantity !== null && ` · ${line.acceptedQuantity} accepted · ${line.restockQuantity} for restock`}</p>)}
        {request.refundPending && <p>Refund review pending</p>}
        {request.actions.length > 0 && <div className="flex flex-wrap gap-2">{request.actions.map(action =>
          <Button key={action} type="button" variant="outline" className="min-h-11 whitespace-normal" disabled={busy} onClick={() => choose(action, request)}>{orderActionLabels[action]}</Button>,
        )}</div>}
      </section>)}
    </section>}
    <section className="space-y-2 border-t pt-4 text-sm" aria-label="Delivery and tracking">
      <h3 className="font-semibold">Delivery and tracking</h3>
      <p>{getShippingMethodLabel(order.shippingMethod)}</p>
      {order.shipment && <p>{order.shipment.carrier} · Tracking {order.shipment.trackingReference}</p>}
      <address className="not-italic">{address.recipientName}, {address.addressLine1}{address.addressLine2 && `, ${address.addressLine2}`}, {address.city}, {address.state} {address.postalCode}, {address.country}</address>
      <p>{order.customerName} · {order.customerEmail} · {order.customerPhone}</p>
      {order.notes && <p>Order note · {order.notes}</p>}
    </section>
    <section className="space-y-2 border-t pt-4 text-sm" aria-label="Purchase snapshot">
      <h3 className="font-semibold">Purchase snapshot</h3>
      <ul>{order.items.map(item => <li key={item.id} className="py-1">{item.productName}{item.variantColour && ` · ${item.variantColour}`} ({item.sku}) · {item.quantity} × {formatCurrency(item.unitPrice)} · {formatCurrency(item.lineTotal)}</li>)}</ul>
      <p>Subtotal {formatCurrency(order.subtotal)} · Shipping {formatCurrency(order.shippingCost)} · Discount {formatCurrency(order.discountAmount)} · Tax {formatCurrency(order.taxAmount)}</p>
      <p className="font-semibold">Total {formatCurrency(order.total)}</p>
    </section>
  </article>;
}
