import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";

import Container from "@/components/layout/Container";
import Section from "@/components/layout/Section";
import SectionHeading from "@/components/ui/SectionHeading";
import { getCategories } from "@/lib/api/categories";
import type { Category } from "@/lib/api/types";
import { categoryArtworkBySlug } from "@/lib/promotional-artwork";

export default async function ShopByCategory() {
  const categories = await getCategories()
    .then(response => response.categories.filter(category => category.productCount > 0))
    .catch(() => []);

  if (!categories.length) return null;

  return (
    <div id="shop-by-category" className="min-w-0 scroll-mt-24">
      <Section className="bg-[#0c0f12]">
        <Container>
          <SectionHeading title="Shop by Category" />
          <div className="mt-7 grid min-w-0 gap-4 md:grid-cols-2 lg:grid-cols-3 lg:gap-6">
            {categories.map(category => <CategoryCard key={category.id} category={category} />)}
          </div>
          {categories.some(category => categoryArtworkBySlug.has(category.slug)) && (
            <p className="mt-3 text-xs text-muted-foreground">Category artwork is AI-generated.</p>
          )}
        </Container>
      </Section>
    </div>
  );
}

function CategoryCard({ category }: { category: Category }) {
  const artwork = categoryArtworkBySlug.get(category.slug);

  return (
    <Link
      href={`/products?category=${encodeURIComponent(category.slug)}`}
      className="group relative isolate flex aspect-[4/3] min-h-54 min-w-0 items-end overflow-hidden rounded-2xl bg-[#182029] p-5 text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary sm:p-6"
    >
      {artwork && (
        <Image src={artwork} alt="" fill sizes="(max-width: 767px) 100vw, (max-width: 1023px) 50vw, 33vw"
          className="object-cover motion-safe:transition-transform motion-safe:duration-500 motion-safe:group-hover:scale-105" />
      )}
      <div aria-hidden="true" className="absolute inset-0 bg-linear-to-t from-black via-black/60 to-black/5" />
      <div className="relative flex w-full min-w-0 items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="mb-2 text-sm font-semibold text-orange-200">
            {category.productCount} {category.productCount === 1 ? "product" : "products"}
          </p>
          <h3 className="wrap-anywhere text-2xl leading-tight text-white">{category.name}</h3>
        </div>
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-black/55 group-hover:bg-primary group-hover:text-primary-foreground">
          <ArrowUpRight aria-hidden="true" className="size-4" />
        </span>
      </div>
    </Link>
  );
}
