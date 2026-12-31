import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  getSyncedPublicTheme,
  setSyncedPublicTheme,
  getSyncedPublicLanguage,
  setSyncedPublicLanguage,
  getPublicThemeFallback,
  isPublicBaseTheme,
  isSupportedLanguage,
  bootstrapPublicPreferences,
  applyDomTheme,
} from '../../../../src/services/storage/publicPreferencesSync';
import { appStorage } from '../../../../src/services/storage/appStorage';
import {
  PUBLIC_LANG_STORAGE_KEY,
  PUBLIC_THEME_STORAGE_KEY,
} from '../../../../src/services/storage/storageKeys';

describe('publicPreferencesSync service', () => {
  beforeEach(() => {
    appStorage.removeItem(PUBLIC_THEME_STORAGE_KEY);
    appStorage.removeItem(PUBLIC_LANG_STORAGE_KEY);
    document.cookie = `${PUBLIC_THEME_STORAGE_KEY}=; Max-Age=0; Path=/`;
    document.cookie = `${PUBLIC_LANG_STORAGE_KEY}=; Max-Age=0; Path=/`;
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.classList.remove('dark');
  });

  afterEach(() => {
    appStorage.removeItem(PUBLIC_THEME_STORAGE_KEY);
    appStorage.removeItem(PUBLIC_LANG_STORAGE_KEY);
  });

  describe('Theme validation and extensibility', () => {
    it('accepts valid public base themes', () => {
      expect(isPublicBaseTheme('light')).toBe(true);
      expect(isPublicBaseTheme('dark')).toBe(true);
      expect(isPublicBaseTheme('night')).toBe(true);
    });

    it('identifies custom or level-unlocked themes as non-public base themes', () => {
      expect(isPublicBaseTheme('coral')).toBe(false);
      expect(isPublicBaseTheme('vermilion-night')).toBe(false);
      expect(isPublicBaseTheme('amethyst')).toBe(false);
      expect(isPublicBaseTheme('sunset')).toBe(false);
      expect(isPublicBaseTheme('unknown')).toBe(false);
    });

    it('safely maps custom, unlocked, or unknown themes to a stable public fallback (dark themes to night, the rest to light)', () => {
      expect(getPublicThemeFallback('light')).toBe('light');
      expect(getPublicThemeFallback('dark')).toBe('dark');
      expect(getPublicThemeFallback('night')).toBe('night');
      expect(getPublicThemeFallback('coral')).toBe('light');
      expect(getPublicThemeFallback('vermilion-night')).toBe('night');
      expect(getPublicThemeFallback('amethyst')).toBe('light');
      expect(getPublicThemeFallback('any-future-theme')).toBe('light');
    });
  });

  describe('A first visit, before any choice', () => {
    afterEach(() => { vi.restoreAllMocks(); });

    // The app downloads one language: starting in the wrong one downloads both (TGLA-444)
    it.each([['fr-FR', 'en', 'fr'], ['fr', 'en', 'fr'], ['en-GB', 'fr', 'en'], ['de-DE', 'fr', 'en']])('speaks the language of the browser (%s), not the one of the static page (%s)', (browser, page, expected) => {
      vi.spyOn(navigator, 'language', 'get').mockReturnValue(browser);
      document.documentElement.lang = page;
      expect(getSyncedPublicLanguage()).toBe(expected);
    });

    it('keeps the language that was chosen, whatever the browser speaks', () => {
      vi.spyOn(navigator, 'language', 'get').mockReturnValue('fr-FR');
      setSyncedPublicLanguage('en');
      expect(getSyncedPublicLanguage()).toBe('en');
    });
  });

  describe('Synced storage and cookie persistence', () => {
    it('persists public theme to appStorage and document.cookie simultaneously', () => {
      setSyncedPublicTheme('light');
      expect(appStorage.getItem(PUBLIC_THEME_STORAGE_KEY)).toBe('light');
      expect(document.cookie).toContain('gf_public_theme=light');
      expect(getSyncedPublicTheme()).toBe('light');
    });

    it('converts advanced themes to public fallback when writing synced public theme', () => {
      setSyncedPublicTheme('vermilion-night');
      expect(appStorage.getItem(PUBLIC_THEME_STORAGE_KEY)).toBe('night');
      expect(document.cookie).toContain('gf_public_theme=night');
      expect(getSyncedPublicTheme()).toBe('night');
    });

    it('persists public language to appStorage and document.cookie simultaneously', () => {
      setSyncedPublicLanguage('fr');
      expect(appStorage.getItem(PUBLIC_LANG_STORAGE_KEY)).toBe('fr');
      expect(document.cookie).toContain('gf_public_lang=fr');
      expect(getSyncedPublicLanguage()).toBe('fr');
    });

    it('applies DOM theme and dark class properly', () => {
      applyDomTheme('light');
      expect(document.documentElement.getAttribute('data-theme')).toBe('light');
      expect(document.documentElement.classList.contains('dark')).toBe(false);

      applyDomTheme('night');
      expect(document.documentElement.getAttribute('data-theme')).toBe('night');
      expect(document.documentElement.classList.contains('dark')).toBe(true);

      // An unlockable light theme must drop the class a dark one left behind (TGLA-369)
      applyDomTheme('coral');
      expect(document.documentElement.getAttribute('data-theme')).toBe('coral');
      expect(document.documentElement.classList.contains('dark')).toBe(false);

      applyDomTheme('vermilion-night');
      expect(document.documentElement.classList.contains('dark')).toBe(true);
    });

    it('bootstraps public preferences synchronously on startup', () => {
      setSyncedPublicTheme('dark');
      setSyncedPublicLanguage('fr');

      const bootstrapped = bootstrapPublicPreferences();
      expect(bootstrapped.theme).toBe('dark');
      expect(bootstrapped.language).toBe('fr');
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
      expect(document.documentElement.lang).toBe('fr');
    });
  });
});
