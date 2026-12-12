import type { Product } from "@/types/product";
import type { ProductStatus } from "./admin-catalogue";
import { apiRequest } from "./client";

export type BannerStatus = "INACTIVE" | "ACTIVE" | "ARCHIVED";
export type BannerFields = {
  imageUrl: string; heading: string; description: string; ctaLabel: string;
};
export type AdminBanner = BannerFields & {
  id: string; productId: string; priority: number; status: BannerStatus;
  startsAt: string | null; endsAt: string | null; updatedAt: string;
  product: { id: string; name: string; sku: string; status: ProductStatus };
};
export type PublicPromotions = {
  initialized: boolean;
  banners: (BannerFields & { id: string; product: Product })[];
};

export function getPublicPromotions() {
  return apiRequest<PublicPromotions>("/promotions", { cache: "no-store" }, { includeAuthentication: false });
}

export function getAdminPromotions(signal: AbortSignal) {
  return apiRequest<{ banners: AdminBanner[]; imageUrls: string[]; asOf: string }>("/admin/promotions", { signal });
}
