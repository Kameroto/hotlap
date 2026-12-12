"use client";

import Image from "next/image";
import Link from "next/link";
import { ArrowRight, ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import {
  useEffect, useRef, useState, useSyncExternalStore,
  type CSSProperties, type KeyboardEvent, type TouchEvent,
} from "react";

import { buttonVariants } from "@/components/ui/button";
import { formatCurrency } from "@/lib/format-currency";
import type { PromotionalArtwork } from "@/lib/promotional-artwork";
import { cn } from "@/lib/utils";

import styles from "./HeroCarousel.module.css";

export type HeroSlide = {
  id: string;
  name: string;
  description?: string;
  ctaLabel?: string;
  href: string;
  brand: string;
  category: string;
  price: number;
  compareAtPrice: number | null;
  artwork?: PromotionalArtwork | undefined;
};

const trackArtwork: PromotionalArtwork = {
  src: "/images/home/illustrative-circuit-at-dusk.webp",
  alt: "Illustrative motorsport circuit at dusk",
  mobilePosition: "71% center",
  credit: "Illustrative backdrop",
};

const motionQuery = "(prefers-reduced-motion: reduce)";
const autoplayDelay = 5000;

function subscribeToMotion(callback: () => void) {
  const query = window.matchMedia(motionQuery);
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
}

function prefersReducedMotion() {
  return window.matchMedia(motionQuery).matches;
}

function HeroCopy({ slide }: { slide: HeroSlide | null }) {
  return (
    <div className={styles.copy}>
      <p className={styles.wordmark}>
        <span className="sr-only">HotLap</span>
        <span aria-hidden="true">HOTL<span className={styles.accent}>A</span>P</span>
      </p>
      <p className={styles.eyebrow}>
        {slide ? `${slide.brand} · ${slide.category}` : "RC cars · Batteries · Accessories"}
      </p>
      <h1 className={styles.title}>{slide?.name ?? "RC Starts Here."}</h1>
      {slide?.description && <p className={styles.description}>{slide.description}</p>}
      {slide && (
        <p className={styles.price}>
          <strong><span className="sr-only">Current price </span><span>{formatCurrency(slide.price)}</span></strong>
          {slide.compareAtPrice !== null && slide.compareAtPrice > slide.price && (
            <del><span className="sr-only">Original price </span><span>{formatCurrency(slide.compareAtPrice)}</span></del>
          )}
        </p>
      )}
      <div className={styles.actions}>
        <Link
          href={slide?.href ?? "/products"}
          className={cn(buttonVariants({ size: "lg" }), styles.primary, "motion-reduce:transition-none")}
        >
          {slide ? slide.ctaLabel ?? "Shop Now" : "Explore the catalogue"}
          <ArrowRight aria-hidden="true" />
        </Link>
        <Link href={slide ? "/products" : "/events"} className={styles.secondary}>
          {slide ? "Explore the catalogue" : "Explore Events"}
        </Link>
      </div>
    </div>
  );
}

type SlidePosition = { active: number; previous: number | null; direction: -1 | 1 };

function move(position: SlidePosition, index: number, direction: -1 | 1): SlidePosition {
  return position.active === index ? position : { active: index, previous: position.active, direction };
}

export default function HeroCarousel({ slides }: { slides: HeroSlide[] }) {
  const [position, setPosition] = useState<SlidePosition>({ active: 0, previous: null, direction: 1 });
  const [paused, setPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [unavailableImages, setUnavailableImages] = useState<string[]>([]);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const previousButton = useRef<HTMLButtonElement>(null);
  const pagination = useRef<HTMLDivElement>(null);
  const nextButton = useRef<HTMLButtonElement>(null);
  const reducedMotion = useSyncExternalStore(subscribeToMotion, prefersReducedMotion, () => false);
  const count = slides.length;
  const multiple = count > 1;
  const autoplay = multiple && !paused && !reducedMotion && !hovered;

  useEffect(() => {
    if (!autoplay) return;
    const timer = window.setInterval(() => {
      setPosition((current) => move(current, (current.active + 1) % count, 1));
    }, autoplayDelay);
    return () => window.clearInterval(timer);
  }, [autoplay, count]);

  useEffect(() => {
    const list = pagination.current;
    const dot = list?.children.item(position.active);
    if (!list || !(dot instanceof HTMLElement) || list.scrollWidth <= list.clientWidth) return;
    const left = dot.offsetLeft - list.clientWidth / 2 + dot.offsetWidth / 2;
    list.scrollLeft = left;
  }, [position.active]);

  function navigate(direction: -1 | 1) {
    setPaused(true);
    setPosition((current) => move(current, (current.active + direction + count) % count, direction));
  }

  function select(index: number) {
    setPaused(true);
    setPosition((current) => move(current, index, index < current.active ? -1 : 1));
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!multiple || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;

    event.preventDefault();
    const direction = event.key === "ArrowLeft" ? -1 : 1;
    if (event.target instanceof HTMLAnchorElement) {
      (direction === -1 ? previousButton : nextButton).current?.focus();
    }
    navigate(direction);
  }

  function handleTouchEnd(event: TouchEvent<HTMLDivElement>) {
    const start = touchStart.current;
    const touch = event.changedTouches[0];
    touchStart.current = null;
    if (!start || !touch || !multiple) return;

    const x = touch.clientX - start.x;
    const y = touch.clientY - start.y;
    if (Math.abs(x) >= 48 && Math.abs(x) > Math.abs(y)) navigate(x < 0 ? 1 : -1);
  }

  return (
    <div
      role="region"
      aria-label="Homepage promotions"
      aria-roledescription={multiple ? "carousel" : undefined}
      onFocusCapture={(event) => {
        if (multiple &&
            (!event.target.closest("[data-rotation-control]") || event.target.matches(":focus-visible"))) {
          setPaused(true);
        }
      }}
      onPointerEnter={(event) => { if (event.pointerType === "mouse") setHovered(true); }}
      onPointerLeave={(event) => { if (event.pointerType === "mouse") setHovered(false); }}
      onKeyDown={handleKeyDown}
      className={styles.carousel}
    >
      {multiple && (
        <>
          {!reducedMotion && (
            <button
              type="button"
              data-rotation-control
              className={cn(styles.control, styles.rotation)}
              aria-label={paused ? "Start promotion autoplay" : "Pause promotion autoplay"}
              onClick={() => setPaused((current) => !current)}
            >
              {paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
            </button>
          )}
          <button ref={previousButton} type="button"
            className={cn(styles.control, styles.arrow, styles.previous)}
            aria-label="Previous promotion" onClick={() => navigate(-1)}>
            <ChevronLeft aria-hidden="true" />
          </button>
          <button ref={nextButton} type="button"
            className={cn(styles.control, styles.arrow, styles.next)}
            aria-label="Next promotion" onClick={() => navigate(1)}>
            <ChevronRight aria-hidden="true" />
          </button>
          <div ref={pagination} role="group" aria-label="Choose a promotion" className={styles.pagination}>
            {slides.map((slide, index) => (
              <button
                key={slide.id}
                type="button"
                aria-label={`Show promotion ${index + 1} of ${count}: ${slide.name}`}
                aria-current={position.active === index ? "true" : undefined}
                onClick={() => select(index)}
              >
                <span aria-hidden="true" />
              </button>
            ))}
          </div>
        </>
      )}

      <div
        aria-live={autoplay ? "off" : "polite"}
        className={styles.stage}
        style={{ "--slide-enter": `${position.direction * 100}%`, "--slide-exit": `${position.direction * -100}%` } as CSSProperties}
        onTouchStart={(event) => {
          if (!multiple) return;
          const touch = event.touches.length === 1 && event.touches[0];
          touchStart.current = touch ? { x: touch.clientX, y: touch.clientY } : null;
        }}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={() => { touchStart.current = null; }}
      >
        {(count ? slides : [null]).map((slide, index) => {
          const active = position.active === index;
          const artwork = slide?.artwork && !unavailableImages.includes(slide.artwork.src) ? slide.artwork : trackArtwork;

          return (
            <div
              key={slide?.id ?? "catalogue"}
              role={multiple ? "group" : undefined}
              aria-roledescription={multiple ? "slide" : undefined}
              aria-label={multiple ? `${index + 1} of ${count}` : undefined}
              aria-hidden={!active || undefined}
              inert={!active}
              className={styles.slide}
              data-slide-state={active
                ? position.previous === null ? "active" : "entering"
                : position.previous === index ? "leaving" : "inactive"}
              style={{ "--artwork-position": artwork.position, "--artwork-mobile-position": artwork.mobilePosition } as CSSProperties}
              data-dedicated-artwork={artwork !== trackArtwork || undefined}
            >
              {!unavailableImages.includes(artwork.src) && (
                <div className={styles.artworkFrame}>
                  <Image
                    key={artwork.src}
                    src={artwork.src}
                    alt={artwork.alt}
                    fill
                    fetchPriority={index === 0 ? "high" : undefined}
                    loading={index === 0 ? "eager" : "lazy"}
                    sizes="100vw"
                    className={styles.artwork}
                    onError={() => setUnavailableImages((current) =>
                      current.includes(artwork.src) ? current : [...current, artwork.src])}
                  />
                </div>
              )}
              <div aria-hidden="true" className={styles.shade} />
              {artwork.credit && <p className={styles.credit}>{artwork.credit}</p>}
              <HeroCopy slide={slide} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
