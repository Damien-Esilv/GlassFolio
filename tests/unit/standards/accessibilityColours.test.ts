import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { THEME_CATALOG } from '../../../src/constants/themeCatalog';

/**
 * Accessibility mode (E64, TGLA-424): the « stronger contrast » and « colour blindness » options, computed in every
 * theme from src/index.css, color-mix() included.
 */
type Rgb = [number, number, number];
const css = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** Every variable of the rules whose selector is exactly this one. */
function variablesOf(selector: string): Record<string, string> {
    const found: Record<string, string> = {};
    for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (!selectors.split(',').map(part => part.trim().replace(/"/g, "'")).includes(selector)) continue;
        for (const [, name, value] of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) found[name] = value.trim();
    }
    return found;
}

const light = variablesOf(':root');

function themeVariables(theme: string, options: readonly string[]): Record<string, string> {
    const own = variablesOf(`[data-theme='${theme}']`);
    const all = { ...light, ...own };
    const isDark = luminance(resolve('--bg-card', all)) < 0.2;
    for (const option of options) {
        Object.assign(all, variablesOf(`html[data-a11y-${option}='on']`));
        if (isDark) Object.assign(all, variablesOf(`html.dark[data-a11y-${option}='on']`));
    }
    return all;
}

function resolve(value: string, vars: Record<string, string>): Rgb {
    const text = value.startsWith('--') ? vars[value] : value;
    const reference = text.match(/^var\((--[\w-]+)\)$/);
    if (reference) return resolve(reference[1], vars);
    const mix = text.match(/^color-mix\(in srgb, (.+?) (\d+)%, (.+)\)$/);
    if (mix) {
        const share = Number(mix[2]) / 100;
        const a = resolve(mix[1], vars);
        const b = resolve(mix[3], vars);
        return a.map((channel, i) => channel * share + b[i] * (1 - share)) as Rgb;
    }
    const hex = text.match(/^#([0-9a-f]{6})$/i);
    if (!hex) throw new Error(`Colour not understood: ${value} = ${text}`);
    return [0, 2, 4].map(i => parseInt(hex[1].slice(i, i + 2), 16)) as Rgb;
}

const linear = (channel: number): number => {
    const s = channel / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
function luminance(rgb: Rgb): number {
    return 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
}
function contrast(a: Rgb, b: Rgb): number {
    const [x, y] = [luminance(a), luminance(b)];
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Full red-blind and green-blind vision (Machado et al. 2009), on linear channels. */
const VISION = {
    protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
    deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
} as const;
const seenAs = (rgb: Rgb, matrix: readonly (readonly number[])[]): number[] => {
    const lin = rgb.map(linear);
    return matrix.map(row => Math.min(1, Math.max(0, row.reduce((sum, k, i) => sum + k * lin[i], 0))));
};
/** Distance in OKLab, from linear channels. */
function distance(a: number[], b: number[]): number {
    const lab = ([r, g, bl]: number[]): number[] => {
        const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * bl);
        const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * bl);
        const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * bl);
        return [
            0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
            1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
            0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
        ];
    };
    const [x, y] = [lab(a), lab(b)];
    return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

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
