/**
 * Icon sizes (px), one per role (TGLA-339). Every lucide icon and asset mark uses one of these, on a
 * 1.5 stroke (`.lucide` in index.css), so icons line up across pages instead of drifting between 25 sizes.
 */
export const ICON_SIZE = {
    /** Beside 12–13px text: badges, table meta, inline hints. */
    inline: 14,
    /** Beside body text and in buttons. */
    base: 16,
    /** Navigation rows and header actions. */
    nav: 18,
    /** Card headers and feature tiles. */
    feature: 20,
    /** Empty states only. */
    empty: 24,
    /** Large empty states and full-page messages only. */
    hero: 32,
} as const;

/** The sizes a lucide icon may take; the unslop guard test refuses any other. */
export const ALLOWED_ICON_SIZES: readonly number[] = Object.values(ICON_SIZE);
