import { describe, it, expect } from 'vitest';
import {
    THEME_CATALOG,
    isThemeUnlocked,
    getThemeRequiredLevel,
    isDarkTheme,
    normalizeThemeKey,
} from '../../../src/constants/themeCatalog';

describe('Theme Catalog & Progression', () => {
    it('contains all supported application themes', () => {
        const themeKeys = THEME_CATALOG.map(t => t.key);
        expect(themeKeys).toContain('light');
        expect(themeKeys).toContain('night');
        expect(themeKeys).toContain('dark');
        expect(themeKeys).toContain('coral');
        expect(themeKeys).toContain('vermilion-night');
        expect(themeKeys).toContain('amethyst');
        expect(themeKeys).toContain('salmon');
        expect(themeKeys).toContain('latte');
        expect(themeKeys).toContain('vermilion');
        expect(themeKeys).toHaveLength(13);
    });

    it('makes light and night themes available at level 1', () => {
        expect(getThemeRequiredLevel('light')).toBe(1);
        expect(getThemeRequiredLevel('night')).toBe(1);
        expect(isThemeUnlocked('light', 1)).toBe(true);
        expect(isThemeUnlocked('night', 1)).toBe(true);
    });

    it('locks dark theme until level 2', () => {
        expect(getThemeRequiredLevel('dark')).toBe(2);
        expect(isThemeUnlocked('dark', 1)).toBe(false);
        expect(isThemeUnlocked('dark', 2)).toBe(true);
    });

    it.each([['coral', 6], ['salmon', 8], ['azure', 7], ['forest', 9], ['vermilion-night', 10], ['crimson', 11], ['latte', 12], ['vermilion', 13], ['sakura', 14], ['amethyst', 15]] as const)('locks the %s theme until level %i', (key, level) => {
        expect(getThemeRequiredLevel(key)).toBe(level);
        expect(isThemeUnlocked(key, level - 1)).toBe(false);
        expect(isThemeUnlocked(key, level)).toBe(true);
    });

    it('knows which themes are light: every unlockable theme but forest, vermilion night and sakura', () => {
        expect(THEME_CATALOG.filter(t => !isDarkTheme(t.key)).map(t => t.key)).toEqual(['light', 'coral', 'azure', 'salmon', 'crimson', 'latte', 'vermilion', 'amethyst']);
        for (const key of ['night', 'dark', 'vermilion-night']) expect(isDarkTheme(key)).toBe(true);
    });

    it('replaces the retired themes of a stored profile and leaves the others alone (TGLA-369)', () => {
        expect(normalizeThemeKey('emerald')).toBe('coral');
        expect(normalizeThemeKey('cyber')).toBe('amethyst');
        for (const theme of ['light', 'night', 'dark', 'coral', 'azure', 'salmon', 'forest', 'vermilion-night', 'crimson', 'latte', 'vermilion', 'sakura', 'amethyst', 'system'] as const) {
            expect(normalizeThemeKey(theme)).toBe(theme);
        }
    });
});
