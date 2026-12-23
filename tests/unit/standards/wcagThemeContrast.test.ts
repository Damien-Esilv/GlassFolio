import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { THEME_CATALOG } from '../../../src/constants/themeCatalog';

/**
 * WCAG 2.1 Typography Contrast Audit across every theme in `src/index.css` (TGLA-212).
 *
 * Ensures every theme registered in `THEME_CATALOG` defines `--bg-canvas`, `--bg-card`, `--bg-subtle`, `--text-primary`, `--text-secondary`, and
 * `--text-tertiary` with sufficient WCAG relative luminance contrast so text never becomes unreadable.
 */

function parseHexToRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16),
      parseInt(clean[1] + clean[1], 16),
      parseInt(clean[2] + clean[2], 16),
    ];
  }
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const toLinear = (channel: number): number => {
    const s = channel / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(parseHexToRgb(hexA));
  const lumB = relativeLuminance(parseHexToRgb(hexB));
  const brightest = Math.max(lumA, lumB);
  const darkest = Math.min(lumA, lumB);
  return (brightest + 0.05) / (darkest + 0.05);
}

/** Perceptual distance (OKLab): under about 0.06 two colours read as the same one. */
function colorDistance(hexA: string, hexB: string): number {
  const oklab = (hex: string): [number, number, number] => {
    const [r, g, b] = parseHexToRgb(hex).map((channel) => {
      const s = channel / 255;
      return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
  };
  const a = oklab(hexA);
  const b = oklab(hexB);
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function extractThemeVariables(cssContent: string): Record<string, Record<string, string>> {
  const blocks: Record<string, string> = {};

  const rootMatch = cssContent.match(/:root\s*\{([^}]+)\}/);
  if (rootMatch) blocks.light = rootMatch[1];

  for (const themeId of THEME_CATALOG.map((t) => t.key).filter((key) => key !== 'light')) {
    const regex = new RegExp(`\\[data-theme=['"]${themeId}['"]\\][^{]*\\{([^}]+)\\}`);
    const match = cssContent.match(regex);
    if (match) blocks[themeId] = match[1];
  }

  const parsed: Record<string, Record<string, string>> = {};
  for (const [themeId, body] of Object.entries(blocks)) {
    parsed[themeId] = {};
    const varRegex = /(--[a-zA-Z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,6})\b/g;
    let match: RegExpExecArray | null;
    while ((match = varRegex.exec(body)) !== null) {
      parsed[themeId][match[1]] = match[2];
    }
  }
  return parsed;
}

/** The unlockable themes: each has its own accent, also used for the selected sidebar entry (TGLA-369). */
const COLOURED_THEMES = ['coral', 'azure', 'salmon', 'forest', 'vermilion-night', 'crimson', 'latte', 'vermilion', 'sakura', 'amethyst'] as const;

describe('WCAG 2.1 Typography Contrast Invariants (TGLA-212)', () => {
  const cssPath = path.resolve(process.cwd(), 'src/index.css');
  const cssContent = fs.readFileSync(cssPath, 'utf8');
  const themeVars = extractThemeVariables(cssContent);

  it('defines CSS token blocks for every theme in THEME_CATALOG', () => {
    for (const theme of THEME_CATALOG) {
      expect(themeVars[theme.key]).toBeDefined();
      expect(themeVars[theme.key]['--bg-canvas']).toBeTruthy();
      expect(themeVars[theme.key]['--bg-card']).toBeTruthy();
      expect(themeVars[theme.key]['--bg-subtle']).toBeTruthy();
      expect(themeVars[theme.key]['--text-primary']).toBeTruthy();
      expect(themeVars[theme.key]['--text-secondary']).toBeTruthy();
      expect(themeVars[theme.key]['--text-tertiary']).toBeTruthy();
    }
  });

  it.each(THEME_CATALOG.map((t) => t.key))(
    'enforces WCAG AA contrast (>= 4.5:1) for --text-primary and --text-secondary across surfaces in "%s" theme',
    (themeId) => {
      const vars = themeVars[themeId];
      for (const bgToken of ['--bg-canvas', '--bg-card'] as const) {
        const primaryRatio = contrastRatio(vars['--text-primary'], vars[bgToken]);
        const secondaryRatio = contrastRatio(vars['--text-secondary'], vars[bgToken]);

        expect(primaryRatio).toBeGreaterThanOrEqual(7.0); // AAA for primary text
        expect(secondaryRatio).toBeGreaterThanOrEqual(4.5); // AA for secondary text
      }
    }
  );

  it.each(THEME_CATALOG.map((t) => t.key))(
    'enforces readable contrast (>= 4.5:1 on card/canvas, >= 4.3:1 on subtle) for --text-tertiary in "%s" theme',
    (themeId) => {
      const vars = themeVars[themeId];
      expect(contrastRatio(vars['--text-tertiary'], vars['--bg-card'])).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(vars['--text-tertiary'], vars['--bg-canvas'])).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(vars['--text-tertiary'], vars['--bg-subtle'])).toBeGreaterThanOrEqual(4.3);
    }
  );

  // Coral and Vermilion have a red or orange accent: a loss must never look like a button or a link (TGLA-369).
  it.each(COLOURED_THEMES)('keeps losses apart from buttons and links in the "%s" theme', (themeId) => {
    const vars = themeVars[themeId];
    for (const accent of ['--color-primary', '--color-brand'] as const) {
      expect(colorDistance(vars['--color-negative'], vars[accent]), accent).toBeGreaterThan(0.12);
    }
    for (const surface of ['--bg-canvas', '--bg-card', '--bg-subtle'] as const) {
      expect(contrastRatio(vars['--color-negative'], vars[surface]), surface).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrastRatio(vars['--color-brand'], vars['--bg-card'])).toBeGreaterThanOrEqual(4);
    // "Delete" buttons are filled with the loss colour, light in the dark themes
    const danger = vars['--text-on-negative'] ?? themeVars.light['--text-on-negative'];
    expect(contrastRatio(danger, vars['--color-negative'])).toBeGreaterThanOrEqual(3.7);
    // Button labels: white, or the dark label of a theme whose buttons are too bright for white (Forest)
    const label = vars['--text-on-primary'] ?? themeVars.light['--text-on-primary'];
    expect(contrastRatio(label, vars['--color-primary'])).toBeGreaterThanOrEqual(3.7);
    expect(contrastRatio(label, vars['--color-primary-hover'])).toBeGreaterThanOrEqual(3.7);
  });

  it.each(COLOURED_THEMES)('gives the selected sidebar entry a strong, readable colour of the "%s" theme', (themeId) => {
    const body = cssContent.match(new RegExp(`\\[data-theme='${themeId}'\\]\\s*\\{([^}]+)\\}`))?.[1] ?? '';
    const token = (name: string): string => {
      const value = body.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1] ?? '';
      const reference = value.match(/^var\((--[a-z-]+)\)$/)?.[1];
      return reference ? themeVars[themeId][reference] ?? themeVars.light[reference] : value;
    };
    expect(contrastRatio(token('--text-nav-active'), token('--bg-nav-active'))).toBeGreaterThanOrEqual(3.7);
    // Not the discreet fill of the base themes: it stands out from the sidebar
    expect(colorDistance(token('--bg-nav-active'), themeVars[themeId]['--bg-card'])).toBeGreaterThan(0.1);
    expect(body).toMatch(/--bg-nav-section:\s*color-mix\(in srgb, var\(--(?:color-primary|bg-nav-active)\)/);
  });

  // Without it the browser draws its own parts for a light page: a black calendar icon in the date fields of a dark theme.
  it('tells the browser whether the page is light or dark', () => {
    const block = (selector: string): string => cssContent.slice(cssContent.indexOf(`${selector} {`)).match(/\{([^}]+)\}/)?.[1] ?? '';
    expect(block(':root')).toMatch(/^\s*color-scheme:\s*light;/m);
    // The anti-bot widget keeps its transparent background
    expect(block('iframe')).toMatch(/^\s*color-scheme:\s*light;/m);
    // Every dark theme puts `.dark` on <html> (applyDomTheme)
    expect(block('.dark')).toMatch(/^\s*color-scheme:\s*dark;/m);
    for (const { key } of THEME_CATALOG.filter((theme) => !['light', 'dark'].includes(theme.key))) {
      expect(block(`[data-theme='${key}']`), key).not.toMatch(/color-scheme/);
    }
  });

  // A light coloured theme has a tinted page: the white cards must stand out from it.
  it.each(['coral', 'azure', 'salmon', 'crimson', 'latte', 'vermilion', 'amethyst'])('tints the page behind the cards in the "%s" theme', (themeId) => {
    expect(colorDistance(themeVars[themeId]['--bg-canvas'], themeVars[themeId]['--bg-card'])).toBeGreaterThan(0.02);
  });
});
