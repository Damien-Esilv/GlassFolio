/**
 * The theme and the language on screen: those of the person signed in, otherwise those the visitor chose (kept on the
 * device, and shared by the site and the app). On its own: the public site applies them without the code of the accounts.
 */
import { useEffect } from 'react';
import { languageFromPath } from '../config/publicRoutes';
import { switchLanguage } from '../i18n';
import { applyDomTheme, getSyncedPublicLanguage, getSyncedPublicTheme, setSyncedPublicLanguage } from '../services/storage/publicPreferencesSync';
import type { UserPreferences } from '../types';

const SYSTEM_DARK = '(prefers-color-scheme: dark)';
const systemTheme = (dark: boolean): 'night' | 'light' => (dark ? 'night' : 'light');

export function useDisplayPreferences({ theme, language }: Partial<Pick<UserPreferences, 'theme' | 'language'>> = {}): void {
  useEffect(() => {
    // data-theme (CSS variables) and the 'dark' class (Tailwind utilities)
    if (theme !== 'system') {
      applyDomTheme(theme || getSyncedPublicTheme());
      return;
    }
    const query = window.matchMedia(SYSTEM_DARK);
    applyDomTheme(systemTheme(query.matches));
    const onChange = (event: MediaQueryListEvent): void => applyDomTheme(systemTheme(event.matches));
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, [theme]);

  useEffect(() => {
    // The next opening starts in it, before the account is read: one language is downloaded, not two
    if (language) setSyncedPublicLanguage(language);
    // A public URL with a language prefix decides, or the page would switch away from the language of its address
    const wanted = languageFromPath(window.location.pathname) || language || getSyncedPublicLanguage();
    // Offline before that language was ever downloaded: the current one stays
    switchLanguage(wanted).catch(() => undefined);
  }, [language]);
}
