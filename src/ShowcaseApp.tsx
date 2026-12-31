import React, { useEffect, useLayoutEffect, useState } from 'react';
import { BrowserRouter as Router, Routes, Route, Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AnimatePresence } from 'motion/react';
import { ConsentBanner } from './components/ConsentBanner';
import { buildAppDestinationUrl, getAppUrl } from './config/deployment';
import { useDisplayPreferences } from './hooks/useDisplayPreferences';
import { getInitialPublicPreferences } from './hooks/usePublicThemeLang';
import './i18n';

import { LoadingScreen } from './components/ui/LoadingScreen';
import { PublicPageSkeleton } from './components/ui/skeleton/Skeleton';
import { ScrollToTop } from './components/ui/ScrollToTop';
import { LegacyHashRedirect } from './components/ui/LegacyHashRedirect';
import { ConsentGatedAnalytics } from './components/ConsentGatedAnalytics';
import { PullToRefresh } from './components/ui/PullToRefresh';
import { PublicPageHead } from './components/landing/PublicPageHead';
import { findPublicRoute, languageBasename, languageFromPath, welcomePath } from './config/publicRoutes';
import { PUBLIC_PAGES, preloadPublicPage, publicPagesAt } from './publicPages';
import { startPagePreloading } from './services/pagePreloading';

const AppRedirectHandler: React.FC = () => {
  const location = useLocation();
  const { t } = useTranslation();
  const appUrl = getAppUrl();

  useEffect(() => {
    const isAppRoute =
      location.pathname === '/login' ||
      location.pathname === '/signup' ||
      location.pathname === '/forgot-password' ||
      location.pathname === '/reset-password' ||
      location.pathname.startsWith('/auth/');
    const targetPath = isAppRoute
      ? `${location.pathname}${location.search}${location.hash}`
      : '/';

    if (!appUrl) {
      // In local development or standalone mode without an app domain configured,
      // prevent infinite reload loop by remaining in place.
      return;
    }

    const { theme, language } = getInitialPublicPreferences();
    const destination = buildAppDestinationUrl(targetPath, { theme, lang: language });
    if (typeof window !== 'undefined' && destination && destination !== window.location.href) {
      window.location.assign(destination);
    }
  }, [location.pathname, location.search, location.hash, appUrl]);

  // No app address for this build: say so, instead of a spinner that never ends
  if (!appUrl) {
    return (
      <div role="alert" className="min-h-screen bg-canvas flex items-center justify-center p-6">
        <div className="max-w-sm w-full bg-card border border-subtle rounded-2xl p-6 text-center space-y-3">
          <p className="text-sm text-secondary">{t('landing:appUnavailable')}</p>
          <Link to="/" className="inline-block text-sm font-semibold text-brand hover:underline">{t('landing:appUnavailableBack')}</Link>
        </div>
      </div>
    );
  }

  return <LoadingScreen />;
};

/** Runs once the page's lazy chunk has hydrated, so a later remount never shows the fallback. */
const PageReady: React.FC<{ onReady: () => void }> = ({ onReady }) => {
  useEffect(onReady, [onReady]);
  return null;
};

interface ShowcaseRoutesProps {
  onPageReady?: () => void;
}

/** The public pages, without a router so the prerender can wrap them in a StaticRouter. */
export const ShowcaseRoutes: React.FC<ShowcaseRoutesProps> = ({ onPageReady }) => {
  return (
    <>
        <PublicPageHead />
        <ScrollToTop />
        <LegacyHashRedirect />
        <PullToRefresh>
          <React.Suspense fallback={<PublicPageSkeleton />}>
            {onPageReady && <PageReady onReady={onPageReady} />}
            <Routes>
            {publicPagesAt(({ path }) => [path, welcomePath(path)]).map(({ address, Page }) => <Route key={address} path={address} element={<Page />} />)}

            {/* If redirected or deep-linked to app routes on showcase domain, redirect to app */}
            <Route path="/login" element={<AppRedirectHandler />} />
            <Route path="/signup" element={<AppRedirectHandler />} />
            <Route path="/auth/confirm" element={<AppRedirectHandler />} />
            <Route path="/forgot-password" element={<AppRedirectHandler />} />
            <Route path="/reset-password" element={<AppRedirectHandler />} />

            {PUBLIC_PAGES && <Route path="*" element={<PUBLIC_PAGES.notFound />} />}
          </Routes>
        </React.Suspense>
        </PullToRefresh>
        <ConsentBanner />
        <ConsentGatedAnalytics />
    </>
  );
};

/**
 * Keeps the prerendered HTML and its hydration free of entry styles: without this, `initial` styles
 * would ship every animated block at opacity 0, invisible to anything that doesn't run JavaScript.
 */
export const PrerenderedMotion: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <AnimatePresence initial={false}>
    <React.Fragment key="prerendered">{children}</React.Fragment>
  </AnimatePresence>
);

export interface ShowcaseAppProps {
  /** The page was served as prerendered HTML (dist/_p) */
  prerendered?: boolean;
  /** The page is on screen, so the loader can go */
  onVisible?: () => void;
}

export const ShowcaseApp: React.FC<ShowcaseAppProps> = ({ prerendered = false, onVisible }) => {
  // Router basename: every internal link and route of a public page stays under its language prefix
  const pathLanguage = languageFromPath(window.location.pathname);
  const basename = pathLanguage ? languageBasename(pathLanguage) : undefined;
  const [pageReady, setPageReady] = useState(false);
  const markReady = React.useCallback(() => setPageReady(true), []);

  useDisplayPreferences();

  // The page under the pointer or the finger, ahead of the click
  useEffect(() => startPagePreloading(async (path) => { if (findPublicRoute(path)) await preloadPublicPage(path); }, []), []);

  // Before paint, once the remounted page has its `initial` styles: its entry animations start hidden
  useLayoutEffect(() => {
    if (!pageReady) return;
    document.documentElement.classList.remove('prerender-pending');
    onVisible?.();
  }, [pageReady, onVisible]);

  // Remounted once hydrated: React keeps the server's attributes on hydration, and links, theme and
  // app URLs depend on the visitor (preferences, host), which the static HTML can't know. The
  // remount is also what plays the entry and scroll animations.
  if (!prerendered || pageReady) {
    return (
      <Router basename={basename}>
        <ShowcaseRoutes />
      </Router>
    );
  }

  return (
    <PrerenderedMotion>
      <Router basename={basename}>
        <ShowcaseRoutes onPageReady={markReady} />
      </Router>
    </PrerenderedMotion>
  );
};

export default ShowcaseApp;
