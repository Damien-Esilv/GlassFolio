import type { LucideIcon } from 'lucide-react';
import {
    BondMark, CashMark, CollectibleMark, CryptoMark, EquityMark, EtfMark, MetalMark, OtherAssetMark,
    PrivateEquityMark, RealEstateMark, VehicleMark,
} from '../components/icons/assets/marks';
import { getAssetStableColor } from './themeTokens';

export interface AssetClassConfig {
    id: string;              // Canonical ID (e.g. 'Equities', 'ETFs', 'Crypto', 'Cash', 'Other')
    i18nKey: string;         // Translation key under portfolio:categories (e.g. 'equities', 'etfs', 'crypto', 'cash', 'other')
    icon: LucideIcon;        // The class's own mark (src/components/icons/assets/marks.ts)
    color: string;           // Color key ('accent-blue', 'accent-purple', 'accent-amber', 'accent-green', 'accent-cyan')
    hex: string;             // CSS Variable for SVG / Recharts charts (e.g. 'var(--color-accent-blue)')
    bgClass: string;         // Tailwind semantic background class ('bg-accent-blue/10', etc.)
    textClass: string;       // Tailwind semantic text class ('text-accent-blue', etc.)
    matchingTypes: string[]; // Variations of position/instrument types that map to this asset class
    illiquid?: boolean;      // Takes months to sell; estimated once in a while, so left out of the best/worst performers by default
}

export const DEFAULT_OTHER_CONFIG: AssetClassConfig = {
    id: 'Other',
    i18nKey: 'other',
    icon: OtherAssetMark,
    color: 'accent-cyan',
    hex: 'var(--color-accent-cyan)',
    bgClass: 'bg-accent-cyan/10',
    textClass: 'text-accent-cyan',
    matchingTypes: ['Other', 'other', 'Autre', 'autre', 'Divers', 'divers', 'Commodity', 'Commodities']
};

/**
 * Tailwind only generates class names it finds written out in full, so the accents of the E34 classes are
 * spelled here rather than built from a template string (which left their icons and dots colourless).
 */
const ACCENT_UTILITIES = {
    indigo: { bgClass: 'bg-accent-indigo/10', textClass: 'text-accent-indigo' },
    gold: { bgClass: 'bg-accent-gold/10', textClass: 'text-accent-gold' },
    orange: { bgClass: 'bg-accent-orange/10', textClass: 'text-accent-orange' },
    fuchsia: { bgClass: 'bg-accent-fuchsia/10', textClass: 'text-accent-fuchsia' },
    slate: { bgClass: 'bg-accent-slate/10', textClass: 'text-accent-slate' },
    teal: { bgClass: 'bg-accent-teal/10', textClass: 'text-accent-teal' },
} as const;

/** A class with its own accent token (declared once per theme in src/index.css). */
const accentClass = (id: string, i18nKey: string, icon: LucideIcon, accent: keyof typeof ACCENT_UTILITIES, matchingTypes: string[], illiquid = false): AssetClassConfig => ({
    id,
    i18nKey,
    icon,
    color: `accent-${accent}`,
    hex: `var(--color-accent-${accent})`,
    ...ACCENT_UTILITIES[accent],
    matchingTypes,
    illiquid,
});

/**
 * Classes added with E34 (TGLA-275): what an asset is. How it is valued (market, reference price, estimate,
 * value entered by hand) is a separate axis: src/services/portfolio/valuationMode.ts.
 */
const E34_ASSET_CLASSES: AssetClassConfig[] = [
    accentClass('Bonds', 'bonds', BondMark, 'indigo', ['Bonds', 'Bond', 'bond', 'Obligation', 'Obligations']),
    accentClass('PreciousMetals', 'preciousMetals', MetalMark, 'gold', ['PreciousMetals', 'PreciousMetal', 'precious_metal', 'Gold', 'Or', 'Métaux précieux']),
    accentClass('RealEstate', 'realEstate', RealEstateMark, 'orange', ['RealEstate', 'real_estate', 'Immobilier', 'SCPI'], true),
    accentClass('Collectibles', 'collectibles', CollectibleMark, 'fuchsia', ['Collectibles', 'Collectible', 'collectible', 'Collection'], true),
    accentClass('Vehicles', 'vehicles', VehicleMark, 'slate', ['Vehicles', 'Vehicle', 'vehicle', 'Véhicule', 'Véhicules'], true),
    accentClass('PrivateEquity', 'privateEquity', PrivateEquityMark, 'teal', ['PrivateEquity', 'private_equity', 'Unlisted', 'Non coté', 'Crowdfunding'], true),
];

