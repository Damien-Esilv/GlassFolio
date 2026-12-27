import { describe, it, expect } from 'vitest';
import { THEME_CATALOG } from '../../../src/constants/themeCatalog';
import { apart, contrast, resolve, themeVariables, variablesOf, type Rgb } from './colourMaths';

/**
 * Theme colour identity (TGLA-427, TGLA-428): every coloured theme has its own gains, losses and chart colours;
 * alerts stay orange and red unless « full immersive » is on.
 */
const themes = THEME_CATALOG.map(theme => theme.key);
/** Light, Dark and Night are the neutral themes: green, red and the usual chart colours. */
const COLOURED = themes.filter(theme => !['light', 'dark', 'night'].includes(theme));
const SERIES = ['blue', 'amber', 'indigo', 'rose', 'cyan', 'purple', 'orange'];
const CARD = '--bg-card';

const read = (vars: Record<string, string>) => (name: string): Rgb => resolve(name, vars);
const immersive = (theme: string): Record<string, string> => ({
    ...themeVariables(theme, []),
    ...variablesOf(`html[data-immersive='on'][data-theme='${theme}']:not([data-a11y-contrast='on']):not([data-a11y-color-safe='on'])`),
});

/** Hue in degrees (HSL): enough to say « this is red » or « this is orange ». */
function hue([r, g, b]: Rgb): number {
    const max = Math.max(r, g, b);
    const delta = max - Math.min(r, g, b);
    if (!delta) return 0;
    const sector = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
    return (sector * 60 + 360) % 360;
}

describe('Theme colours, default', () => {
    it.each(themes)('keeps errors red and warnings orange in « %s »', theme => {
        const at = read(themeVariables(theme, []));
        const error = hue(at('--color-error'));
        expect(error >= 345 || error <= 12, `error hue ${error}`).toBe(true);
        const warning = hue(at('--color-warning'));
        expect(warning > 18 && warning < 55, `warning hue ${warning}`).toBe(true);
        expect(contrast(at('--color-error'), at(CARD))).toBeGreaterThanOrEqual(3.7);
        expect(contrast(at('--text-on-error'), at('--color-error'))).toBeGreaterThanOrEqual(3.7);
    });

    it.each(COLOURED)('gives « %s » its own gains and losses, readable and apart', theme => {
        const at = read(themeVariables(theme, []));
        const gain = at('--color-positive');
        const loss = at('--color-negative');
        expect(apart(gain, loss)).toBeGreaterThan(0.15);
        for (const colour of [gain, loss]) expect(contrast(colour, at(CARD))).toBeGreaterThanOrEqual(4.5);
        expect(contrast(at('--text-on-positive'), gain)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(at('--text-on-negative'), loss)).toBeGreaterThanOrEqual(3.7);
        expect(apart(gain, resolve('--color-positive', themeVariables('light', []))), 'not the neutral green').toBeGreaterThan(0.05);
    });

    it.each(COLOURED)('gives « %s » chart colours of its own, apart from one another', theme => {
        const at = read(themeVariables(theme, []));
        const light = read(themeVariables('light', []));
        const colours = SERIES.map(name => at(`--color-accent-${name}`));
        for (const [i, colour] of colours.entries()) {
            expect(contrast(colour, at(CARD)), SERIES[i]).toBeGreaterThanOrEqual(3);
            for (let j = i + 1; j < colours.length; j++) expect(apart(colour, colours[j]), `${SERIES[i]} vs ${SERIES[j]}`).toBeGreaterThan(0.07);
        }
        expect(colours.filter((colour, i) => apart(colour, light(`--color-accent-${SERIES[i]}`)) > 0.02).length).toBeGreaterThanOrEqual(5);
    });
});

describe('Theme colours, full immersive', () => {
    it.each(themes)('turns the alerts of « %s » to the theme, still readable and apart', theme => {
        const at = read(immersive(theme));
        const before = read(themeVariables(theme, []));
        const warning = at('--color-warning');
        const error = at('--color-error');
        expect(apart(warning, before('--color-warning')) + apart(error, before('--color-error'))).toBeGreaterThan(0.05);
        expect(apart(warning, error), 'warning vs error').toBeGreaterThan(0.1);
        for (const colour of [warning, error]) expect(contrast(colour, at(CARD))).toBeGreaterThanOrEqual(4.5);
        expect(contrast(at('--text-on-error'), error)).toBeGreaterThanOrEqual(3.7);
    });
});
