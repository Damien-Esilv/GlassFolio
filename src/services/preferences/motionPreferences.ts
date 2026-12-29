/**
 * Animation preference (E53, TGLA-348): a device preference, read before sign-in and never stored in the vault.
 *
 * - `full`: every animation of the app.
 * - `none`: no animation at all.
 * - `custom`: one switch per kind of animation.
 *
 * Until the person makes a choice, the system setting decides: "reduce motion" means `none`, anything else `full`.
 * The resolved choice is written on <html> as data-motion-* attributes, so the CSS can turn whole families of
 * classes off, and is readable from code through isMotionEnabled() and useMotion().
 */
import { appStorage } from '../storage/appStorage';

export const MOTION_STORAGE_KEY = 'gf_motion';

export const MOTION_MODES = ['full', 'none', 'custom'] as const;
export type MotionMode = (typeof MOTION_MODES)[number];

/** The kinds of animation the custom mode switches one by one. */
export const MOTION_CATEGORIES = ['counters', 'charts', 'entrances', 'feedback'] as const;
export type MotionCategory = (typeof MOTION_CATEGORIES)[number];

export type MotionToggles = Record<MotionCategory, boolean>;

export interface MotionPreference {
    mode: MotionMode;
    /** Used by the custom mode; kept when switching to full or none so a later custom choice finds them again. */
    toggles: MotionToggles;
    /** False while nothing was chosen on this device (the system setting decides). */
    chosen: boolean;
}

const ALL_ON: MotionToggles = { counters: true, charts: true, entrances: true, feedback: true };

const isMode = (value: unknown): value is MotionMode => typeof value === 'string' && (MOTION_MODES as readonly string[]).includes(value);

const systemPrefersReducedMotion = (): boolean =>
    typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const readStored = (): MotionPreference | null => {
    try {
        const raw = appStorage.getItem(MOTION_STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as { mode?: unknown; toggles?: Partial<Record<string, unknown>> };
        if (!isMode(parsed.mode)) return null;
        const toggles = { ...ALL_ON };
        for (const category of MOTION_CATEGORIES) {
            if (typeof parsed.toggles?.[category] === 'boolean') toggles[category] = parsed.toggles[category] as boolean;
        }
        return { mode: parsed.mode, toggles, chosen: true };
    } catch {
        return null;
    }
};

/** The preference of this device, with the system setting as the default. */
export function getMotionPreference(): MotionPreference {
    return readStored() ?? { mode: systemPrefersReducedMotion() ? 'none' : 'full', toggles: { ...ALL_ON }, chosen: false };
}

/** Whether one kind of animation plays, all things considered. */
export function isMotionEnabled(category: MotionCategory, preference: MotionPreference = getMotionPreference()): boolean {
    if (preference.mode === 'full') return true;
    if (preference.mode === 'none') return false;
    return preference.toggles[category];
}

const listeners = new Set<() => void>();
let version = 0;

/** For useSyncExternalStore: bumps on every change made through setMotionPreference. */
export const getMotionVersion = (): number => version;

export function subscribeMotion(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** Writes the resolved preference on <html>: data-motion-chosen, and data-motion-<category>="off" for each kind off. */
export function applyMotionAttributes(preference: MotionPreference = getMotionPreference()): void {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    if (preference.chosen) root.setAttribute('data-motion-chosen', preference.mode);
    else root.removeAttribute('data-motion-chosen');
    for (const category of MOTION_CATEGORIES) {
        const attribute = `data-motion-${category}`;
        if (isMotionEnabled(category, preference)) root.removeAttribute(attribute);
        else root.setAttribute(attribute, 'off');
    }
}

/** Saves a choice on this device (mode, and switches when given) and applies it at once. */
export function setMotionPreference(next: { mode: MotionMode; toggles?: Partial<MotionToggles> }): MotionPreference {
    const current = getMotionPreference();
    const preference: MotionPreference = {
        mode: next.mode,
        toggles: { ...current.toggles, ...(next.toggles ?? {}) },
        chosen: true,
    };
    try {
        appStorage.setItem(MOTION_STORAGE_KEY, JSON.stringify({ mode: preference.mode, toggles: preference.toggles }));
    } catch {
        // Storage disabled: the choice holds for this visit only
    }
    applyMotionAttributes(preference);
    version += 1;
    listeners.forEach(listener => listener());
    return preference;
}

/** Back to the system setting: the stored choice is forgotten. */
export function resetMotionPreference(): MotionPreference {
    try {
        appStorage.removeItem(MOTION_STORAGE_KEY);
    } catch {
        // Storage disabled: nothing was stored
    }
    const preference = getMotionPreference();
    applyMotionAttributes(preference);
    version += 1;
    listeners.forEach(listener => listener());
    return preference;
}

/** Recharts: whether a chart draws itself in. Read at render, so a new choice applies to the next chart drawn. */
export const chartAnimationActive = (): boolean => isMotionEnabled('charts');
