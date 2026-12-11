import type { Product } from "@/types/product";
import { apiRequest, ApiClientError } from "./client";

export type ProductStatus = "DRAFT" | "ACTIVE" | "ARCHIVED";
export type AdminCategory = {
  id: string; name: string; slug: string; description: string | null;
  isActive: boolean; sortOrder: number; updatedAt: string;
};
export type AdminProduct = Product & { status: ProductStatus };
export type AdminProductSummary = Pick<AdminProduct,
  "id" | "name" | "sku" | "brand" | "stockQuantity" | "lowStockThreshold" | "updatedAt" | "status" | "currency" | "hasVariants"
> & { isLowStock?: boolean; price: string; category: Pick<AdminCategory, "id" | "name"> };
export type Adjustment = {
  id: string; variantId?: string | null; previous: number; quantity: number; delta: number;
  reason: string; actor: string; correlationId: string; createdAt: string;
};
export type CataloguePage = {
  products: AdminProductSummary[]; categories: AdminCategory[]; canManageCatalogue: boolean;
  pagination: { page: number; pageSize: number; totalItems: number; totalPages: number };
};
export type AdminVariant = {
  id: string; sku: string; colourName: string; colourHex: string; priceOverride: string | null;
  images: { url: string; alt: string }[]; isActive: boolean; stockQuantity: number; updatedAt: string;
};
export type ProductDetails = { product: AdminProduct; variants?: AdminVariant[]; adjustments: Adjustment[] };

export function getAdminCatalogue(query: string, signal: AbortSignal) {
  return apiRequest<CataloguePage>(`/admin/products?${query}`, { signal });
}

export function getAdminProduct(id: string, signal: AbortSignal) {
  return apiRequest<ProductDetails>(`/admin/products/${id}`, { signal });
}

export function changeCatalogue<T>(path: string, method: "POST" | "PUT" | "PATCH", data: object) {
  return apiRequest<T>(`/admin/${path}`, { method, body: JSON.stringify(data) }, { retryAfterRefresh: false });
}

export function isCatalogueAccessError(error: unknown) {
  return error instanceof ApiClientError && [401, 403].includes(error.statusCode);
}

export function catalogueError(error: unknown) {
  if (!(error instanceof ApiClientError)) return "The request could not be confirmed. Reload and review the current record.";
  if (error.statusCode >= 500) return "The update could not be confirmed. Reload and review the current record.";
  const first: unknown = Array.isArray(error.details) ? error.details[0] : undefined;
  if (first && typeof first === "object" && "message" in first && typeof first.message === "string") {
    return "field" in first && typeof first.field === "string" && first.field ? `${first.field} — ${first.message}` : first.message;
  }
  return error.message;
}
