import React from 'react';
import type { BrandIcon } from '../../config/syncBrands';

/** Black or white glyph, whichever reads best on the brand colour (same rule as the merchant logos). */
const glyphColour = (hex: string): string => {
  const value = Number.parseInt(hex, 16);
  const [red, green, blue] = [(value >> 16) & 255, (value >> 8) & 255, value & 255];
  const luminance = (0.299 * red + 0.587 * green + 0.114 * blue) / 255;
  return luminance > 0.6 ? 'black' : 'white';
};

/**
 * The brand's official icon in a round avatar: an icon file of public/brands/ (its own background, or a light
 * tile behind a transparent mark), or a Simple Icons glyph on its brand colour (or in its brand colour on the light
 * tile). Decorative: the name is next to it.
 */
export const BrandAvatar: React.FC<{ icon: BrandIcon; size: number }> = ({ icon, size }) => {
  if ('glyph' in icon) {
    const Glyph = icon.glyph;
    return (
      <span aria-hidden="true" className="inline-flex items-center justify-center rounded-full shrink-0 bg-subtle border border-subtle text-secondary ring-1 ring-border" style={{ width: size, height: size }}>
        <Glyph size={Math.round(size * 0.55)} />
      </span>
    );
  }
  if ('simple' in icon) {
    return (
      <span
        aria-hidden="true"
        className={`inline-flex items-center justify-center rounded-full shrink-0 ring-1 ring-border ${icon.onTile ? 'bg-logo-tile' : ''}`}
        style={{ width: size, height: size, backgroundColor: icon.onTile ? undefined : `#${icon.simple.hex}` }}
      >
        <svg viewBox="0 0 24 24" width={Math.round(size * 0.55)} height={Math.round(size * 0.55)} fill={icon.onTile ? `#${icon.simple.hex}` : glyphColour(icon.simple.hex)}>
          <path d={icon.simple.path} />
        </svg>
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`inline-flex items-center justify-center rounded-full shrink-0 overflow-hidden ring-1 ring-border ${icon.padded ? 'bg-logo-tile' : ''}`}
      style={{ width: size, height: size }}
    >
      <img
        src={`/brands/${icon.file}`}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        className={icon.padded ? 'w-3/5 h-3/5 object-contain' : 'w-full h-full object-cover'}
      />
    </span>
  );
};

interface BrandChipProps {
  name: string;
  icon: BrandIcon;
  /** `sm`: the small tags of the home page cards; `md`: the strips of the sync page */
  size?: 'sm' | 'md';
  /** Background of the section the tag sits on: the tag takes the other one, so it always stands out */
  surface?: 'canvas' | 'card';
}

/**
 * Light theme: a grey tag with a firm border on white or light grey sections. Dark themes: the tag takes the
 * opposite depth of its section (darker on a card-coloured section, lighter on the page background).
 */
const MD_SURFACE: Record<NonNullable<BrandChipProps['surface']>, string> = {
  canvas: 'bg-subtle dark:bg-card',
  card: 'bg-subtle dark:bg-canvas',
};

/** A brand as a tag, in the style of the site's other tags (rounded, subtle border): icon, then name. */
export const BrandChip: React.FC<BrandChipProps> = ({ name, icon, size = 'md', surface = 'canvas' }) =>
  size === 'sm' ? (
    <span className="inline-flex items-center gap-1.5 pl-1 pr-2.5 py-1 rounded-full border border-subtle bg-subtle text-secondary text-xs font-semibold whitespace-nowrap">
      <BrandAvatar icon={icon} size={18} />
      {name}
    </span>
  ) : (
    <span className={`inline-flex items-center gap-2.5 pl-1.5 pr-4 py-1.5 rounded-full border border-strong ${MD_SURFACE[surface]} text-sm font-semibold text-primary whitespace-nowrap`}>
      <BrandAvatar icon={icon} size={32} />
      {name}
    </span>
  );
