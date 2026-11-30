import { HelpCircle, Laptop, LayoutGrid, RefreshCw, ShieldCheck, Sparkles, type LucideIcon } from 'lucide-react';

/**
 * Pages of the public site's main menu (TGLA-261), in menu order: one source for the header, the mobile menu,
 * the footer's "Discover" column and the home page's overview cards. Each path is a route of PUBLIC_ROUTES.
 */
export type ShowcaseNavKey = 'features' | 'sync' | 'security' | 'ai' | 'localCloud' | 'faq';

export interface ShowcaseNavPage {
  key: ShowcaseNavKey;
  path: string;
  /** Menu label, under landing:header */
  labelKey: string;
  icon: LucideIcon;
}

export const SHOWCASE_NAV_PAGES: readonly ShowcaseNavPage[] = [
  { key: 'features', path: '/features', labelKey: 'landing:header.navFeatures', icon: LayoutGrid },
  { key: 'sync', path: '/sync', labelKey: 'landing:header.navSync', icon: RefreshCw },
  { key: 'security', path: '/security', labelKey: 'landing:header.navSecurity', icon: ShieldCheck },
  { key: 'ai', path: '/ai', labelKey: 'landing:header.navAi', icon: Sparkles },
  { key: 'localCloud', path: '/local-cloud', labelKey: 'landing:header.navLocalCloud', icon: Laptop },
  { key: 'faq', path: '/faq', labelKey: 'landing:header.navFaq', icon: HelpCircle },
];

/**
 * Sections the home page had before it was split into pages, and the page each one moved to: links shared
 * as `/#sync` or `/fr#faq` still land on the right content.
 */
export const LEGACY_LANDING_ANCHORS: Readonly<Record<string, string>> = {
  features: '/features',
  more: '/features',
  sync: '/sync',
  security: '/security',
  ai: '/ai',
  'local-cloud': '/local-cloud',
  faq: '/faq',
};
