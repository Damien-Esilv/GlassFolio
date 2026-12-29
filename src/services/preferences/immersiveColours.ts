/**
 * Full immersive colours (E64, TGLA-428): warnings and errors take the theme's hues too. A device preference, read
 * before sign-in and never stored in the vault; written on <html> as data-immersive, src/index.css does the rest.
 */
import { appStorage } from '../storage/appStorage';

export const IMMERSIVE_STORAGE_KEY = 'gf_immersive';

export function getImmersiveColours(): boolean {
    try {
        return appStorage.getItem(IMMERSIVE_STORAGE_KEY) === 'on';
    } catch {
        return false;
    }
}

export function applyImmersiveColours(on: boolean = getImmersiveColours()): void {
    if (typeof document === 'undefined') return;
    if (on) document.documentElement.setAttribute('data-immersive', 'on');
    else document.documentElement.removeAttribute('data-immersive');
}

const listeners = new Set<() => void>();

export function subscribeImmersiveColours(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function setImmersiveColours(on: boolean): boolean {
    try {
        if (on) appStorage.setItem(IMMERSIVE_STORAGE_KEY, 'on');
        else appStorage.removeItem(IMMERSIVE_STORAGE_KEY);
    } catch {
        // Storage disabled: the choice holds for this visit only
    }
    applyImmersiveColours(on);
    listeners.forEach(listener => listener());
    return on;
}
