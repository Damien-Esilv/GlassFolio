/** Main menu of the public site (TGLA-261): every entry is a prerendered page, and every old anchor has a page. */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { SHOWCASE_NAV_PAGES } from '../../../src/config/publicNav';
import { LEGACY_LANDING_ANCHORS, PUBLIC_ROUTES } from '../../../src/config/publicRoutes';

const root = path.resolve(__dirname, '../../..');
const llms = readFileSync(path.join(root, 'public/llms.txt'), 'utf8');

describe('Main menu of the public site', () => {
  it('lists prerendered pages only, each once', () => {
    const paths = SHOWCASE_NAV_PAGES.map((page) => page.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const page of SHOWCASE_NAV_PAGES) {
      expect(PUBLIC_ROUTES.find((route) => route.path === page.path)?.seoKey).toBe(page.key);
    }
    expect(PUBLIC_ROUTES.filter((route) => route.inMenu).map((route) => route.path)).toEqual(paths);
  });

  it('sends every section anchor of the old home page to a page of the menu', () => {
    const paths = new Set(SHOWCASE_NAV_PAGES.map((page) => page.path));
    expect(Object.keys(LEGACY_LANDING_ANCHORS).sort()).toEqual(['ai', 'faq', 'features', 'local-cloud', 'more', 'security', 'sync']);
    for (const target of Object.values(LEGACY_LANDING_ANCHORS)) expect(paths.has(target)).toBe(true);
  });

  it('lists every page of the menu in llms.txt for AI agents', () => {
    for (const page of SHOWCASE_NAV_PAGES) expect(llms).toContain(`https://glassfolio.dev/en${page.path})`);
  });
});
