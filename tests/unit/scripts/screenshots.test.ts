import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SCREENSHOT_LANGUAGES, SCREENSHOT_SHOTS } from '../../../scripts/lib/screenshots.mjs';

const PUBLIC_DIR = join(process.cwd(), 'public');
const shotNames = SCREENSHOT_SHOTS.map((shot) => shot.name);

/** The files vite.config.ts drops from the build (written inline there: the Docker image cannot import scripts/). */
const readmeOnlyAssets = (): string[] => {
  const config = readFileSync(join(process.cwd(), 'vite.config.ts'), 'utf8');
  const list = /const README_ONLY_ASSETS = \[([^\]]*)\];/.exec(config);
  if (!list) throw new Error('README_ONLY_ASSETS not found in vite.config.ts');
  return [...list[1].matchAll(/'([^']+)'/g)].map((match) => match[1]);
};

/**
 * The showcase and the READMEs show public/screenshots/<lang>/<name>.webp in the visitor's language
 * (scripts/capture-screenshots.mjs writes them, TGLA-264).
 */
describe('product screenshots', () => {
  it('captures 11 distinct pages', () => {
    expect(shotNames).toHaveLength(11);
    expect(new Set(shotNames).size).toBe(shotNames.length);
  });

  it.each(SCREENSHOT_LANGUAGES)('has exactly the captured screenshots in public/screenshots/%s', (lang) => {
    const files = readdirSync(join(PUBLIC_DIR, 'screenshots', lang)).sort();
    expect(files).toEqual(shotNames.map((name) => `${name}.webp`).sort());
  });

  it('keeps every language set in the build (the French site requested /screenshots/fr and got a 404)', () => {
    for (const lang of SCREENSHOT_LANGUAGES) {
      expect(readmeOnlyAssets().some((asset) => asset === `screenshots/${lang}` || asset.startsWith(`screenshots/${lang}/`))).toBe(false);
    }
  });

  it('drops only README files that exist', () => {
    expect(readmeOnlyAssets()).toEqual(['screenshots/readme-hero.webp', 'screenshots/Presentation.png']);
    for (const asset of readmeOnlyAssets()) {
      expect(existsSync(join(PUBLIC_DIR, asset)), asset).toBe(true);
    }
  });
});
