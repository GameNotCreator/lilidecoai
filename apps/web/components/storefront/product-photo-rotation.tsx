"use client";

import { useRef, useState, type PointerEvent } from "react";
import type { StorefrontProduct } from "@/lib/storefront";

type Photos = NonNullable<StorefrontProduct["rotationPhotos"]>;
type Angle = keyof Photos;
const orbit: readonly Angle[] = ["front", "three_quarter", "side", "back"];
const angles: readonly Angle[] = [...orbit, "top", "detail"];
const angleLabels: Record<Angle, string> = {
  front: "Face",
  three_quarter: "Trois-quarts",
  side: "Côté",
  back: "Arrière",
  top: "Dessus",
  detail: "Détail",
};

export function ProductPhotoRotation({ name, photos }: { name: string; photos: Photos }) {
  const [angle, setAngle] = useState<Angle>("front");
  const [loaded, setLoaded] = useState<Partial<Record<Angle, boolean>>>({});
  const drag = useRef<{ pointerId: number; startX: number; startAngle: Angle; steps: number } | null>(null);

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !event.isPrimary) return;
    drag.current = { pointerId: event.pointerId, startX: event.clientX, startAngle: angle, steps: 0 };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const steps = Math.trunc((gesture.startX - event.clientX) / 48);
    if (steps === gesture.steps) return;
    gesture.steps = steps;
    const start = Math.max(0, orbit.indexOf(gesture.startAngle));
    const next = (start + steps % orbit.length + orbit.length) % orbit.length;
    setAngle(steps === 0 ? gesture.startAngle : orbit[next]!);
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointerId === event.pointerId) drag.current = null;
  }

  return (
    <figure className="store-photo-rotation">
      <div
        className="store-product-image store-photo-rotation-media"
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onLostPointerCapture={endDrag}
      >
        {loaded[angle] === undefined && <span className="store-image-skeleton" aria-hidden="true" />}
        {loaded[angle] === false && (
          <span className="store-image-placeholder" role="status">Cette photo est indisponible.</span>
        )}
        {angles.map((item) => (
          // eslint-disable-next-line @next/next/no-img-element -- published assets use the existing WebP delivery route.
          <img
            key={item}
            src={photos[item]}
            alt={`${name} — ${angleLabels[item]}`}
            width={800}
            height={800}
            loading={orbit.includes(item) ? "eager" : "lazy"}
            decoding="async"
            hidden={angle !== item || loaded[item] === false}
            draggable={false}
            onLoad={() => setLoaded((current) => ({ ...current, [item]: true }))}
            onError={() => setLoaded((current) => ({ ...current, [item]: false }))}
          />
        ))}
      </div>
      <figcaption>
        <p>Faites glisser la photo ou choisissez un angle.</p>
        <div className="store-gallery-controls store-photo-rotation-angles" role="group" aria-label="Angles du produit">
          {angles.map((item) => (
            <button key={item} type="button" aria-pressed={angle === item} onClick={() => setAngle(item)}>
              {angleLabels[item]}
            </button>
          ))}
        </div>
      </figcaption>
    </figure>
  );
}
