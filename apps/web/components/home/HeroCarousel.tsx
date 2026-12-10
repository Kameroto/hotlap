"use client";

import Image from "next/image";
import Link from "next/link";
import { ArrowRight, ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type TouchEvent } from "react";

import ProductPrice from "@/components/products/ProductPrice";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type HeroSlide = {
  id: string;
  name: string;
  slug: string;
  category: string;
  price: number;
  compareAtPrice?: number;
  image: { src: string; alt: string };
};

const motionQuery = "(prefers-reduced-motion: reduce)";
const placeholder = "/products/product-placeholder.svg";

function subscribeToMotion(callback: () => void) {
  const query = window.matchMedia(motionQuery);
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
}

function prefersReducedMotion() {
  return window.matchMedia(motionQuery).matches;
}

export default function HeroCarousel({ slides }: { slides: HeroSlide[] }) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [unavailableImages, setUnavailableImages] = useState<string[]>([]);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const previousButton = useRef<HTMLButtonElement>(null);
  const nextButton = useRef<HTMLButtonElement>(null);
  const reducedMotion = useSyncExternalStore(subscribeToMotion, prefersReducedMotion, () => false);
  const hasMultipleSlides = slides.length > 1;
  const autoplay = hasMultipleSlides && !paused && !reducedMotion && !hovered;

  useEffect(() => {
    if (!autoplay) return;

    const timer = window.setInterval(() => {
      setActiveIndex((index) => (index + 1) % slides.length);
    }, 6000);
    return () => window.clearInterval(timer);
  }, [autoplay, slides.length]);

  function goTo(index: number) {
    setPaused(true);
    setActiveIndex((index + slides.length) % slides.length);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!hasMultipleSlides || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      const direction = event.key === "ArrowLeft" ? -1 : 1;
      if (event.target instanceof HTMLAnchorElement) {
        (direction === -1 ? previousButton : nextButton).current?.focus();
      }
      goTo(activeIndex + direction);
    }
  }

  function handleTouchEnd(event: TouchEvent<HTMLDivElement>) {
    const start = touchStart.current;
    touchStart.current = null;
    if (!start || !hasMultipleSlides) return;

    const touch = event.changedTouches[0];
    const x = touch.clientX - start.x;
    const y = touch.clientY - start.y;
    if (Math.abs(x) >= 48 && Math.abs(x) > Math.abs(y)) {
      goTo(activeIndex + (x < 0 ? 1 : -1));
    }
  }

  return (
    <div
      role="region"
      aria-label="Homepage promotions"
      aria-roledescription={hasMultipleSlides ? "carousel" : undefined}
      onFocusCapture={(event) => {
        if (hasMultipleSlides &&
            (!event.target.closest("[data-rotation-control]") || event.target.matches(":focus-visible"))) {
          setPaused(true);
        }
      }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onKeyDown={handleKeyDown}
      className="relative min-w-0 py-8 sm:py-12"
    >
      {hasMultipleSlides && (
        <div className="flex flex-wrap items-center gap-2 pb-1">
          {!reducedMotion && (
            <Button
              type="button"
              size="icon-sm"
              variant="outline"
              data-rotation-control
              className="motion-reduce:hidden"
              aria-label={paused ? "Start promotion autoplay" : "Pause promotion autoplay"}
              onClick={() => setPaused(!paused)}
            >
              {paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
            </Button>
          )}
          <Button ref={previousButton} type="button" size="icon-sm" variant="outline" aria-label="Previous promotion" onClick={() => goTo(activeIndex - 1)}>
            <ChevronLeft aria-hidden="true" />
          </Button>
          <Button ref={nextButton} type="button" size="icon-sm" variant="outline" aria-label="Next promotion" onClick={() => goTo(activeIndex + 1)}>
            <ChevronRight aria-hidden="true" />
          </Button>
          <div role="group" aria-label="Choose a promotion" className="flex flex-wrap">
            {slides.map((slide, index) => (
              <button
                key={slide.id}
                type="button"
                aria-label={`Show promotion ${index + 1} of ${slides.length}: ${slide.name}`}
                aria-current={activeIndex === index ? "true" : undefined}
                onClick={() => goTo(index)}
                className="group grid size-7 place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <span aria-hidden="true" className="size-2.5 rounded-full bg-white/40 group-hover:bg-primary group-aria-[current=true]:bg-primary" />
              </button>
            ))}
          </div>
        </div>
      )}

      <div
        aria-live={autoplay ? "off" : "polite"}
        className="grid min-w-0 grid-cols-[minmax(0,1fr)] touch-pan-y"
        onTouchStart={(event) => {
          if (!hasMultipleSlides) return;
          setPaused(true);
          const touch = event.touches[0];
          touchStart.current = event.touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : null;
        }}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={() => { touchStart.current = null; }}
      >
        {slides.map((slide, index) => (
          <div
            key={slide.id}
            role="group"
            aria-roledescription={hasMultipleSlides ? "slide" : undefined}
            aria-label={hasMultipleSlides ? `${index + 1} of ${slides.length}` : undefined}
            aria-hidden={activeIndex !== index || undefined}
            inert={activeIndex !== index}
            className={cn(
              "col-start-1 row-start-1 grid min-w-0 content-center items-center gap-6 py-6 sm:gap-10 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:py-10",
              activeIndex !== index && "invisible",
            )}
          >
            <div className="min-w-0">
              <p className="hotlap-kicker wrap-anywhere text-primary">{slide.category}</p>
              <h1 className="mt-3 wrap-anywhere text-[clamp(2rem,5vw,4.5rem)] leading-[1.05] font-black tracking-tight">
                {slide.name}
              </h1>
              <div className="mt-5">
                <ProductPrice price={slide.price} compareAtPrice={slide.compareAtPrice} currency="INR" size="large" />
              </div>
              <Link href={`/products/${slide.slug}`} className={cn(buttonVariants({ size: "lg" }), "mt-6 w-fit")}>
                Shop Now
                <ArrowRight aria-hidden="true" />
              </Link>
            </div>

            <div className="relative mx-auto aspect-[4/3] w-full max-w-[38rem] overflow-hidden rounded-2xl border border-white/10 bg-[#101316]">
              <Image
                src={unavailableImages.includes(slide.image.src) ? placeholder : slide.image.src}
                alt={slide.image.alt}
                fill
                loading={index === 0 ? "eager" : "lazy"}
                sizes="(max-width: 640px) calc(100vw - 40px), (max-width: 1023px) 38rem, 52vw"
                className="object-contain p-4 sm:p-8"
                onError={() => {
                  if (slide.image.src !== placeholder && !unavailableImages.includes(slide.image.src)) {
                    setUnavailableImages((images) => [...images, slide.image.src]);
                  }
                }}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
