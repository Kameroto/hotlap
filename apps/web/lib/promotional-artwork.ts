export type PromotionalArtwork = {
  src: string;
  alt: string;
  position?: string;
  mobilePosition?: string;
  credit?: string;
};

const developmentCredit = "AI-generated development artwork";

function heroArtwork(slug: string, alt: string, mobilePosition: string): PromotionalArtwork {
  return {
    src: `/images/hero/${slug}.webp`, alt, mobilePosition,
    credit: developmentCredit,
  };
}

export const heroArtworkBySlug: ReadonlyMap<string, PromotionalArtwork> = new Map([
  ["mjx-hyper-go-14301", heroArtwork("mjx-hyper-go-14301", "Illustration of an MJX RC vehicle on a dusk circuit", "right center")],
  ["wltoys-124019", heroArtwork("wltoys-124019", "Illustration of a WLtoys RC buggy on a dusk circuit", "right center")],
  ["hardcase-lipo-battery-5200mah", heroArtwork("hardcase-lipo-battery-5200mah", "Illustration of a hardcase battery in a pit workspace with other equipment for context", "right center")],
  ["adjustable-rc-car-stand", heroArtwork("adjustable-rc-car-stand", "Illustration of an RC maintenance stand in a pit workspace", "78% center")],
  ["mjx-hyper-go-14304", heroArtwork("mjx-hyper-go-14304", "Illustration of an MJX rally car on a dusk circuit", "right center")],
  ["mjx-hyper-go-16208", heroArtwork("mjx-hyper-go-16208", "Illustration of an MJX off-road RC truck on a dusk course", "right center")],
  ["wltoys-144001", heroArtwork("wltoys-144001", "Illustration of a WLtoys RC racing buggy on a dusk circuit", "right center")],
  ["udi-1601", heroArtwork("udi-1601", "Illustration of a UDI RC drift car on a dusk circuit", "right center")],
  ["fms-fcx24-power-wagon", heroArtwork("fms-fcx24-power-wagon", "Illustration of an FMS RC crawler on a dusk course", "right center")],
]);

export const categoryArtworkBySlug: ReadonlyMap<string, string> = new Map([
  ["rc-cars", "/images/categories/rc-cars.webp"],
  ["batteries-chargers", "/images/categories/batteries-chargers.webp"],
  ["3d-printed-accessories", "/images/categories/3d-printed-accessories.webp"],
]);
