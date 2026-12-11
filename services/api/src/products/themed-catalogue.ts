export const themedCatalogue = [
  { slug: "mjx-hyper-go-14301", sku: "HL-MJX-14301", name: "MJX Hyper Go 14301", category: "rc-cars" },
  { slug: "wltoys-124019", sku: "HL-WLT-124019", name: "WLtoys 124019", category: "rc-cars" },
  { slug: "hardcase-lipo-battery-5200mah", sku: "HL-BAT-5200", name: "Hardcase LiPo Battery 5200mAh", category: "batteries-chargers" },
  { slug: "adjustable-rc-car-stand", sku: "HL-3D-STAND-001", name: "Adjustable RC Car Stand", category: "3d-printed-accessories" },
].map(product => ({
  ...product,
  legacyUrl: `/products/${product.slug}-01-primary.webp`,
  legacyAlt: `Generic development image for ${product.name}`,
  url: `/products/themed/${product.slug}.webp`,
  alt: `AI-generated development artwork for ${product.name}`,
}));

type Identity = { slug: string; sku: string };
type Image = { url: string; alt: string };

export function themedProductImage<T extends Image>(product: Identity, image: T): T {
  const artwork = themedCatalogue.find(entry =>
    entry.slug === product.slug && entry.sku === product.sku && entry.legacyUrl === image.url);
  return artwork ? { ...image, url: artwork.url, alt: artwork.alt } : image;
}

// Base order lines from before snapshots used the product's live primary image.
// Keep their legacy media when the known development artwork is refreshed.
export function legacyOrderImage(product: Identity, image: Image | undefined): Image | undefined {
  if (!image) return undefined;
  const artwork = themedCatalogue.find(entry =>
    entry.slug === product.slug && entry.sku === product.sku && entry.url === image.url);
  return artwork ? { url: artwork.legacyUrl, alt: artwork.legacyAlt } : image;
}
