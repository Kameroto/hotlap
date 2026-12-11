"use client";

import { ArrowRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { directCheckoutPath } from "@/lib/product-variants";
import { Button } from "@/components/ui/button";

type BuyNowButtonProps = {
  productSlug: string;
  variantId?: string | null | undefined;
  productName: string;
  stockQuantity: number;
  className?: string;
  size?: "default" | "sm" | "lg" | "xl";
};

export default function BuyNowButton({
  productSlug,
  variantId,
  productName,
  stockQuantity,
  className,
  size = "default",
}: BuyNowButtonProps) {
  const router = useRouter();
  const [isOpening, startTransition] = useTransition();
  const soldOut = stockQuantity <= 0;

  return (
    <Button
      type="button"
      size={size}
      disabled={soldOut || isOpening}
      aria-busy={isOpening}
      onClick={() => startTransition(() => router.push(directCheckoutPath(productSlug, variantId)))}
      aria-label={`Buy ${productName} now`}
      className={className}
    >
      <ArrowRight aria-hidden="true" className="size-4 transition-transform duration-300 motion-reduce:transition-none group-hover/button:translate-x-1" />
      {soldOut ? "Unavailable" : isOpening ? "Opening…" : "Buy Now"}
    </Button>
  );
}
