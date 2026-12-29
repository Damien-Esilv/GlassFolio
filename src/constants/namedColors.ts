/**
 * The colours goals and badges are saved with ('emerald', 'rose'...), and the theme tokens each one stands for.
 * To add one, add its name to NAMED_COLORS: the type check then asks for its classes below. Class names are written
 * out in full, Tailwind generates only those it finds.
 */
export const NAMED_COLORS = ['blue', 'indigo', 'emerald', 'orange', 'rose'] as const;
export type NamedColor = typeof NAMED_COLORS[number];

interface NamedColorClasses {
    /** Full colour, for a progress bar */
    solid: string;
    /** Tinted background and coloured icon */
    tint: string;
}

/** A goal's card. */
const GOAL_CLASSES: Record<NamedColor, NamedColorClasses> = {
    blue: { solid: 'bg-accent-blue', tint: 'bg-accent-blue/10 text-accent-blue' },
    indigo: { solid: 'bg-accent-indigo', tint: 'bg-accent-indigo/10 text-accent-indigo' },
    emerald: { solid: 'bg-accent-green', tint: 'bg-accent-green/10 text-accent-green' },
    orange: { solid: 'bg-accent-orange', tint: 'bg-accent-orange/10 text-accent-orange' },
    rose: { solid: 'bg-accent-rose', tint: 'bg-accent-rose/10 text-accent-rose' },
};

/** An unlocked badge: the goal colours, except that green says "achieved" and orange is the softer amber. */
const BADGE_CLASSES: Record<NamedColor, NamedColorClasses> = {
    ...GOAL_CLASSES,
    emerald: { solid: 'bg-positive', tint: 'bg-positive-subtle text-positive' },
    orange: { solid: 'bg-accent-amber', tint: 'bg-accent-amber/10 text-accent-amber' },
};

/** The swatches of the goal form. */
export const GOAL_SWATCHES: Record<NamedColor, string> = {
    blue: 'var(--color-accent-blue)',
    indigo: 'var(--color-accent-indigo)',
    emerald: 'var(--color-accent-green)',
    orange: 'var(--color-accent-amber)',
    rose: 'var(--color-accent-red)',
};

const LOCKED_BADGE: NamedColorClasses = { solid: 'bg-brand/50', tint: 'bg-subtle text-secondary' };
const DEFAULT_BADGE: NamedColorClasses = { solid: 'bg-brand', tint: 'bg-brand/10 text-brand' };

const isNamedColor = (color: string): color is NamedColor => (NAMED_COLORS as readonly string[]).includes(color);

/** Classes of a goal; a colour saved under another name shows as blue. */
export const goalColorClasses = (color: string): NamedColorClasses => GOAL_CLASSES[isNamedColor(color) ? color : 'blue'];

/** Classes of a badge: grey until unlocked, the brand colour for a name not listed. */
export const badgeColorClasses = (color: string, unlocked: boolean): NamedColorClasses => {
    if (!unlocked) return LOCKED_BADGE;
    return isNamedColor(color) ? BADGE_CLASSES[color] : DEFAULT_BADGE;
};
