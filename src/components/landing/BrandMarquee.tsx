import React from 'react';
import { BrandChip } from './BrandChip';
import type { BrandIcon } from '../../config/syncBrands';

export interface MarqueeBrand {
  key: string;
  name: string;
  icon: BrandIcon;
}

interface BrandMarqueeProps {
  brands: readonly MarqueeBrand[];
  /** Accessible name of the list (read once) */
  label: string;
  /** Background of the section the list sits in, so the chips use the matching surface */
  fade?: 'canvas' | 'card';
}

/**
 * Brand list of the sync page (TGLA-263). Since E24 (TGLA-346) it is a still, centred list of chips: a
 * statement of who is supported, read at a glance, instead of a strip sliding across the screen.
 */
export const BrandMarquee: React.FC<BrandMarqueeProps> = ({ brands, label, fade = 'canvas' }) => (
  <ul aria-label={label} className="flex flex-wrap justify-center gap-3 px-4 sm:px-6 lg:px-8">
    {brands.map((brand) => (
      <li key={brand.key}>
        <BrandChip name={brand.name} icon={brand.icon} surface={fade} />
      </li>
    ))}
  </ul>
);

export default BrandMarquee;
