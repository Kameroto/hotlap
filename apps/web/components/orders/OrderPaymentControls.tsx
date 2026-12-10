"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ApiClientError } from "@/lib/api/client";
import { checkOrderPayment, type HostedCheckout } from "@/lib/api/orders";
import { formatCurrency } from "@/lib/format-currency";
import { formatOrderDate, refundStatusLabels } from "@/lib/orders";
import type { OrderDetails } from "@/types/order";

type CashfreeFactory = (options: { mode: HostedCheckout["mode"] }) => {
  checkout(options: { paymentSessionId: string; redirectTarget: "_self" }): Promise<{ error?: unknown } | undefined>;
};

declare global {
  interface Window { Cashfree?: CashfreeFactory }
}

let sdk: Promise<CashfreeFactory> | undefined;
function loadCashfree() {
  if (window.Cashfree) return Promise.resolve(window.Cashfree);
  sdk ??= new Promise<CashfreeFactory>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://sdk.cashfree.com/js/v3/cashfree.js";
    script.async = true;
    const fail = () => {
      script.remove();
      sdk = undefined;
      reject(new Error("Cashfree checkout could not load."));
    };
    const timeout = window.setTimeout(fail, 8_000);
    script.addEventListener("load", () => {
      window.clearTimeout(timeout);
      if (window.Cashfree) resolve(window.Cashfree);
      else fail();
    }, { once: true });
    script.addEventListener("error", () => { window.clearTimeout(timeout); fail(); }, { once: true });
    document.head.append(script);
  });
  return sdk;
}

export default function OrderPaymentControls({ order, onReload }: { order: OrderDetails; onReload: () => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const inFlight = useRef(false);
  const payment = order.payment;
  const online = order.paymentMethod === "ONLINE";
  const reload = useRef(onReload);
  useEffect(() => { reload.current = onReload; }, [onReload]);

  useEffect(() => {
    if (!online || new URLSearchParams(window.location.search).get("payment") !== "return") return;
    const controller = new AbortController();
    void checkOrderPayment(order.id, "verify", controller.signal).then(() => {
      if (controller.signal.aborted) return;
      const url = new URL(window.location.href);
      url.searchParams.delete("payment");
      window.history.replaceState(window.history.state, "", url);
      reload.current();
    }).catch(() => {
      if (!controller.signal.aborted) setMessage("Payment verification is temporarily unavailable. You can check again here.");
    });
    return () => controller.abort();
  }, [online, order.id]);

  async function run(action: "resume" | "verify") {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setMessage("");
    try {
      const { checkout } = await checkOrderPayment(order.id, action);
      if (action === "resume" && checkout?.provider === "cashfree") {
        const cashfree = await loadCashfree();
        const result = await cashfree({ mode: checkout.mode }).checkout({
          paymentSessionId: checkout.paymentSessionId, redirectTarget: "_self",
        });
        if (result?.error) setMessage("Cashfree could not open checkout. Try again.");
      } else {
        onReload();
      }
    } catch (error) {
      setMessage(error instanceof ApiClientError && error.statusCode < 500 ? error.message :
        "Payment is temporarily unavailable. You can try again here.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  if (!payment) return null;
  return <div className="mt-3 space-y-3 text-sm">
    {payment.status === "RESERVED" && payment.expiresAt &&
      <p>Stock is reserved until {formatOrderDate(payment.expiresAt)}.</p>}
    {payment.status === "EXPIRED" && <p>The payment window expired. You can reorder these items from this page.</p>}
    {payment.status === "LATE_CAPTURE" && order.paymentStatus !== "REFUNDED" &&
      <p>Payment was received after this reservation closed. The order stays cancelled. Check this page for refund updates.</p>}
    {payment.status === "REVIEW" && <p>We’re reviewing a payment discrepancy.</p>}
    {online && <div className="flex flex-wrap gap-2">
      {payment.status === "RESERVED" && <Button disabled={busy} onClick={() => void run("resume")}>Pay with Cashfree</Button>}
      <Button variant="outline" disabled={busy} onClick={() => void run("verify")}>Check payment status</Button>
    </div>}
    {message && <p role="status">{message}</p>}
    {payment.refunds.length > 0 && <ul aria-label="Refunds" className="space-y-1">
      {payment.refunds.map(refund => <li key={refund.id}>{refund.method === "COD" ? "COD refund" : "Cashfree refund"} · {formatCurrency(refund.amountMinor / 100)} · {refundStatusLabels[refund.status]}</li>)}
    </ul>}
  </div>;
}
