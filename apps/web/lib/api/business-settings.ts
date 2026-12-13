import type { TimezoneOption, WeeklySchedule } from "@/lib/business-hours";
import { apiRequest } from "@/lib/api/client";

export type BusinessDetails = {
  brandName: string;
  legalName: string | null;
  description: string | null;
  publicAddress: string | null;
  gstin: string | null;
  businessPhone: string | null;
  supportPhone: string | null;
  whatsappPhone: string | null;
  generalEmail: string | null;
  supportEmail: string | null;
  instagramUrl: string | null;
  facebookUrl: string | null;
  youtubeUrl: string | null;
  xUrl: string | null;
  operatingHours: string | null;
  timezone: string | null;
  weeklySchedule: WeeklySchedule | null;
};

export type BusinessSettings = BusinessDetails & { revision: number; updatedAt: string };

export function getBusinessDetails() {
  return apiRequest<{ settings: BusinessDetails }>("/business-settings", { cache: "no-store" }, {
    includeAuthentication: false,
    retryAfterRefresh: false,
  });
}

export function getBusinessSettings(signal?: AbortSignal) {
  return apiRequest<{ settings: BusinessSettings; timezones: TimezoneOption[] }>("/admin/business-settings", { signal, cache: "no-store" });
}

export function saveBusinessSettings(settings: Omit<BusinessDetails, "operatingHours"> & { revision: number }) {
  return apiRequest<{ settings: BusinessSettings }>("/admin/business-settings", {
    method: "PUT",
    body: JSON.stringify(settings),
  });
}
