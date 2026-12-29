import './config/zodRuntime';
import React from 'react';
import ReactDOM from 'react-dom/client';
// Inter is self-hosted (no request to Google Fonts, hence no visitor IP sent to a third party).
import './fonts.css';
import './index.css';
import { consumeUrlBootstrapParams } from './config/urlBootstrap';
import { getLocalhostRedirect } from './config/loopbackRedirect';
import { installTrustedTypesDefaultPolicy } from './services/security/trustedTypes';
import { applyAnimationTimings } from './constants/animations';
import { bootstrapLocalPersistence } from './services/storage/localPersistenceBootstrap';
import { installChunkReloadHandler } from './services/storage/chunkReload';
import { AppErrorBoundary } from './components/ui/AppErrorBoundary';
import { getSyncedPublicLanguage } from './services/storage/publicPreferencesSync';
import { DEFAULT_PUBLIC_LANGUAGE, languageFromPath } from './config/publicRoutes';
import { startAppIconSync } from './services/preferences/appIcon';
import { applyLogoAttribute } from './services/preferences/logoPreference';
import { applyMotionAttributes, isMotionEnabled } from './services/preferences/motionPreferences';
import { applyImmersiveColours } from './services/preferences/immersiveColours';
import { applyAccessibilityAttributes } from './services/preferences/accessibilityPreferences';

// Opened on 127.0.0.1: go to localhost, the address on which every browser feature works
const localhostUrl = getLocalhostRedirect(window.location);
if (localhostUrl) {
  window.location.replace(localhostUrl);
  throw new Error('Redirecting to localhost');
}

// Synchronous preference & URL handoff bootstrap before any render
consumeUrlBootstrapParams();

// Before any library code runs: Trusted Types `default` policy (same-origin script URLs only)
installTrustedTypesDefaultPolicy();

// One source for every animation duration: the CSS classes read the timings of animations.ts
applyAnimationTimings(document.documentElement);

// The animation preference of this device (TGLA-348), on <html> before the first paint
applyMotionAttributes();
applyAccessibilityAttributes();
applyImmersiveColours();
applyLogoAttribute();
startAppIconSync();

// A chunk of the previous build is gone after a deployment: reload once instead of a blank page
installChunkReloadHandler();

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const isShowcaseBuild = import.meta.env.VITE_APP_TARGET === 'showcase';
const isAppBuild = import.meta.env.VITE_APP_TARGET === 'app';

// Static HTML from dist/_p (showcase project only)
const isPrerendered = !isAppBuild && rootElement.hasAttribute('data-prerendered');
const isShowcase = isShowcaseBuild || isPrerendered;

// Resolved at build time so each target's bundle leaves the other one out (Docker has no showcase)
const ShowcaseApp = isAppBuild ? null : React.lazy(() => import('./ShowcaseApp'));
const FullApp = isShowcaseBuild ? null : React.lazy(() => import('./App'));
const StartupFailure = React.lazy(() => import('./components/security/LocalVaultStartupFailure'));

const PrerenderLoader = React.lazy(() => import('./components/ui/LoadingScreen'));
const PRERENDER_LOADER_DELAY_MS = 150;

const fallback = <div className="min-h-screen bg-canvas" />;

const wrapTree = (content: React.ReactNode): React.ReactElement => (
  <React.StrictMode>
    <AppErrorBoundary>
      <React.Suspense fallback={fallback}>{content}</React.Suspense>
    </AppErrorBoundary>
  </React.StrictMode>
);

let root: ReactDOM.Root | null = null;

const renderApp = (): void => {
  root ??= ReactDOM.createRoot(rootElement);
  root.render(wrapTree(isShowcase && ShowcaseApp ? <ShowcaseApp /> : FullApp && <FullApp />));
};

/** The orb while a hidden prerendered page loads, skipped on a connection fast enough not to need it. */
const showPrerenderLoader = (): (() => void) => {
  let loaderRoot: ReactDOM.Root | null = null;
  const timer = window.setTimeout(() => {
    const host = document.createElement('div');
    host.id = 'prerender-loader';
    document.body.append(host);
    loaderRoot = ReactDOM.createRoot(host);
    loaderRoot.render(<React.Suspense fallback={fallback}><PrerenderLoader /></React.Suspense>);
  }, PRERENDER_LOADER_DELAY_MS);
  return () => {
    window.clearTimeout(timer);
    loaderRoot?.unmount();
  };
};

/** Static HTML has the language of its URL: a visitor who chose another one replaces it instead of hydrating it. */
const renderPrerendered = async (): Promise<void> => {
  if (isAppBuild) return;
  const hideLoader = showPrerenderLoader();
  const { ShowcaseApp: LoadedShowcaseApp, preloadPublicPage } = await import('./ShowcaseApp');
  await preloadPublicPage(window.location.pathname);
  const tree = wrapTree(<LoadedShowcaseApp prerendered onVisible={hideLoader} />);
  // Without entrance animations (system setting or the visitor's choice), Motion's first render differs from the static HTML
  const reducedMotion = !isMotionEnabled('entrances');
  // The static HTML is in the language of its own address (the 404 page is always the default one)
  const staticLanguage = languageFromPath(rootElement.getAttribute('data-prerendered') ?? '') ?? DEFAULT_PUBLIC_LANGUAGE;
  if (!reducedMotion && getSyncedPublicLanguage() === staticLanguage) {
    root = ReactDOM.hydrateRoot(rootElement, tree);
  } else {
    root = ReactDOM.createRoot(rootElement);
    root.render(tree);
  }
};

const renderStartupFailure = (message: string): void => {
  root ??= ReactDOM.createRoot(rootElement);
  root.render(
    <React.Suspense fallback={fallback}>
      <StartupFailure initialDetail={message} onRecovered={renderApp} />
    </React.Suspense>
  );
};

// Local mode: the server's vault snapshot must be in memory before any service reads storage.
// The showcase build has no app data, so it starts immediately.
const start = async (): Promise<void> => {
  if (!isAppBuild && isPrerendered) {
    await renderPrerendered();
    return;
  }
  if (isShowcase) {
    renderApp();
    return;
  }
  const result = await bootstrapLocalPersistence();
  if (result.status === 'ready') renderApp();
  else renderStartupFailure(result.message);
};

start().catch((err: unknown) => {
  // Never a blank page: an unexpected startup error gets the same recovery screen
  renderStartupFailure(err instanceof Error ? err.message : String(err));
});
