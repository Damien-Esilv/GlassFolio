/**
 * Theme cheat code (TGLA-371), for fun and written at the bottom of the README: it unlocks every theme whatever the
 * level. Turning it off gives back the themes of the real level. A device preference, never stored in the vault;
 * neither the level nor the XP change.
 */
import { THEME_CATALOG, isDarkTheme, isThemeUnlocked, type ThemeKey } from '../../constants/themeCatalog';
import { appStorage } from '../storage/appStorage';

export const CHEAT_STORAGE_KEY = 'gf_theme_cheat';
export const CHEAT_KEYS = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a'] as const;
/** Without a keyboard: quick taps on the title of the unlockable themes. */
export const CHEAT_TAPS = 7;
const TAP_GAP_MS = 800;

/** unknown: the code was never entered here, so Settings says nothing about it. */
export type ThemeCheatState = 'unknown' | 'on' | 'off';

const listeners = new Set<() => void>();
/** Holds the state for this visit when the storage is disabled. */
let current: ThemeCheatState | null = null;

const readStored = (): ThemeCheatState => {
    try {
        const stored = appStorage.getItem(CHEAT_STORAGE_KEY);
        return stored === 'on' || stored === 'off' ? stored : 'unknown';
    } catch {
        return 'unknown';
    }
};

export function getThemeCheat(): ThemeCheatState {
    current ??= readStored();
    return current;
}

export function subscribeThemeCheat(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function setThemeCheat(enabled: boolean): boolean {
    current = enabled ? 'on' : 'off';
    try {
        appStorage.setItem(CHEAT_STORAGE_KEY, current);
    } catch {
        // Storage disabled: the state holds for this visit only
    }
    listeners.forEach(listener => listener());
    return enabled;
}

/** Back to a device where the code was never entered. */
export function forgetThemeCheat(): void {
    current = 'unknown';
    try {
        appStorage.removeItem(CHEAT_STORAGE_KEY);
    } catch {
        // Storage disabled: nothing was saved
    }
    listeners.forEach(listener => listener());
}

export const isThemeCheatOn = (): boolean => getThemeCheat() === 'on';

/** Whether a theme can be chosen: the level allows it, or the cheat code is on. */
export const canUseTheme = (theme: ThemeKey, level: number): boolean => isThemeCheatOn() || isThemeUnlocked(theme, level);

/** The base theme that replaces a theme above the level, dark for dark; null when the current one can stay. */
export function fallbackTheme(theme: string | undefined, level: number): 'light' | 'night' | null {
    const entry = THEME_CATALOG.find(item => item.key === theme);
    if (!entry || isThemeUnlocked(entry.key, level)) return null;
    return isDarkTheme(entry.key) ? 'night' : 'light';
}

/** Returns true on the key that completes the code. */
export function createCheatDetector(): (key: string) => boolean {
    let pressed: string[] = [];
    return (key) => {
        pressed = [...pressed, key.length === 1 ? key.toLowerCase() : key].slice(-CHEAT_KEYS.length);
        const complete = pressed.length === CHEAT_KEYS.length && CHEAT_KEYS.every((expected, index) => pressed[index] === expected);
        if (complete) pressed = [];
        return complete;
    };
}

/** Returns true on the tap that completes a quick series. */
export function createTapDetector(): (at: number) => boolean {
    let taps = 0;
    let last = Number.NEGATIVE_INFINITY;
    return (at) => {
        taps = at - last <= TAP_GAP_MS ? taps + 1 : 1;
        last = at;
        if (taps < CHEAT_TAPS) return false;
        taps = 0;
        return true;
    };
}
