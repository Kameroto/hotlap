"use client";

import { useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { catalogueError, isCatalogueAccessError } from "@/lib/api/admin-catalogue";
import { queuePaymentReconciliation, requestAdminRefund, type AdminOrder } from "@/lib/api/admin-orders";
import { ApiClientError } from "@/lib/api/client";
import { fingerprintRequest, type CheckoutAttempt } from "@/lib/checkout-attempt";
import { formatCurrency } from "@/lib/format-currency";
import { refundStatusLabels } from "@/lib/orders";
import { fieldClass } from "./AdminCatalogueEditors";

const reviewLabels: Record<string, string> = {
  ORDER_MISMATCH: "Cashfree order details differ from the purchase",
  ATTEMPT_ORDER_MISMATCH: "Cashfree returned a payment for a different order",
  ATTEMPT_MISMATCH: "Cashfree returned conflicting payment details",
  MULTIPLE_CAPTURES: "Cashfree reported multiple successful charges",
  PAYMENT_AMOUNT_MISMATCH: "Captured payment amount or currency differs from the purchase",
  REFUND_ORDER_MISMATCH: "Cashfree returned a refund for a different order",
  REFUND_MISMATCH: "Cashfree returned conflicting refund details",
  REFUND_STATUS_MISMATCH: "A verified refund changed after reaching a final state",
  EXTERNAL_REFUND_MISMATCH: "An external Cashfree refund conflicts with the refundable balance",
};

type Props = { order: AdminOrder; onReload: () => void; onAccessError: () => void };

export default function AdminOrderPayment({ order, onReload, onAccessError }: Props) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const pending = useRef<CheckoutAttempt | null>(null);
  const payment = order.payment;
  if (!payment) return null;
  const refundableMinor = payment.refundableMinor ?? 0;
  const cod = order.paymentMethod === "CASH_ON_DELIVERY";
  if (cod && !payment.refunds.length && !refundableMinor) return null;
  const storageKey = `hotlap-refund-attempt:${order.id}`;

  function remember(attempt: CheckoutAttempt | null) {
    pending.current = attempt;
    try {
      if (attempt) sessionStorage.setItem(storageKey, JSON.stringify(attempt));
      else sessionStorage.removeItem(storageKey);
    } catch {
      // The current form retains the key when storage is unavailable.
    }
  }

  async function run(action: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try { await action(); }
    catch (failure) {
      if (isCatalogueAccessError(failure)) onAccessError();
      else setError(catalogueError(failure));
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const amount = /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(String(fields.get("amount") ?? "").trim());
    const amountMinor = amount ? Number(amount[1]) * 100 + Number((amount[2] ?? "").padEnd(2, "0")) : 0;
    if (!amountMinor) { setError("Enter a positive INR amount with up to two decimal places."); return; }
    const input = {
      amountMinor, reason: String(fields.get("reason") ?? "").trim(),
      ...(cod && { externalRef: String(fields.get("externalRef") ?? "").trim() }),
    };
    void run(async () => {
      const fingerprint = await fingerprintRequest(input);
      let saved = pending.current;
      try { saved ??= JSON.parse(sessionStorage.getItem(storageKey) ?? "null"); } catch { /* storage is optional */ }
      if (saved && saved.fingerprint !== fingerprint) {
        setError("A previous refund request is unresolved. Retry its original details or check the refund ledger.");
        return;
      }
      const attempt = saved ?? { key: crypto.randomUUID(), fingerprint };
      remember(attempt);
      let refundId: string;
      try { refundId = (await requestAdminRefund(order.id, attempt.key, input)).refund.id; }
      catch (failure) {
        if (!saved && failure instanceof ApiClientError && [400, 409].includes(failure.statusCode)) remember(null);
        throw failure;
      }
      remember(null);
      form.reset();
      setNotice(cod ? "COD refund recorded." : `Refund ${refundId} accepted for processing.`);
      onReload();
    });
  }

  return <section className="space-y-3 border-t pt-4 text-sm" aria-label="Payments and refunds">
    <h3 className="font-semibold">Payments and refunds</h3>
    {payment.reviewReason && <p role="status">{reviewLabels[payment.reviewReason] ?? "Payment discrepancy requires review."}</p>}
    {payment.status === "LATE_CAPTURE" && order.paymentStatus !== "REFUNDED" && <p>Payment received after expiry. Refund due.</p>}
    {payment.providerOrderId && <p>Cashfree order reference {payment.providerOrderId}</p>}
    {payment.captureId && <p>Cashfree payment reference {payment.captureId}</p>}
    {payment.canReconcile && <Button type="button" variant="outline" disabled={busy} onClick={() => void run(async () => {
      await queuePaymentReconciliation(order.id);
      setNotice("Cashfree verification queued. Reload this order to see the result.");
    })}>Reconcile with Cashfree</Button>}
    {payment.refunds.length > 0 && <ul aria-label="Refund ledger" className="space-y-2">
      {payment.refunds.map(refund => <li key={refund.id}>
        <p>{refund.method === "COD" ? "COD" : "Cashfree"} · {formatCurrency(refund.amountMinor / 100)} · {refundStatusLabels[refund.status]}</p>
        {refund.reason && <p>{refund.reason}</p>}
        {(refund.externalRef || refund.providerRefundId) && <p>Reference {refund.externalRef ?? refund.providerRefundId}</p>}
      </li>)}
    </ul>}
    {refundableMinor > 0 && <form onSubmit={submit} aria-label={cod ? "Record COD refund" : "Request Cashfree refund"} className="space-y-3 rounded-lg border p-3">
      <p>Available to refund {formatCurrency(refundableMinor / 100)}</p>
      {cod && <p>Record a COD refund after confirming the external transfer.</p>}
      <fieldset disabled={busy} className="space-y-3">
        <label className="block">Refund amount (INR)<input name="amount" required inputMode="decimal" className={fieldClass} /></label>
        <label className="block">Refund reason<input name="reason" required minLength={3} maxLength={250} className={fieldClass} /></label>
        {cod && <label className="block">External transfer reference<input name="externalRef" required minLength={3} maxLength={120} className={fieldClass} /></label>}
        <Button type="submit">{cod ? "Record COD refund" : "Request Cashfree refund"}</Button>
      </fieldset>
    </form>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
