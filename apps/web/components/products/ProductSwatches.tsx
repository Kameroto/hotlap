"use client";

import { useId } from "react";
import type { Product } from "@/types/product";

export default function ProductSwatches({ product, onSelect }: { product: Product; onSelect: (id: string) => void }) {
  const name = useId();
  if (!product.variants?.length) return null;

  return (
    <fieldset className="my-3 min-w-0">
      <legend className="text-sm font-medium">
        Colour{product.variantColour && <span className="font-normal text-muted-foreground"> · {product.variantColour}</span>}
      </legend>
      <div className="mt-1 flex flex-wrap gap-1">
        {product.variants.map(variant => (
          <label key={variant.id} className="relative grid size-11 cursor-pointer place-items-center rounded-full">
            <input
              className="peer sr-only"
              type="radio"
              name={name}
              checked={variant.id === product.selectedVariantId}
              onChange={() => onSelect(variant.id)}
              aria-label={`${variant.colourName}${variant.stockQuantity ? "" : " (out of stock)"}`}
            />
            <span aria-hidden="true" style={{ backgroundColor: variant.colourHex }}
              className="size-7 rounded-full border border-white/35 peer-checked:ring-2 peer-checked:ring-primary peer-checked:ring-offset-2 peer-checked:ring-offset-background peer-focus-visible:outline-2 peer-focus-visible:outline-offset-5 peer-focus-visible:outline-white" />
          </label>
        ))}
      </div>
    </fieldset>
  );
}
