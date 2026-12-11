import { themedProductImage } from "./themed-catalogue.js";
import { resolveOffer, variantImages } from "./product-variants.js";
import type { Prisma, ProductVariant } from "../generated/prisma/client.js";

export type ProductImageResponse = {
  id: string;
  url: string;
  alt: string;
  sortOrder: number;
  isPrimary: boolean;
};

export type ProductCategoryResponse = {
  id: string;
  name: string;
  slug: string;
};

export type ProductVariantResponse = {
  id: string;
  sku: string;
  colourName: string;
  colourHex: string;
  price: number;
  stockQuantity: number;
  images: ProductImageResponse[];
};

export type ProductResponse = {
  id: string;
  name: string;
  slug: string;
  sku: string;
  brand: string;
  shortDescription: string;
  description: string;

  price: number;
  compareAtPrice: number | null;
  currency: string;

  stockQuantity: number;
  isInStock: boolean;
  lowStockThreshold: number;

  isFeatured: boolean;
  ratingAverage: number;
  reviewCount: number;

  specifications: unknown;
  badges: string[];

  category: ProductCategoryResponse;
  images: ProductImageResponse[];

  hasVariants: boolean;
  variants: ProductVariantResponse[];
  selectedVariantId: string | null;
  variantColour: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ProductListResponse = {
  products: ProductResponse[];

  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
    hasPreviousPage: boolean;
    hasNextPage: boolean;
  };

  facets: { minimumPrice: number | null; maximumPrice: number | null; inStock: number; outOfStock: number };

  filters: {
    search: string | null;
    category: string | null;
    brand: string | null;
    minimumPrice: number | null;
    maximumPrice: number | null;
    inStock: boolean | null;
    featured: boolean | null;
    sort: string;
  };
};

export type ProductWithRelations =
  Prisma.ProductGetPayload<{
    include: {
      category: true;
      images: true;
    };
  }> & { variants?: ProductVariant[] };

export function toProductResponse(
  product: ProductWithRelations,
  selection?: { variantId: string | null; allVariants?: boolean },
): ProductResponse {
  const variants = (product.variants ?? []).filter(variant => variant.isActive);
  const selected = selection
    ? (selection.allVariants ? product.variants : variants)?.find(variant => variant.id === selection.variantId)
    : variants.toSorted((a, b) =>
      Number(b.stockQuantity > 0) - Number(a.stockQuantity > 0) ||
      (a.priceOverride ?? product.price).comparedTo(b.priceOverride ?? product.price))[0];
  const offer = resolveOffer(product, selected ?? null);
  const price = offer.price.toNumber();
  const productImages = product.images.toSorted((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.sortOrder - b.sortOrder);
  return {
    id: product.id,
    name: product.name,
    slug: product.slug,
    sku: selected?.sku ?? product.sku,
    brand: product.brand,
    shortDescription:
      product.shortDescription,
    description: product.description,

    price,

    compareAtPrice:
      product.compareAtPrice?.toNumber() ?? null,

    currency: product.currency,

    stockQuantity: offer.stockQuantity,

    isInStock:
      offer.available && offer.stockQuantity > 0,

    lowStockThreshold:
      product.lowStockThreshold,

    isFeatured: product.isFeatured,

    ratingAverage:
      product.ratingAverage.toNumber(),

    reviewCount: product.reviewCount,

    specifications:
      product.specifications,

    badges: product.badges,

    category: {
      id: product.category.id,
      name: product.category.name,
      slug: product.category.slug,
    },

    images: selected ? offer.images : product.hasVariants ? [] : productImages.map(image => themedProductImage(product, image)),
    hasVariants: product.hasVariants,
    variants: variants.map(variant => ({
      id: variant.id, sku: variant.sku, colourName: variant.colourName, colourHex: variant.colourHex,
      price: (variant.priceOverride ?? product.price).toNumber(), stockQuantity: variant.stockQuantity,
      images: variantImages(variant),
    })),
    selectedVariantId: selected?.id ?? null,
    variantColour: selected?.colourName ?? null,

    createdAt:
      product.createdAt.toISOString(),

    updatedAt:
      product.updatedAt.toISOString(),
  };
}