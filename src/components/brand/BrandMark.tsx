import React from 'react';
import { Hexagon } from 'lucide-react';

type BrandMarkSize = 'sm' | 'md' | 'lg';

/** Tile side, corner radius and hexagon size for each use: footer, navigation, sign-in screens. */
const SIZES: Record<BrandMarkSize, { tile: string; icon: number }> = {
    sm: { tile: 'w-7 h-7 rounded-lg', icon: 16 },
    md: { tile: 'w-8 h-8 rounded-lg', icon: 18 },
    lg: { tile: 'w-12 h-12 rounded-xl', icon: 24 },
};

interface BrandMarkProps {
    size?: BrandMarkSize;
    className?: string;
}

/**
 * The GlassFolio mark: the logo's blue square turned 45°, holding a white hexagon. One component for every
 * place it appears (TGLA-339), flat: no glow, no pulse, no hover scale. Decorative: the name next to it
 * (or the link's title) carries the meaning.
 */
export const BrandMark: React.FC<BrandMarkProps> = ({ size = 'md', className = '' }) => {
    const { tile, icon } = SIZES[size];
    return (
        <span aria-hidden="true" className={`${tile} bg-brand-static inline-flex items-center justify-center rotate-45 shrink-0 ${className}`}>
            <Hexagon size={icon} fill="currentColor" className="-rotate-45 text-logo-mark" />
        </span>
    );
};

export default BrandMark;
