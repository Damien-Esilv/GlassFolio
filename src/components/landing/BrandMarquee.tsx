import React, { useRef, useState } from 'react';
import { m, useAnimationFrame, useInView, useMotionValue, useReducedMotion } from 'motion/react';
import { BrandChip } from './BrandChip';
import type { BrandIcon } from '../../config/syncBrands';
import { LANDING_MARQUEE_SECONDS_PER_ITEM } from '../../constants/animations';

export interface MarqueeBrand {
  key: string;
  name: string;
  icon: BrandIcon;
}

/** A short list is written several times per copy, so one copy is always wider than the screen. */
const MIN_CHIPS_PER_COPY = 14;

interface BrandMarqueeProps {
  brands: readonly MarqueeBrand[];
  /** Accessible name of the list (read once) */
  label: string;
  /** 1 moves to the left, -1 to the right */
  direction?: 1 | -1;
  /** Background the edges fade into: the colour of the section the strip sits in */
  fade?: 'canvas' | 'card';
}

const FADE: Record<NonNullable<BrandMarqueeProps['fade']>, [string, string]> = {
  canvas: ['bg-gradient-to-r from-canvas to-transparent', 'bg-gradient-to-l from-canvas to-transparent'],
  card: ['bg-gradient-to-r from-card to-transparent', 'bg-gradient-to-l from-card to-transparent'],
};

/**
 * Brand strip of the sync page (TGLA-263), from one edge of the screen to the other. The brands are written
 * twice side by side and slide by one copy before starting over, so the loop has no seam; it only moves on
 * screen and stops under the pointer. Each brand is read once by assistive technologies. When the system asks
 * for less motion, the brands are laid out as a still, centred list.
 */
export const BrandMarquee: React.FC<BrandMarqueeProps> = ({ brands, label, direction = 1, fade = 'canvas' }) => {
  const prefersReducedMotion = useReducedMotion();
  const containerRef = useRef<HTMLDivElement>(null);
  const firstCopyRef = useRef<HTMLDivElement>(null);
  const secondCopyRef = useRef<HTMLDivElement>(null);
  const inView = useInView(containerRef, { amount: 0.1 });
  const [hovered, setHovered] = useState(false);
  const x = useMotionValue(0);
  const repeats = Math.max(1, Math.ceil(MIN_CHIPS_PER_COPY / Math.max(1, brands.length)));
  const chipsPerCopy = brands.length * repeats;

  useAnimationFrame((_, delta) => {
    if (prefersReducedMotion || hovered || !inView || !firstCopyRef.current || !secondCopyRef.current) return;
    const period = secondCopyRef.current.offsetLeft - firstCopyRef.current.offsetLeft;
    if (period <= 0) return;
    const pixelsPerSecond = period / (chipsPerCopy * LANDING_MARQUEE_SECONDS_PER_ITEM);
    let next = x.get() - direction * pixelsPerSecond * (delta / 1000);
    if (next <= -period) next += period;
    if (next > 0) next -= period;
    x.set(next);
  });

  if (prefersReducedMotion) {
    return (
      <ul aria-label={label} className="flex flex-wrap justify-center gap-3 px-4 sm:px-6 lg:px-8">
        {brands.map((brand) => (
          <li key={brand.key}>
            <BrandChip name={brand.name} icon={brand.icon} surface={fade} />
          </li>
        ))}
      </ul>
    );
  }

  const copy = (hidden: boolean): React.ReactNode =>
    Array.from({ length: repeats }, (_, round) =>
      brands.map((brand) => (
        <li key={`${round}-${brand.key}`} aria-hidden={hidden || round > 0 ? true : undefined}>
          <BrandChip name={brand.name} icon={brand.icon} surface={fade} />
        </li>
      ))
    );

  return (
    <div
      ref={containerRef}
      className="relative w-full overflow-hidden py-1"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
    >
      <m.div className="flex w-max gap-3" style={{ x }}>
        <div ref={firstCopyRef}>
          <ul aria-label={label} className="flex gap-3">
            {copy(false)}
          </ul>
        </div>
        <div ref={secondCopyRef} aria-hidden="true">
          <ul className="flex gap-3">{copy(true)}</ul>
        </div>
      </m.div>
      <span aria-hidden="true" className={`pointer-events-none absolute inset-y-0 left-0 w-10 sm:w-24 ${FADE[fade][0]}`} />
      <span aria-hidden="true" className={`pointer-events-none absolute inset-y-0 right-0 w-10 sm:w-24 ${FADE[fade][1]}`} />
    </div>
  );
};
