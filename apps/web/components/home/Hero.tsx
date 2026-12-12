import { connection } from "next/server";

import { productDetailPath } from "@/lib/product-variants";
import { getAllProducts } from "@/lib/products";
import { getPublicPromotions } from "@/lib/api/promotions";
import type { Product } from "@/types/product";
import { heroArtworkBySlug } from "@/lib/promotional-artwork";

import HeroCarousel, { type HeroSlide } from "./HeroCarousel";

function productSlide(product: Product, id: string): HeroSlide {
  return {
    id,
    name: product.name,
    href: productDetailPath(product.slug, product.selectedVariantId),
    brand: product.brand,
    category: product.category.name,
    price: product.price,
    compareAtPrice: product.compareAtPrice,
    artwork: heroArtworkBySlug.get(product.slug),
  };
}

export default async function Hero() {
  await connection();
  const promotions = await getPublicPromotions().catch(() => null);
  const slides: HeroSlide[] = promotions?.banners.map(banner => ({
    ...productSlide(banner.product, banner.id),
    name: banner.heading,
    description: banner.description,
    ctaLabel: banner.ctaLabel,
    artwork: [...heroArtworkBySlug.values()].find(art => art.src === banner.imageUrl),
  })) ?? [];
  if (promotions?.initialized === false) {
    const catalogue = await getAllProducts({ inStock: true, sort: "featured", pageSize: heroArtworkBySlug.size })
      .catch(() => null);
    slides.push(...(catalogue?.products ?? [])
      .filter(product => product.isInStock && product.stockQuantity > 0)
      .map(product => ({ ...productSlide(product, product.id), description: "", ctaLabel: "Shop Now" })));
  }

  return (
    <section aria-label="Storefront hero">
      <HeroCarousel key={slides.map(slide => slide.id).join(",")} slides={slides} />
    </section>
  );
}
