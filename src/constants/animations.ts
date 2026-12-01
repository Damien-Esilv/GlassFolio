/**
 * animations.ts
 * 
 * Central single source of truth for animation durations and timings across GlassFolio.
 * Change `ANIMATION_DURATION_MS` here to update all chart and UI animations app-wide
 * (cards appearing, bars growing, numbers counting up).
 */

export const ANIMATION_DURATION_MS = 1200;
export const ANIMATION_DURATION_S = ANIMATION_DURATION_MS / 1000;
export const ANIMATION_EASING = 'ease-in-out';
export const STAGGER_DELAY_MS = 100;

/** Rows of a list (transactions, positions, cash flow operations…) appear faster than cards and charts. */
export const ROW_ENTRANCE_DURATION_MS = 350;
/** Side panels and drawers sliding in. */
export const SLIDE_IN_DURATION_MS = 800;

/**
 * The same timings for the CSS animation classes of src/index.css (`animate-fade-in`, `animate-row-in`,
 * `animate-flow-draw`…), which read these variables. Set once on <html> at start-up by `applyAnimationTimings`;
 * the fallbacks written in index.css hold the same values (a test keeps them equal).
 */
export const ANIMATION_CSS_VARIABLES = {
    '--anim-duration': `${ANIMATION_DURATION_MS}ms`,
    '--anim-row-duration': `${ROW_ENTRANCE_DURATION_MS}ms`,
    '--anim-slide-duration': `${SLIDE_IN_DURATION_MS}ms`,
} as const;

export function applyAnimationTimings(root: HTMLElement): void {
    for (const [name, value] of Object.entries(ANIMATION_CSS_VARIABLES)) root.style.setProperty(name, value);
}

/** Delay of the item at `index` in a list appearing one item after the other, capped so long lists do not drag. */
export const staggerDelayMs = (index: number): number => Math.min(index, MAX_STAGGER_STEPS) * STAGGER_DELAY_MS;

/** Pause after a screen (or tab) shows before its entrance animation starts. */
export const ENTRANCE_DELAY_MS = 80;
/** Scale cards start from when they appear (they grow to 1). */
export const ENTRANCE_START_SCALE = 0.92;
/** Cards beyond this rank appear together with it, so a long grid does not take seconds to show. */
export const MAX_STAGGER_STEPS = 12;

/** Public landing page (motion/react): one easing, one reveal duration and one stagger for every section. */
export const LANDING_EASE_OUT = [0.16, 1, 0.3, 1] as const;
export const LANDING_REVEAL_DURATION_S = 0.55;
/** Gap between neighbours appearing one after the other, in seconds (same rhythm as the app). */
export const LANDING_STAGGER_S = STAGGER_DELAY_MS / 1000;

/**
 * Scrolling strip of bank logos on the public sync page: seconds for one logo to travel its own width
 * plus the gap. Every row moves at the same speed whatever its length.
 */
export const LANDING_MARQUEE_SECONDS_PER_ITEM = 2.8;
