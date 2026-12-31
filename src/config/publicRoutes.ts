/**
 * Public pages prerendered to static HTML (TGLA-193): single source for the build script, the
 * per-route <head>, vercel.json checks and the sitemap. Texts live in locales/{en,fr}/seo.json.
 */
export const SITE_ORIGIN = 'https://glassfolio.dev';

export type PublicSeoKey =
  | 'home' | 'features' | 'sync' | 'security' | 'ai' | 'localCloud' | 'faq'
  | 'selfHost' | 'download' | 'about' | 'roadmap' | 'changelog'
  | 'docs' | 'legal' | 'privacy' | 'terms' | 'cookies' | 'accessibility' | 'contact';

export interface PublicRoute {
  path: string;
  /** Output name under dist/_p/ */
  file: string;
  seoKey: PublicSeoKey;
  /** Keeps the SoftwareApplication JSON-LD of index.html (only pages about the product itself) */
  softwareSchema: boolean;
  /** Dated from the newest changelog entry in the sitemap */
  datedByChangelog: boolean;
  /** A subject of the main menu (src/config/publicNav.ts): an app that carries the site keeps this address for itself */
  inMenu?: true;
}

export const PUBLIC_ROUTES: readonly PublicRoute[] = [
  { path: '/', file: 'index', seoKey: 'home', softwareSchema: true, datedByChangelog: true },
  // One page per subject of the main menu (TGLA-261, src/config/publicNav.ts)
  { path: '/features', file: 'features', seoKey: 'features', softwareSchema: true, datedByChangelog: true, inMenu: true },
  { path: '/sync', file: 'sync', seoKey: 'sync', softwareSchema: true, datedByChangelog: false, inMenu: true },
  { path: '/security', file: 'security', seoKey: 'security', softwareSchema: true, datedByChangelog: false, inMenu: true },
  { path: '/ai', file: 'ai', seoKey: 'ai', softwareSchema: true, datedByChangelog: false, inMenu: true },
  { path: '/local-cloud', file: 'local-cloud', seoKey: 'localCloud', softwareSchema: true, datedByChangelog: false, inMenu: true },
  { path: '/faq', file: 'faq', seoKey: 'faq', softwareSchema: false, datedByChangelog: false, inMenu: true },
  { path: '/self-host', file: 'self-host', seoKey: 'selfHost', softwareSchema: true, datedByChangelog: false },
  { path: '/download', file: 'download', seoKey: 'download', softwareSchema: true, datedByChangelog: false },
  { path: '/docs', file: 'docs', seoKey: 'docs', softwareSchema: false, datedByChangelog: false },
  { path: '/about', file: 'about', seoKey: 'about', softwareSchema: false, datedByChangelog: false },
  { path: '/roadmap', file: 'roadmap', seoKey: 'roadmap', softwareSchema: false, datedByChangelog: true },
  { path: '/changelog', file: 'changelog', seoKey: 'changelog', softwareSchema: false, datedByChangelog: true },
  { path: '/legal', file: 'legal', seoKey: 'legal', softwareSchema: false, datedByChangelog: false },
  { path: '/privacy', file: 'privacy', seoKey: 'privacy', softwareSchema: false, datedByChangelog: false },
  { path: '/terms', file: 'terms', seoKey: 'terms', softwareSchema: false, datedByChangelog: false },
  { path: '/cookies', file: 'cookies', seoKey: 'cookies', softwareSchema: false, datedByChangelog: false },
  { path: '/accessibility', file: 'accessibility', seoKey: 'accessibility', softwareSchema: false, datedByChangelog: false },
  { path: '/contact', file: 'contact', seoKey: 'contact', softwareSchema: false, datedByChangelog: false },
];

/** Every public language lives under its own prefix. Adding one starts here, then locales and vercel.json. */
export const PUBLIC_LANGUAGES = ['en', 'fr'] as const;
export type PublicLanguage = (typeof PUBLIC_LANGUAGES)[number];

/** Language of x-default and of every visitor who states no preference */
export const DEFAULT_PUBLIC_LANGUAGE: PublicLanguage = 'en';

export const languageBasename = (language: PublicLanguage): string => `/${language}`;

/** A public path in a given language: /en/about, /fr/about, and /en or /fr for the home page. */
export const localizedPath = (path: string, language: PublicLanguage): string =>
  path === '/' ? languageBasename(language) : `${languageBasename(language)}${path}`;

/** The address of a public page in an app that carries the site: /welcome, /welcome/about */
export const welcomePath = (path: string): string => (path === '/' ? '/welcome' : `/welcome${path}`);

/** The language of an address, or undefined on one without a prefix (/, /welcome, an unknown path) */
export const languageFromPath = (pathname: string): PublicLanguage | undefined =>
  PUBLIC_LANGUAGES.find((language) => pathname === languageBasename(language) || pathname.startsWith(`${languageBasename(language)}/`));

export const canonicalUrl = (path: string, language: PublicLanguage = DEFAULT_PUBLIC_LANGUAGE): string =>
  `${SITE_ORIGIN}${localizedPath(path, language)}`;

/** The hreflang alternates of a page: every language, plus x-default */
export const alternateUrls = (path: string): Array<{ lang: string; href: string }> => [
  ...PUBLIC_LANGUAGES.map((lang) => ({ lang, href: canonicalUrl(path, lang) })),
  { lang: 'x-default', href: canonicalUrl(path, DEFAULT_PUBLIC_LANGUAGE) },
];

/**
 * Sections the home page had before it was split into pages (TGLA-261), and the page each one moved to: links shared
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

/** `/welcome/about`, `/en/about` and `/about` are the same page */
export const findPublicRoute = (pathname: string): PublicRoute | undefined => {
  const short = pathname.replace(new RegExp(`^/(welcome|${PUBLIC_LANGUAGES.join('|')})(?=/|$)`), '').replace(/\/+$/, '') || '/';
  return PUBLIC_ROUTES.find((route) => route.path === short);
};
