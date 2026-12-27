import { describe, it, expect } from 'vitest';
import { THEME_CATALOG } from '../../../src/constants/themeCatalog';
import { VISION, contrast, distance, resolve, seenAs, themeVariables, type Rgb } from './colourMaths';

/**
 * Accessibility mode (E64, TGLA-424): the « stronger contrast » and « colour blindness » options, computed in every
 * theme from src/index.css, color-mix() included.
 */
const themes = THEME_CATALOG.map(theme => theme.key);

describe('Accessibility mode, stronger contrast', () => {
    it.each(themes)('gives every text 7:1 and every line 3:1 in « %s »', theme => {
        const vars = themeVariables(theme, ['contrast']);
        const at = (name: string): Rgb => resolve(name, vars);
        for (const background of ['--bg-card', '--bg-canvas', '--bg-subtle']) {
            for (const text of ['--text-primary', '--text-secondary', '--text-tertiary']) {
                expect(contrast(at(text), at(background)), `${text} on ${background}`).toBeGreaterThanOrEqual(7);
            }
            expect(contrast(at('--border-subtle'), at(background)), `line on ${background}`).toBeGreaterThanOrEqual(3);
        }
        for (const colour of ['--color-positive', '--color-negative', '--color-warning', '--color-brand']) {
            expect(contrast(at(colour), at('--bg-card')), `${colour} on a card`).toBeGreaterThanOrEqual(4.5);
        }
        expect(contrast(at('--text-on-positive'), at('--color-positive'))).toBeGreaterThanOrEqual(4.5);
        expect(contrast(at('--text-on-negative'), at('--color-negative'))).toBeGreaterThanOrEqual(4.5);
    });
});

describe('Accessibility mode, colours for colour blindness', () => {
    it.each(themes)('keeps gains and losses apart and readable in « %s »', theme => {
        for (const options of [['color-safe'], ['contrast', 'color-safe']]) {
            const vars = themeVariables(theme, options);
            const gain = resolve('--color-positive', vars);
            const loss = resolve('--color-negative', vars);
            for (const [vision, matrix] of Object.entries(VISION)) {
                expect(distance(seenAs(gain, matrix), seenAs(loss, matrix)), vision).toBeGreaterThan(0.2);
            }
            expect(contrast(gain, resolve('--bg-card', vars)), 'gain').toBeGreaterThanOrEqual(4.5);
            expect(contrast(loss, resolve('--bg-card', vars)), 'loss').toBeGreaterThanOrEqual(4.5);
            expect(contrast(resolve('--text-on-positive', vars), gain)).toBeGreaterThanOrEqual(4.5);
            expect(contrast(resolve('--text-on-negative', vars), loss)).toBeGreaterThanOrEqual(4.5);
        }
    });
});
