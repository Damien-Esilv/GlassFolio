/**
 * Product screenshots in public/screenshots, shared by the capture script (scripts/capture-screenshots.mjs) and
 * tests/unit/scripts/screenshots.test.ts. The files the build drops are listed in vite.config.ts (README_ONLY_ASSETS).
 */

/** Each language has its own set, public/screenshots/<lang>/, served to the visitors of that language. */
export const SCREENSHOT_LANGUAGES = ['en', 'fr'];

/**
 * Pages to capture, in order: the file is public/screenshots/<lang>/<name>.webp. `settleMs` covers the mock DB
 * delay, the price refresh and the chart animations.
 */
export const SCREENSHOT_SHOTS = [
  { name: 'dashboard', path: '/', settleMs: 14000 },
  { name: 'positions', path: '/positions', settleMs: 5000 },
  { name: 'analytics', path: '/analytics/performance', settleMs: 6000 },
  { name: 'fees', path: '/analytics/fees', settleMs: 5000 },
  { name: 'cashflow', path: '/cashflow', settleMs: 8000 },
  { name: 'cashflow-flows', path: '/cashflow/flows', settleMs: 8000 },
  { name: 'tax', path: '/tax', settleMs: 5000 },
  { name: 'import', path: '/import', settleMs: 4000 },
  { name: 'progress', path: '/progress', settleMs: 5000 },
  { name: 'connections', path: '/settings?tab=connections', settleMs: 5000 },
  // Last: the assistant panel stays open across navigation. `ask` is the emoji of a suggestion chip (the same in
  // every language); the demo assistant answers it offline from the demo data.
  { name: 'ai-assistant', path: '/', settleMs: 7000, openAssistant: true, ask: '📊' },
];