export const ASSET_CLASSES_CONFIG: AssetClassConfig[] = [
    { 
        id: 'Equities', 
        i18nKey: 'equities', 
        icon: EquityMark, 
        color: 'accent-blue',
        hex: 'var(--color-accent-blue)',
        bgClass: 'bg-accent-blue/10',
        textClass: 'text-accent-blue',
        matchingTypes: ['Equities', 'Equity', 'stock', 'Stock', 'Action', 'Actions']
    },
    { 
        id: 'ETFs', 
        i18nKey: 'etfs', 
        icon: EtfMark, 
        color: 'accent-purple',
        hex: 'var(--color-accent-purple)',
        bgClass: 'bg-accent-purple/10',
        textClass: 'text-accent-purple',
        matchingTypes: ['ETFs', 'ETF', 'etf']
    },
    { 
        id: 'Crypto', 
        i18nKey: 'crypto', 
        icon: CryptoMark, 
        color: 'accent-amber',
        hex: 'var(--color-accent-amber)',
        bgClass: 'bg-accent-amber/10',
        textClass: 'text-accent-amber',
        matchingTypes: ['Crypto', 'crypto', 'CryptoSpot', 'CryptoEarn']
    },
    { 
        id: 'Cash', 
        i18nKey: 'cash', 
        icon: CashMark, 
        color: 'accent-green',
        hex: 'var(--color-accent-green)',
        bgClass: 'bg-accent-green/10',
        textClass: 'text-accent-green',
        matchingTypes: ['Cash', 'cash', 'Livret', 'Savings']
    },
    ...E34_ASSET_CLASSES,
    DEFAULT_OTHER_CONFIG
];

export const ASSET_CLASSES = ASSET_CLASSES_CONFIG.map(c => c.id) as readonly string[];
export type AssetClass = typeof ASSET_CLASSES[number];

/**
 * Checks if a given position or transaction type string matches an asset class ID.
 */
export function isAssetClassMatch(positionType: string | undefined | null, assetClassId: string): boolean {
    if (!positionType) return assetClassId === 'Other';
    if (positionType === assetClassId) return true;
    
    const config = ASSET_CLASSES_CONFIG.find(c => c.id === assetClassId);
    if (!config) return positionType.toLowerCase() === assetClassId.toLowerCase();
    
    const posTypeLower = positionType.toLowerCase();
    if (config.matchingTypes.some(t => t.toLowerCase() === posTypeLower)) {
        return true;
    }

    if (assetClassId === 'Other') {
        const matchesOtherStandard = ASSET_CLASSES_CONFIG
            .filter(c => c.id !== 'Other')
            .some(c => 
                c.matchingTypes.some(t => t.toLowerCase() === posTypeLower) ||
                c.id.toLowerCase() === posTypeLower
            );
        return !matchesOtherStandard;
    }

    return false;
}

/**
 * Returns the AssetClassConfig for a position type or asset class ID, with fallback for custom types.
 * For unlisted custom types, a deterministic distinct color from the theme palette is automatically assigned.
 */
export function getAssetClassConfig(positionType: string | undefined | null): AssetClassConfig {
    if (!positionType) return DEFAULT_OTHER_CONFIG;
    const posTypeLower = positionType.toLowerCase();
    const found = ASSET_CLASSES_CONFIG.find(config => 
        config.id.toLowerCase() === posTypeLower ||
        config.matchingTypes.some(t => t.toLowerCase() === posTypeLower)
    );
    if (found) return found;

    // For any unlisted custom type in the future, dynamically assign a stable deterministic theme color
    const stableSeries = getAssetStableColor(positionType);
    return {
        ...DEFAULT_OTHER_CONFIG,
        id: positionType,
        i18nKey: positionType.toLowerCase(),
        color: stableSeries.text.replace('text-', ''),
        hex: stableSeries.cssVar,
        bgClass: stableSeries.bgSubtle,
        textClass: stableSeries.text,
    };
}

/**
 * Gets canonical AssetClass ID for any position type variation.
 */
export function getCanonicalAssetClass(positionType: string | undefined | null): string {
    if (!positionType) return 'Other';
    const config = getAssetClassConfig(positionType);
    return config ? config.id : 'Other';
}


