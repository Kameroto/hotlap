import { cache } from "react";
import { getBusinessDetails } from "@/lib/api/business-settings";

export const loadBusinessDetails = cache(async () => {
  try {
    return (await getBusinessDetails()).settings;
  } catch {
    return null;
  }
});
