"use client";

import { useState } from "react";
import type { Product } from "@/types/product";
import { selectProductVariant } from "@/lib/product-variants";
import ProductGallery from "./ProductGallery";
import ProductPurchasePanel from "./ProductPurchasePanel";
import MobilePurchaseBar from "./MobilePurchaseBar";

export default function ProductDetailPurchase({ product: initialProduct }: { product: Product }) {
  const [selected, setSelected] = useState(initialProduct.selectedVariantId);
  const product = selectProductVariant(initialProduct, selected);

  return (
    <div className="relative grid items-start gap-10 lg:grid-cols-[1.08fr_0.92fr] lg:gap-12 xl:gap-16">
      <ProductGallery key={product.selectedVariantId ?? product.id} isSoldOut={!product.isInStock}
        productName={product.name} images={product.images} badges={product.badges} />
      <ProductPurchasePanel product={product} onSelectVariant={setSelected} />
      <MobilePurchaseBar product={product} />
    </div>
  );
}
