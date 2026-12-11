import { connection } from "next/server";

import { productDetailPath } from "@/lib/product-variants";
import { getAllProducts } from "@/lib/products";
import { heroArtworkBySlug } from "@/lib/promotional-artwork";

import HeroCarousel, { type HeroSlide } from "./HeroCarousel";

export default async function Hero() {
  // Read stock and prices per request instead of holding a build-time snapshot.
  await connection();
  const catalogue = await getAllProducts({ inStock: true, sort: "featured", pageSize: 5 })
    .catch(() => null);
  const slides = (catalogue?.products ?? [])
    .filter((product) => product.isInStock && product.stockQuantity > 0)
    .map((product): HeroSlide => ({
      id: product.id,
      name: product.name,
      href: productDetailPath(product.slug, product.selectedVariantId),
      brand: product.brand,
      category: product.category.name,
      price: product.price,
      compareAtPrice: product.compareAtPrice,
      artwork: heroArtworkBySlug.get(product.slug),
    }));

  return (
    <section aria-label="Storefront hero">
      <HeroCarousel key={slides.map((slide) => slide.id).join(",")} slides={slides} />
    </section>
  );
}
