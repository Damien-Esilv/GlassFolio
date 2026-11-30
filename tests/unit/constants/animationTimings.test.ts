/**
 * One source for animation timings (TGLA-267): src/constants/animations.ts. The CSS animation classes read its
 * values through variables, and the cash flow screens take their stagger and durations from it, like
 * Transactions and Positions.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import {
  ANIMATION_CSS_VARIABLES,
  MAX_STAGGER_STEPS,
  STAGGER_DELAY_MS,
  applyAnimationTimings,
  staggerDelayMs,
} from '../../../src/constants/animations';

const root = path.resolve(__dirname, '../../..');
const css = readFileSync(path.join(root, 'src/index.css'), 'utf8');

describe('animation timings', () => {
  it('writes the same fallbacks in index.css as the constants, and sets the variables on <html>', () => {
    for (const [name, value] of Object.entries(ANIMATION_CSS_VARIABLES)) {
      const fallbacks = [...css.matchAll(new RegExp(`var\\(${name}, ([0-9.]+ms)\\)`, 'g'))].map((match) => match[1]);
      expect(fallbacks.length, name).toBeGreaterThan(0);
      for (const fallback of fallbacks) expect(fallback, name).toBe(value);
    }
    applyAnimationTimings(document.documentElement);
    expect(document.documentElement.style.getPropertyValue('--anim-duration')).toBe(ANIMATION_CSS_VARIABLES['--anim-duration']);
  });

  it('gives every entrance class of index.css a duration from those variables', () => {
    for (const name of ['fade-in', 'fade-in-up', 'row-in', 'scale-up', 'slide-in-left', 'flow-draw']) {
      const rule = css.match(new RegExp(`\\.animate-${name} \\{([^}]*)\\}`))?.[1] ?? '';
      expect(rule, name).toMatch(/animation: \w+ var\(--anim-[a-z-]+, [0-9]+ms\)/);
    }
  });

  it('staggers a list at the common rhythm and stops after a dozen items', () => {
    expect(staggerDelayMs(0)).toBe(0);
    expect(staggerDelayMs(3)).toBe(3 * STAGGER_DELAY_MS);
    expect(staggerDelayMs(500)).toBe(MAX_STAGGER_STEPS * STAGGER_DELAY_MS);
  });

  it('keeps hard-coded durations and delays out of the cash flow screens', () => {
    const dirs = ['src/pages/cashflow', 'src/components/cashflow'];
    for (const dir of dirs) {
      for (const file of readdirSync(path.join(root, dir)).filter((name) => name.endsWith('.tsx'))) {
        const source = readFileSync(path.join(root, dir, file), 'utf8');
        expect(source, `${dir}/${file}`).not.toMatch(/animation(Duration|Begin)=\{\d/);
        expect(source, `${dir}/${file}`).not.toMatch(/animation(Duration|Delay)\s*:\s*['`]\d/);
        expect(source, `${dir}/${file}`).not.toMatch(/\*\s*\d+\s*\}ms/);
      }
    }
  });
});
