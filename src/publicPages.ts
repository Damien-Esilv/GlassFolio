/**
 * The public pages, by subject (TGLA-443): the site and the app that carries it (development, Docker with the site) show
 * the same ones. Each one comes with its texts; those of every public page are in SITE_TEXTS.
 */
import { SITE_TEXTS } from './config/textGroups';
import { PUBLIC_ROUTES, findPublicRoute, type PublicRoute, type PublicSeoKey } from './config/publicRoutes';
import { lazyPage, type LazyPage } from './utils/lazyPage';

const describePublicPages = (): Record<PublicSeoKey | 'notFound', LazyPage> => {
  const legalCenter = lazyPage(() => import('./pages/LegalCenter'), [...SITE_TEXTS, 'legal']);
  return {
    home: lazyPage(() => import('./pages/Landing'), [...SITE_TEXTS]),
    features: lazyPage(() => import('./pages/Features'), [...SITE_TEXTS]),
    sync: lazyPage(() => import('./pages/Sync'), [...SITE_TEXTS]),
    security: lazyPage(() => import('./pages/Security'), [...SITE_TEXTS]),
    ai: lazyPage(() => import('./pages/Ai'), [...SITE_TEXTS]),
    localCloud: lazyPage(() => import('./pages/LocalCloud'), [...SITE_TEXTS]),
    faq: lazyPage(() => import('./pages/Faq'), [...SITE_TEXTS]),
    selfHost: lazyPage(() => import('./pages/SelfHost'), [...SITE_TEXTS, 'selfhost']),
    download: lazyPage(() => import('./pages/Download'), [...SITE_TEXTS, 'download']),
    about: lazyPage(() => import('./pages/About'), [...SITE_TEXTS, 'about']),
    roadmap: lazyPage(() => import('./pages/Roadmap'), [...SITE_TEXTS, 'roadmap']),
    changelog: lazyPage(() => import('./pages/Changelog'), [...SITE_TEXTS, 'changelog']),
    docs: lazyPage(() => import('./pages/Docs'), [...SITE_TEXTS, 'docs']),
    contact: lazyPage(() => import('./pages/Contact'), [...SITE_TEXTS, 'contact']),
    legal: legalCenter,
    privacy: legalCenter,
    terms: legalCenter,
    cookies: legalCenter,
    accessibility: legalCenter,
    notFound: lazyPage(() => import('./pages/NotFound'), [...SITE_TEXTS]),
  };
};

/** Null in the build of the app alone (Docker, app host): the files of the public pages are not even there. */
export const PUBLIC_PAGES = import.meta.env.VITE_APP_TARGET === 'app' ? null : describePublicPages();

/** What each address of the public pages shows; nothing in the build of the app alone. */
export const publicPagesAt = (addressesOf: (route: PublicRoute) => readonly string[]): { address: string; Page: LazyPage }[] =>
  PUBLIC_PAGES === null ? [] : PUBLIC_ROUTES.flatMap((route) => addressesOf(route).map((address) => ({ address, Page: PUBLIC_PAGES[route.seoKey] })));

export const preloadPublicPage = async (pathname: string): Promise<void> => {
  await PUBLIC_PAGES?.[findPublicRoute(pathname)?.seoKey ?? 'notFound'].preload();
};
