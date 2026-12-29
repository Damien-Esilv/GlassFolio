/**
 * Accessibility mode (E64, TGLA-423): a device preference like the animations, read before sign-in and never stored
 * in the vault. One switch turns on what helps most people; the text size and each option can then be changed.
 *
 * Written on <html> as data-a11y-* attributes; src/index.css does the rest. While nothing was chosen on this device,
 * a system that asks for more contrast gets it.
 */
import { appStorage } from '../storage/appStorage';

export const ACCESSIBILITY_STORAGE_KEY = 'gf_accessibility';

export const TEXT_SIZES = ['standard', 'large', 'larger'] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

/** The options switched one by one, in the order Settings shows them. */
export const ACCESSIBILITY_OPTIONS = ['contrast', 'colorSafe', 'targets', 'markers', 'spacing'] as const;
export type AccessibilityOption = (typeof ACCESSIBILITY_OPTIONS)[number];
export type AccessibilityToggles = Record<AccessibilityOption, boolean>;

export interface AccessibilityPreference {
    enabled: boolean;
    /** Kept, like the options, while the mode is off: turning it on again finds them. */
    textSize: TextSize;
    options: AccessibilityToggles;
    /** False while nothing was chosen on this device (the system's contrast setting decides). */
    chosen: boolean;
}

const DEFAULT_TEXT_SIZE: TextSize = 'large';
const DEFAULT_OPTIONS: AccessibilityToggles = { contrast: true, colorSafe: false, targets: true, markers: true, spacing: false };

const ATTRIBUTES: Record<AccessibilityOption, string> = {
    contrast: 'data-a11y-contrast',
    colorSafe: 'data-a11y-color-safe',
    targets: 'data-a11y-targets',
    markers: 'data-a11y-markers',
    spacing: 'data-a11y-spacing',
};

export const isTextSize = (value: unknown): value is TextSize => typeof value === 'string' && (TEXT_SIZES as readonly string[]).includes(value);

const systemAsksForContrast = (): boolean =>
    typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-contrast: more)').matches;

const readStored = (): AccessibilityPreference | null => {
    try {
        const raw = appStorage.getItem(ACCESSIBILITY_STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as { enabled?: unknown; textSize?: unknown; options?: Partial<Record<string, unknown>> };
        if (typeof parsed.enabled !== 'boolean') return null;
        const options = { ...DEFAULT_OPTIONS };
        for (const option of ACCESSIBILITY_OPTIONS) {
            const value = parsed.options?.[option];
            if (typeof value === 'boolean') options[option] = value;
        }
        return { enabled: parsed.enabled, textSize: isTextSize(parsed.textSize) ? parsed.textSize : DEFAULT_TEXT_SIZE, options, chosen: true };
    } catch {
        return null;
    }
};

export function getAccessibilityPreference(): AccessibilityPreference {
    return readStored() ?? { enabled: false, textSize: DEFAULT_TEXT_SIZE, options: { ...DEFAULT_OPTIONS }, chosen: false };
}

/** Whether an option applies now, all things considered. */
export function isAccessibilityOptionOn(option: AccessibilityOption, preference: AccessibilityPreference = getAccessibilityPreference()): boolean {
    if (preference.enabled) return preference.options[option];
    return option === 'contrast' && !preference.chosen && systemAsksForContrast();
}

const listeners = new Set<() => void>();
let version = 0;

/** For useSyncExternalStore: bumps on every change made here. */
export const getAccessibilityVersion = (): number => version;

export function subscribeAccessibility(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function applyAccessibilityAttributes(preference: AccessibilityPreference = getAccessibilityPreference()): void {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    if (preference.enabled && preference.textSize !== 'standard') root.setAttribute('data-a11y-text', preference.textSize);
    else root.removeAttribute('data-a11y-text');
    for (const option of ACCESSIBILITY_OPTIONS) {
        if (isAccessibilityOptionOn(option, preference)) root.setAttribute(ATTRIBUTES[option], 'on');
        else root.removeAttribute(ATTRIBUTES[option]);
    }
}

const announce = (preference: AccessibilityPreference): AccessibilityPreference => {
    applyAccessibilityAttributes(preference);
    version += 1;
    listeners.forEach(listener => listener());
    return preference;
};

/** Saves a choice on this device and applies it at once; what is not given keeps its value. */
export function setAccessibilityPreference(next: { enabled: boolean; textSize?: TextSize; options?: Partial<AccessibilityToggles> }): AccessibilityPreference {
    const current = getAccessibilityPreference();
    const preference: AccessibilityPreference = {
        enabled: next.enabled,
        textSize: next.textSize ?? current.textSize,
        options: { ...current.options, ...(next.options ?? {}) },
        chosen: true,
    };
    try {
        const { enabled, textSize, options } = preference;
        appStorage.setItem(ACCESSIBILITY_STORAGE_KEY, JSON.stringify({ enabled, textSize, options }));
    } catch {
        // Storage disabled: the choice holds for this visit only
    }
    return announce(preference);
}

/** Forgets the choice of this device: back to the system's contrast setting. */
export function resetAccessibilityPreference(): AccessibilityPreference {
    try {
        appStorage.removeItem(ACCESSIBILITY_STORAGE_KEY);
    } catch {
        // Storage disabled: nothing was stored
    }
    return announce(getAccessibilityPreference());
}
