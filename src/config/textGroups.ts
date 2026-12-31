/**
 * The texts of the interface, by group: one file `locales/<language>/<group>.json` each. A screen downloads the groups
 * it shows, in one language only (TGLA-444): a page declares its own in `lazyPage`, and `loadTexts` brings any other.
 */
export const TEXT_GROUPS = [
    'about', 'ai', 'auth', 'cashflow', 'changelog', 'common', 'contact', 'crash', 'dashboard', 'desktop', 'docs', 'download',
    'estate', 'gamification', 'landing', 'legal', 'liabilities', 'navigation', 'notifications', 'portfolio', 'progress',
    'projection', 'reports', 'roadmap', 'security', 'selfhost', 'seo', 'settings', 'tax', 'transactions',
] as const;
export type TextGroup = (typeof TEXT_GROUPS)[number];

/** Downloaded with the app, whatever the page: sign-in, lock screen, menu and dashboard. Every group added here slows every start. */
export const APP_TEXTS: readonly TextGroup[] = ['common', 'navigation', 'auth', 'security', 'notifications', 'gamification', 'dashboard', 'portfolio', 'progress', 'desktop'];

/** Downloaded with the public site, whatever the page. */
export const SITE_TEXTS: readonly TextGroup[] = ['common', 'seo', 'landing'];
