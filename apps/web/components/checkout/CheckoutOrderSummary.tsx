import Link from "next/link";
import { productDetailPath, productDisplayName } from "@/lib/product-variants";
import { useState } from "react";

import {
  LoaderCircle,
  ShieldCheck,
  Tag,
} from "lucide-react";

import type {
  FieldError,
  UseFormRegister,
} from "react-hook-form";

import ProductImage from "@/components/products/ProductImage";
import QuantityStepper from "@/components/ui/QuantityStepper";

import {
  Button,
} from "@/components/ui/button";

import type {
  ServerCartItem,
} from "@/lib/api/types";

import type {
  CheckoutFormValues,
} from "@/lib/checkout-schema";

import {
  formatCurrency,
} from "@/lib/format-currency";

type CheckoutMethod = "CASH_ON_DELIVERY" | "ONLINE";

type CheckoutOrderSummaryProps = {
  onlineAvailable: boolean;
  paymentMethod: CheckoutMethod;
  onPaymentMethodChange: (method: CheckoutMethod) => void;
  items: ServerCartItem[];
  subtotal: number;
  discountAmount: number;
  promotionCode: string | null;
  shippingCost: number;
  total: number;
  register:
    UseFormRegister<CheckoutFormValues>;
  confirmationError?: FieldError;
  isSubmitting: boolean;
  isDisabled: boolean;
  direct?: {
    quantity: number;
    stock: number;
    loading: boolean;
    locked: boolean;
    quoted: boolean;
    issue?: string;
    coupon: { code: string; message: string } | null;
    onQuantityChange: (direction: -1 | 1) => void;
    onCouponChange: (code?: string) => void;
    onRetry: () => void;
  };
};

