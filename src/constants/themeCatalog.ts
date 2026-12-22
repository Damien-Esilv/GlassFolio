/**
 * Theme Catalog & Progression Rules
 *
 * Centralized registry for all application visual themes and their progression/unlock levels.
 * Adding a new theme requires a new entry in THEME_CATALOG, its reward (gamificationService) and matching CSS variables
 * in src/index.css.
 */

export type ThemeKey = 'light' | 'night' | 'dark' | 'coral' | 'azure' | 'salmon' | 'forest' | 'vermilion-night' | 'crimson' | 'latte' | 'vermilion' | 'sakura' | 'amethyst';
export type ThemeAppearance = 'light' | 'dark';

export interface ThemeConfig {
    id: string;
    key: ThemeKey;
    nameKey: string;
    descriptionKey?: string;
    /** Decides the `.dark` class and the public theme shown outside the app. */
    appearance: ThemeAppearance;
    requiredLevel: number; // Level 1 is available out of the box
}

export const THEME_CATALOG: ThemeConfig[] = [
    {
        id: 'theme_light',
        key: 'light',
        nameKey: 'settings:preferences.light',
        appearance: 'light',
        requiredLevel: 1,
    },
    {
        id: 'theme_night',
        key: 'night',
        nameKey: 'settings:preferences.night',
        appearance: 'dark',
        requiredLevel: 1,
    },
    {
        id: 'theme_dark',
        key: 'dark',
        nameKey: 'settings:preferences.dark',
        appearance: 'dark',
        requiredLevel: 2,
    },
    {
        id: 'theme_coral',
        key: 'coral',
        nameKey: 'gamification:themes.coral',
        appearance: 'light',
        requiredLevel: 6,
    },
    {
        id: 'theme_azure',
        key: 'azure',
        nameKey: 'gamification:themes.azure',
        appearance: 'light',
        requiredLevel: 7,
    },
    {
        id: 'theme_salmon',
        key: 'salmon',
        nameKey: 'gamification:themes.salmon',
        appearance: 'light',
        requiredLevel: 8,
    },
    {
        id: 'theme_forest',
        key: 'forest',
        nameKey: 'gamification:themes.forest',
        appearance: 'dark',
        requiredLevel: 9,
    },
    {
        id: 'theme_vermilion_night',
        key: 'vermilion-night',
        nameKey: 'gamification:themes.vermilionNight',
        appearance: 'dark',
        requiredLevel: 10,
    },
    {
        id: 'theme_crimson',
        key: 'crimson',
        nameKey: 'gamification:themes.crimson',
        appearance: 'light',
        requiredLevel: 11,
    },
    {
        id: 'theme_latte',
        key: 'latte',
        nameKey: 'gamification:themes.latte',
        appearance: 'light',
        requiredLevel: 12,
    },
    {
        id: 'theme_vermilion',
        key: 'vermilion',
        nameKey: 'gamification:themes.vermilion',
        appearance: 'light',
        requiredLevel: 13,
    },
    {
        id: 'theme_sakura',
        key: 'sakura',
        nameKey: 'gamification:themes.sakura',
        appearance: 'dark',
        requiredLevel: 14,
    },
    {
        id: 'theme_amethyst',
        key: 'amethyst',
        nameKey: 'gamification:themes.amethyst',
        appearance: 'light',
        requiredLevel: 15,
    },
];

export function isThemeUnlocked(themeKey: ThemeKey, userLevel: number): boolean {
    const config = THEME_CATALOG.find(t => t.key === themeKey);
    if (!config) return true;
    return userLevel >= config.requiredLevel;
}

export function getThemeRequiredLevel(themeKey: ThemeKey): number {
    const config = THEME_CATALOG.find(t => t.key === themeKey);
    return config?.requiredLevel || 1;
}

/** Themes removed from the catalog, and the one that takes their place (TGLA-369). */
const RETIRED_THEMES: Readonly<Record<string, ThemeKey>> = {
    emerald: 'coral',
    cyber: 'amethyst',
};

/** Theme to use for a stored value: a retired theme becomes its replacement, anything else is kept as is. */
export function normalizeThemeKey<T extends string>(theme: T): T | ThemeKey {
    return Object.hasOwn(RETIRED_THEMES, theme) ? RETIRED_THEMES[theme] : theme;
}

/** True for the dark themes of the catalog; an unknown value counts as light, like the default theme. */
export function isDarkTheme(theme: string | null | undefined): boolean {
    return THEME_CATALOG.find(t => t.key === theme)?.appearance === 'dark';
}
