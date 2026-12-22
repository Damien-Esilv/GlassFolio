import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postcss from 'postcss';
import tailwindcss from '@tailwindcss/postcss';
import tailwindConfig from '../../../tailwind.config';
import { buildThemeColors, colorValue, extractCssVariableNames } from '../../../src/config/tailwindTheme.mjs';

const root = process.cwd();
const stylesheet = readFileSync(join(root, 'src/index.css'), 'utf-8');

/**
 * Compiles the given classes with Tailwind 4 and a JS config extending the theme with `buildThemeColors(css)`,
 * the way src/index.css loads tailwind.config.ts through @config.
 */
async function compileClasses(themeCss: string, classes: string): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'gf-tw-'));
  try {
    const configPath = join(dir, 'tailwind.config.mjs');
    writeFileSync(configPath, `export default { theme: { extend: ${JSON.stringify(buildThemeColors(themeCss))} } };`);
    const input = `@import "tailwindcss/utilities" source(none);\n@config "${configPath}";\n@source inline("${classes}");`;
    const result = await postcss([tailwindcss({ base: root, optimize: false })]).process(input, { from: join(root, 'src/test.css') });
    return result.css;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('Tailwind theme derived from src/index.css (E31 — TGLA-141)', () => {
  describe('extractCssVariableNames', () => {
    it('returns declared custom properties once, sorted, ignoring comments and var() uses', () => {
      const css = `
        /* --color-commented: red; */
        :root { --color-b: #000; --color-a: var(--color-b); }
        [data-theme='x'] { --color-a: #fff; --Text-Mixed: 1px; }
        .x { color: var(--color-never-declared); }
      `;
      expect(extractCssVariableNames(css)).toEqual(['--Text-Mixed', '--color-a', '--color-b']);
    });
  });

  describe('buildThemeColors', () => {
    it('maps each variable family to its Tailwind table', () => {
      const tables = buildThemeColors(`
        :root {
          --color-positive: #0f0; --color-accent-green: #0f0;
          --text-primary: #111; --bg-card: #fff; --border-strong: #999;
          --shadow-card: none; --font-size: 1px; --spacing: 2px;
        }`);
      expect(tables.colors).toEqual({ positive: colorValue('--color-positive'), 'accent-green': colorValue('--color-accent-green') });
      expect(tables.textColor).toEqual({ primary: colorValue('--text-primary') });
      expect(tables.backgroundColor).toEqual({ card: colorValue('--bg-card') });
      expect(tables.borderColor).toEqual({ strong: colorValue('--border-strong'), border: colorValue('--border-subtle') });
    });

    it('turns a variable added to the stylesheet into working utilities with no other change', async () => {
      const css = await compileClasses(':root { --color-ocean: #123456; --bg-panel: #abcdef; }', 'text-ocean bg-ocean border-ocean ring-ocean bg-panel');

      expect(css).toMatch(/\.text-ocean\s*\{[^}]*color:\s*var\(--color-ocean\)/);
      expect(css).toMatch(/\.bg-ocean\s*\{[^}]*background-color:\s*var\(--color-ocean\)/);
      expect(css).toMatch(/\.border-ocean\s*\{[^}]*border-color:\s*var\(--color-ocean\)/);
      expect(css).toMatch(/\.ring-ocean\s*\{[^}]*--tw-ring-color:\s*var\(--color-ocean\)/);
      expect(css).toMatch(/\.bg-panel\s*\{[^}]*background-color:\s*var\(--bg-panel\)/);
    });
  });

  describe('opacity modifiers', () => {
    it('emits CSS for /NN modifiers from the single parent variable, and the exact variable without a modifier', async () => {
      const css = await compileClasses(
        ':root { --color-ocean: #123456; --bg-panel: #abcdef; --border-subtle: #222222; }',
        'bg-ocean bg-ocean/10 text-ocean/60 border-ocean/30 bg-panel/60 border-border/50',
      );

      expect(colorValue('--color-ocean')).toBe('var(--color-ocean)');
      expect(css).toMatch(/\.bg-ocean\\\/10\s*\{[^}]*color-mix\(in [a-z]+, var\(--color-ocean\) 10%, transparent\)/);
      expect(css).toMatch(/\.text-ocean\\\/60\s*\{[^}]*var\(--color-ocean\) 60%/);
      expect(css).toMatch(/\.border-ocean\\\/30\s*\{[^}]*var\(--color-ocean\) 30%/);
      expect(css).toMatch(/\.bg-panel\\\/60\s*\{[^}]*var\(--bg-panel\) 60%/);
      expect(css).toMatch(/\.border-border\\\/50\s*\{[^}]*var\(--border-subtle\) 50%/);
      // no modifier: the exact variable, so the color is the theme's own
      expect(css).toMatch(/\.bg-ocean\s*\{\s*background-color:\s*var\(--color-ocean\);?\s*\}/);
    });
  });

  describe('the real tailwind.config.ts', () => {
    const extend = (tailwindConfig.theme?.extend ?? {}) as Record<string, Record<string, string>>;

    it('exposes every color/text/bg/border variable declared in src/index.css', () => {
      const tableByPrefix: Record<string, string> = { color: 'colors', text: 'textColor', bg: 'backgroundColor', border: 'borderColor' };
      const variables = extractCssVariableNames(stylesheet).filter((name) => /^--(color|text|bg|border)-/.test(name));
      expect(variables.length).toBeGreaterThan(30);
      for (const variable of variables) {
        const [, prefix, name] = variable.match(/^--([a-z]+)-(.+)$/) as RegExpMatchArray;
        expect(extend[tableByPrefix[prefix]]?.[name], `${variable} is missing from the Tailwind theme`).toBe(colorValue(variable));
      }
    });

    it('keeps the semantic utilities the app relies on', () => {
      const theme = extend;
      expect(theme.textColor.primary).toBe(colorValue('--text-primary'));
      expect(theme.textColor.secondary).toBe(colorValue('--text-secondary'));
      expect(theme.colors.positive).toBe(colorValue('--color-positive'));
      expect(theme.colors['accent-blue']).toBe(colorValue('--color-accent-blue'));
      expect(theme.backgroundColor.canvas).toBe(colorValue('--bg-canvas'));
      expect(theme.backgroundColor.card).toBe(colorValue('--bg-card'));
      expect(theme.colors['brand-static']).toBe(colorValue('--color-brand-static'));
      expect(theme.colors.primary).toBe(colorValue('--color-primary'));
      expect(theme.borderColor.subtle).toBe(colorValue('--border-subtle'));
      expect(theme.borderColor.border).toBe(colorValue('--border-subtle'));
      expect(theme.colors['negative-subtle']).toBe(colorValue('--color-negative-subtle'));
    });

    it('does not hand-list colors: they must be declared once, in src/index.css', () => {
      const source = readFileSync(join(root, 'tailwind.config.ts'), 'utf-8');
      expect(source).not.toMatch(/var\(--/);
      expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    });

    it('resolves every themed variable in every theme block of the stylesheet', () => {
      // each theme must define the variables the utilities point to, or the class would render nothing
      const themeBlocks = [...stylesheet.matchAll(/(?:\[data-theme=['"]([a-z]+)['"]\][^{]*|:root\s*)\{([^}]+)\}/g)];
      expect(themeBlocks.length).toBeGreaterThanOrEqual(4);
      const rootBlock = themeBlocks.find((block) => block[1] === undefined || block[1] === 'light')?.[2] ?? '';
      const baseVars = new Set(extractCssVariableNames(rootBlock));
      for (const [, theme, body] of themeBlocks) {
        if (!theme) continue;
        for (const variable of extractCssVariableNames(body)) {
          expect(baseVars.has(variable), `${variable} (theme ${theme}) has no base value in :root`).toBe(true);
        }
      }
    });
  });
});