export default function CheckoutOrderSummary({
  onlineAvailable,
  paymentMethod,
  onPaymentMethodChange,
  items,
  subtotal,
  discountAmount,
  promotionCode,
  shippingCost,
  total,
  register,
  confirmationError,
  isSubmitting,
  isDisabled,
  direct,
}: CheckoutOrderSummaryProps) {
  const [couponDraft, setCouponDraft] = useState("");
  const hasPrices = !direct || direct.quoted;

  return (
    <aside className="h-fit self-start rounded-2xl border border-white/10 bg-[#101316] p-5 shadow-[0_20px_60px_rgba(0,0,0,0.32)] sm:p-6 lg:sticky lg:top-24 lg:max-h-[calc(100dvh_-_7rem)] lg:overflow-y-auto lg:overscroll-contain">
      <p className="hotlap-kicker">
        Final Review
      </p>
      <h2 className="mt-3 text-2xl font-bold tracking-tight text-foreground">
        Order Summary
      </h2>

      <div className="mt-6 space-y-5">
        {items.map((item) => {
          const product =
            item.product;

          const primaryImage =
            product.images.find(
              (image) =>
                image.isPrimary,
            ) ?? product.images[0];

          return (
            <div
              key={item.id}
              className="grid grid-cols-[72px_minmax(0,1fr)] gap-4"
            >
              <Link
                href={productDetailPath(product.slug, item.variantId)}
                aria-label={`View ${productDisplayName(product)}`}
                className="group aspect-square overflow-hidden rounded-xl border border-white/8 bg-[#0b0d0f] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              >
                <ProductImage
                  src={primaryImage?.url}
                  alt={
                    primaryImage?.alt ??
                    product.name
                  }
                  variant="thumbnail"
                />
              </Link>

              <div className="min-w-0">
                <Link
                  href={productDetailPath(product.slug, item.variantId)}
                  className="rounded-sm font-semibold text-foreground transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary motion-reduce:transition-none"
                >
                  <span className="line-clamp-2">
                    {productDisplayName(product)}
                  </span>
                </Link>
                {direct ? (
                  <QuantityStepper
                    label={`Direct checkout quantity for ${productDisplayName(product)}`}
                    itemName={productDisplayName(product)}
                    quantity={direct.quantity}
                    canDecrease={direct.quantity > 1}
                    canIncrease={direct.quoted && direct.quantity < direct.stock}
                    busy={direct.loading || isSubmitting}
                    disabled={direct.locked || (direct.quoted && direct.stock === 0)}
                    className="mt-2 w-full max-w-40"
                    onChange={direct.onQuantityChange}
                  />
                ) : <p className="mt-1 text-sm text-muted-foreground">Quantity: {item.quantity}</p>}
                {hasPrices && <p className="mt-2 text-sm font-bold text-foreground">
                  {formatCurrency(
                    item.lineTotal,
                    "INR",
                  )}
                </p>}
              </div>
            </div>
          );
        })}
      </div>

      {direct && (
        <div className="mt-5 space-y-2">
          {direct.loading && <p role="status" className="text-sm text-muted-foreground">Updating order summary…</p>}
          {direct.issue && <p role="alert" className="text-sm text-destructive">{direct.issue}</p>}
          {direct.issue && !direct.loading && !direct.locked && (!direct.quoted || direct.stock === 0) && (
            <Button type="button" variant="outline" onClick={direct.onRetry}>Refresh order summary</Button>
          )}
          {!direct.locked && (
            <>
              <label htmlFor="direct-coupon" className="text-sm font-semibold">Coupon code</label>
              <div className="flex flex-wrap gap-2">
                <input id="direct-coupon" value={couponDraft} maxLength={50}
                  disabled={direct.loading || isSubmitting || !direct.quoted || direct.stock === 0}
                  onChange={(event) => setCouponDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      if (couponDraft.trim()) direct.onCouponChange(couponDraft);
                    }
                  }}
                  className="h-10 min-w-0 flex-1 rounded-lg border border-border bg-black/20 px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary"
                />
                <Button type="button" variant="outline"
                  disabled={!couponDraft.trim() || direct.loading || isSubmitting || !direct.quoted || direct.stock === 0}
                  onClick={() => direct.onCouponChange(couponDraft)}>Apply</Button>
              </div>
            </>
          )}
          {direct.coupon && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <p role="status">{direct.coupon.code} · {direct.coupon.message}</p>
              {!direct.locked && (
                <Button type="button" variant="ghost" size="sm" disabled={direct.loading || isSubmitting}
                  onClick={() => { setCouponDraft(""); direct.onCouponChange(); }}>Remove coupon</Button>
              )}
            </div>
          )}
        </div>
      )}

      {hasPrices && <dl aria-live="polite" className="mt-6 space-y-4 border-t border-white/10 pt-6 text-sm">
        <div className="flex justify-between gap-4 text-muted-foreground">
          <dt>Subtotal</dt>
          <dd>
            {formatCurrency(
              subtotal,
              "INR",
            )}
          </dd>
        </div>

        {discountAmount > 0 && (
          <div className="flex justify-between gap-4 text-emerald-400">
            <dt className="flex items-center gap-2">
              <Tag className="size-4" />
              {promotionCode ?? "Coupon"}
            </dt>
            <dd>
              -{formatCurrency(
                discountAmount,
                "INR",
              )}
            </dd>
          </div>
        )}

        <div className="flex justify-between gap-4 text-muted-foreground">
          <dt>Shipping</dt>
          <dd>
            {shippingCost === 0
              ? "Free"
              : formatCurrency(
                  shippingCost,
                  "INR",
                )}
          </dd>
        </div>

        <div className="flex justify-between gap-4 border-t border-white/10 pt-4 text-lg font-bold text-foreground">
          <dt>Total</dt>
          <dd>{formatCurrency(total, "INR")}</dd>
        </div>
      </dl>}

      {onlineAvailable ? (
        <fieldset className="mt-6 space-y-2 rounded-xl border border-border px-3 pb-3" disabled={isSubmitting || direct?.locked}>
          <legend className="px-1 text-sm font-semibold">Payment method</legend>
          <label className="flex min-h-11 items-center gap-2">
            <input type="radio" name="payment-method" checked={paymentMethod === "CASH_ON_DELIVERY"}
              onChange={() => onPaymentMethodChange("CASH_ON_DELIVERY")} />
            Cash on Delivery
          </label>
          <label className="flex min-h-11 items-center gap-2">
            <input type="radio" name="payment-method" checked={paymentMethod === "ONLINE"}
              onChange={() => onPaymentMethodChange("ONLINE")} />
            Pay online with Cashfree
          </label>
        </fieldset>
      ) : <p className="mt-6 rounded-xl border border-border p-4 text-sm font-semibold">Cash on Delivery</p>}

      <label className="mt-6 flex cursor-pointer items-start gap-3 rounded-xl focus-within:ring-2 focus-within:ring-primary focus-within:ring-offset-2 focus-within:ring-offset-background">
        <input
          type="checkbox"
          aria-invalid={
            Boolean(
              confirmationError,
            )
          }
          aria-describedby={
            confirmationError
              ? "checkout-confirmation-error"
              : undefined
          }
          className="mt-1 size-4 accent-primary"
          {...register(
            "confirmOrderDetails",
          )}
        />
        <span className="text-sm leading-6 text-foreground">
          I confirm that my delivery and order details are correct.
        </span>
      </label>

      {confirmationError?.message && (
        <p
          id="checkout-confirmation-error"
          role="alert"
          className="mt-2 text-sm text-destructive"
        >
          {confirmationError.message}
        </p>
      )}

      <Button
        type="submit"
        size="lg"
        disabled={
          isSubmitting ||
          isDisabled ||
          items.length === 0
        }
        aria-busy={isSubmitting}
        className="mt-6 w-full"
      >
        {isSubmitting ? (
          <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" />
        ) : (
          <ShieldCheck className="size-4" />
        )}
        {isSubmitting
          ? "Saving checkout…"
          : paymentMethod === "ONLINE" ? "Continue to payment" : "Place Order"}
      </Button>

      <p className="hotlap-supporting-text mt-3 text-center leading-5 text-muted-foreground">
        Final prices, discounts, shipping, and inventory are verified by HotLap when the order is created.
      </p>
    </aside>
  );
}
