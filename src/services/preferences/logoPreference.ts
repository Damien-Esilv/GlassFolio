/**
 * Logo colour (TGLA-369): GlassFolio blue, or the main colour of the theme in use. A device preference like the
 * animations: read before sign-in (the loading screen shows the logo) and never stored in the vault.
 * Written on <html> as data-logo="theme"; src/index.css does the rest.
 */
import { appStorage } from '../storage/appStorage';

export const LOGO_STORAGE_KEY = 'gf_logo_color';
const FOLLOWS_THEME = 'theme';

const listeners = new Set<() => void>();
/** Holds the choice for this visit when the storage is disabled. */
let current: boolean | null = null;

const readStored = (): boolean => {
    try {
        return appStorage.getItem(LOGO_STORAGE_KEY) === FOLLOWS_THEME;
    } catch {
        return false;
    }
};

/** Whether the logo takes the theme's main colour on this device (off by default). */
export function getLogoFollowsTheme(): boolean {
    current ??= readStored();
    return current;
}

export function subscribeLogo(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function applyLogoAttribute(followsTheme: boolean = getLogoFollowsTheme()): void {
    if (typeof document === 'undefined') return;
    if (followsTheme) document.documentElement.setAttribute('data-logo', FOLLOWS_THEME);
    else document.documentElement.removeAttribute('data-logo');
}

/** Saves the choice on this device and applies it at once. */
export function setLogoFollowsTheme(followsTheme: boolean): boolean {
    current = followsTheme;
    try {
        if (followsTheme) appStorage.setItem(LOGO_STORAGE_KEY, FOLLOWS_THEME);
        else appStorage.removeItem(LOGO_STORAGE_KEY);
    } catch {
        // Storage disabled: the choice holds for this visit only
    }
    applyLogoAttribute(followsTheme);
    listeners.forEach(listener => listener());
    return followsTheme;
}
