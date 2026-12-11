import type { Product } from "@/types/product";

export function selectProductVariant(product: Product, variantId?: string | null): Product {
  const variant = product.variants?.find(option => option.id === variantId);
  if (!variant) return product;
  return {
    ...product,
    selectedVariantId: variant.id,
    variantColour: variant.colourName,
    sku: variant.sku,
    images: variant.images,
    price: variant.price,
    stockQuantity: variant.stockQuantity,
    isInStock: variant.stockQuantity > 0,
  };
}

export function productDisplayName(product: Product) {
  return product.variantColour ? `${product.name} · ${product.variantColour}` : product.name;
}

export function productDetailPath(slug: string, variantId?: string | null) {
  return `/products/${encodeURIComponent(slug)}${variantId ? `?variant=${encodeURIComponent(variantId)}` : ""}`;
}

export function directCheckoutPath(slug: string, variantId?: string | null) {
  return `/checkout?buyNow=${encodeURIComponent(slug)}${variantId ? `&variant=${encodeURIComponent(variantId)}` : ""}`;
}
