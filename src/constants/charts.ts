/**
 * One look for every chart axis and grid (TGLA-342): muted mono figures at 12px, no axis line, no tick
 * marks, a faint dashed horizontal grid. Charts read like the columns of a statement and leave the colour
 * to the one series that matters.
 */
export const CHART_FONT_MONO = "'Geist Mono', ui-monospace, monospace";

export const CHART_AXIS_TICK = {
    fill: 'var(--text-tertiary)',
    fontSize: 12,
    fontFamily: CHART_FONT_MONO,
} as const;

/** Spread on <XAxis> / <YAxis>: `<XAxis {...CHART_AXIS} dataKey="date" />`. */
export const CHART_AXIS = {
    axisLine: false,
    tickLine: false,
    tick: CHART_AXIS_TICK,
} as const;

/** Spread on <CartesianGrid>. */
export const CHART_GRID = {
    vertical: false,
    stroke: 'var(--border-subtle)',
    strokeDasharray: '2 6',
} as const;
