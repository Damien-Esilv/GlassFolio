/**
 * animations.ts
 * 
 * Central single source of truth for animation durations and timings across GlassFolio.
 * Change `ANIMATION_DURATION_MS` here to update all chart and UI animations app-wide
 * (cards appearing, bars growing, numbers counting up).
 */

export const ANIMATION_DURATION_MS = 1200;
export const ANIMATION_DURATION_S = ANIMATION_DURATION_MS / 1000;

/** One easing curve for every motion of the app and the public site (TGLA-339): quick start, soft landing. */
export const EASE_OUT_POINTS = [0.22, 1, 0.36, 1] as const;
/** The same curve as a CSS timing function, spelled the way Recharts types it (no spaces). */
export const ANIMATION_EASING = 'cubic-bezier(0.22,1,0.36,1)' as const;
/** Cards and panels appearing: a short fade and an 8px rise, not the 1.2 s of charts and counters. */
export const ENTRANCE_DURATION_MS = 400;
/** Distance a card rises from when it appears. */
export const ENTRANCE_RISE_PX = 8;
/** Feedback to a hover, a press or a toggle. */
export const FEEDBACK_DURATION_MS = 150;
/** Menus, popovers and tooltips opening. */
export const MENU_DURATION_MS = 200;
/** Two icons trading places (copy → check, eye → eye off), see IconSwap (TGLA-349). */
export const FEEDBACK_SWAP_MS = 180;
/** The single pulse of a button whose action succeeded (TGLA-349). */
export const FEEDBACK_PULSE_MS = 500;
/** How long a success check stays before the button returns to its usual look. */
export const FEEDBACK_SUCCESS_HOLD_MS = 1500;
export const STAGGER_DELAY_MS = 50;

/** Rows of a list (transactions, positions, cash flow operations…) appear faster than cards and charts. */
export const ROW_ENTRANCE_DURATION_MS = 350;
/** Side panels and drawers sliding in. */
export const SLIDE_IN_DURATION_MS = 400;

/**
 * The same timings for the CSS animation classes of src/index.css (`animate-fade-in`, `animate-row-in`,
 * `animate-flow-draw`…), which read these variables. Set once on <html> at start-up by `applyAnimationTimings`;
 * the fallbacks written in index.css hold the same values (a test keeps them equal).
 */
export const ANIMATION_CSS_VARIABLES = {
    '--anim-duration': `${ANIMATION_DURATION_MS}ms`,
    '--anim-row-duration': `${ROW_ENTRANCE_DURATION_MS}ms`,
    '--anim-slide-duration': `${SLIDE_IN_DURATION_MS}ms`,
    '--anim-entrance-duration': `${ENTRANCE_DURATION_MS}ms`,
    '--anim-menu-duration': `${MENU_DURATION_MS}ms`,
    '--anim-pulse-duration': `${FEEDBACK_PULSE_MS}ms`,
} as const;

/** The easing curve, read by the same CSS classes (`var(--anim-ease, …)`). */
export const ANIMATION_CSS_EASING = { '--anim-ease': ANIMATION_EASING } as const;

export function applyAnimationTimings(root: HTMLElement): void {
    for (const [name, value] of Object.entries({ ...ANIMATION_CSS_VARIABLES, ...ANIMATION_CSS_EASING })) root.style.setProperty(name, value);
}

/** Delay of the item at `index` in a list appearing one item after the other, capped so long lists do not drag. */
export const staggerDelayMs = (index: number): number => Math.min(index, MAX_STAGGER_STEPS) * STAGGER_DELAY_MS;

/** Pause after a screen (or tab) shows before its entrance animation starts. */
export const ENTRANCE_DELAY_MS = 80;
/** Cards beyond this rank appear together with it, so a long grid does not drag. */
export const MAX_STAGGER_STEPS = 6;

/** Public landing page (motion/react): one easing, one reveal duration and one stagger for every section. */
export const LANDING_EASE_OUT = EASE_OUT_POINTS;
export const LANDING_REVEAL_DURATION_S = ENTRANCE_DURATION_MS / 1000;
/** Gap between neighbours appearing one after the other, in seconds (same rhythm as the app). */
export const LANDING_STAGGER_S = STAGGER_DELAY_MS / 1000;

