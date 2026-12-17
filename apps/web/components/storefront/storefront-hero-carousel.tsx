"use client";

import Image from "next/image";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useRef, useState, type KeyboardEvent, type TouchEvent } from "react";
import type { StorefrontHeroSlide } from "@/lib/storefront-hero";
import styles from "./storefront-hero-carousel.module.css";

export function StorefrontHeroCarousel({
  slides,
}: {
  slides: readonly StorefrontHeroSlide[];
}) {
  const [index, setIndex] = useState(0);
  const [settled, setSettled] = useState<ReadonlySet<string>>(() => new Set());
  const touchStart = useRef<{ id: number; x: number; y: number } | null>(null);
  const slide = slides[index] ?? slides[0];
  if (!slide) return null;
  const multiple = slides.length > 1;

  function step(direction: -1 | 1) {
    setIndex(
      (current) => (current + direction + slides.length) % slides.length,
    );
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    switch (event.key) {
      case "ArrowLeft":
        step(-1);
        break;
      case "ArrowRight":
        step(1);
        break;
      case "Home":
        setIndex(0);
        break;
      case "End":
        setIndex(slides.length - 1);
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  function handleTouchStart(event: TouchEvent<HTMLDivElement>) {
    const touch = event.touches.length === 1 ? event.touches[0] : undefined;
    touchStart.current = touch
      ? { id: touch.identifier, x: touch.clientX, y: touch.clientY }
      : null;
  }

  function handleTouchEnd(event: TouchEvent<HTMLDivElement>) {
    const start = touchStart.current;
    touchStart.current = null;
    if (!start) return;
    const touch = Array.from(event.changedTouches).find(
      ({ identifier }) => identifier === start.id,
    );
    if (!touch) return;
    const horizontal = touch.clientX - start.x;
    const vertical = touch.clientY - start.y;
    if (
      Math.abs(horizontal) >= 40 &&
      Math.abs(horizontal) > Math.abs(vertical) * 1.25
    )
      step(horizontal < 0 ? 1 : -1);
  }

  function markSettled(url: string) {
    setSettled((current) =>
      current.has(url) ? current : new Set(current).add(url),
    );
  }

  return (
    <section
      className={`store-hero-visual ${styles.carousel}`}
      aria-label="Photos de la collection"
      aria-roledescription={multiple ? "carrousel" : undefined}
      onKeyDown={multiple ? handleKeyDown : undefined}
    >
      <div
        className={styles.media}
        onTouchStart={multiple ? handleTouchStart : undefined}
        onTouchEnd={multiple ? handleTouchEnd : undefined}
        onTouchCancel={() => {
          touchStart.current = null;
        }}
      >
        {!settled.has(slide.url) && (
          <span className="store-image-skeleton" aria-hidden="true" />
        )}
        <Image
          key={slide.url}
          src={slide.url}
          alt={slide.alt}
          width={slide.width}
          height={slide.height}
          sizes="(max-width: 760px) calc(100vw - 36px), (max-width: 1320px) 46vw, 600px"
          loading="eager"
          fetchPriority={index === 0 ? "high" : undefined}
          className={styles.image}
          style={{ objectPosition: slide.objectPosition }}
          draggable={false}
          onLoad={() => markSettled(slide.url)}
          onError={() => markSettled(slide.url)}
        />
      </div>
      {multiple && (
        <>
          <button
            type="button"
            className={`${styles.arrow} ${styles.previous}`}
            aria-label="Photo précédente"
            onClick={() => step(-1)}
          >
            <ChevronLeft size={22} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={`${styles.arrow} ${styles.next}`}
            aria-label="Photo suivante"
            onClick={() => step(1)}
          >
            <ChevronRight size={22} aria-hidden="true" />
          </button>
          <div
            className={styles.dots}
            role="group"
            aria-label="Choisir une photo"
          >
            {slides.map(({ url }, slideIndex) => (
              <button
                key={url}
                type="button"
                className={styles.dot}
                aria-label={`Afficher la photo ${slideIndex + 1}`}
                aria-current={slideIndex === index ? "true" : undefined}
                onClick={() => setIndex(slideIndex)}
              />
            ))}
          </div>
          <span className="store-sr-only" role="status">
            Photo {index + 1} sur {slides.length} · {slide.alt}
          </span>
        </>
      )}
    </section>
  );
}
