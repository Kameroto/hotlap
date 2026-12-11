"use client";

import Image from "next/image";
import { useState } from "react";

import ProductBadges from "@/components/products/ProductBadges";
import {
  cn,
} from "@/lib/utils";
import type { ProductBadge } from "@/types/product";

type ProductImageProps = {
  src?: string;
  alt: string;
  badges?: ProductBadge[];
  isSoldOut?: boolean;
  variant?:
    | "default"
    | "thumbnail";
};

const placeholderImage = "/products/product-placeholder.svg";

export default function ProductImage({
  src,
  alt,
  badges = [],
  isSoldOut = false,
  variant = "default",
}: ProductImageProps) {
  const [failedSource, setFailedSource] = useState<string>();
  const imageSource = !src || src === failedSource ? placeholderImage : src;
  const themed = imageSource.startsWith("/products/themed/");

  return (
    <div
      className={cn(
        "relative overflow-hidden", themed ? "bg-[#0e0e0e]" : "bg-muted",
        variant === "thumbnail"
          ? "h-full w-full"
          : "aspect-[4/3]",
      )}
    >
      <Image
        src={imageSource}
        alt={alt}
        fill
        sizes={
          variant === "thumbnail"
            ? "72px"
            : "(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 25vw"
        }
        className={cn(
          "object-contain transition-transform duration-300 group-hover:scale-105",
          isSoldOut && "grayscale",
          !themed && (variant === "thumbnail" ? "p-2" : "p-6"),
        )}
        onError={() => setFailedSource(imageSource)}
      />

      {(badges.length > 0 || isSoldOut) && (
        <div className="absolute top-4 left-4 z-10">
          <ProductBadges badges={badges} isSoldOut={isSoldOut} />
        </div>
      )}
    </div>
  );
}
