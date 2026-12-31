import React, { useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import Layout from './components/Layout';
import Login from './pages/Login';
import { APP_ADDRESSES, APP_PAGES, CASHFLOW_SECTIONS, CashflowFrame, PasswordReset, SIGNED_OUT_PAGES, preloadAppPage } from './appPages';
import { PUBLIC_PAGES, publicPagesAt } from './publicPages';
import { DataProvider } from './context/DataContext';
import { useAuth } from './context/AuthContext';
import { AuthProvider } from './context/AuthProvider';
import './i18n'; // Initialize i18n

import { VaultGate } from './components/security/VaultGate';
import { CloudMisconfiguredScreen } from './components/security/CloudMisconfiguredScreen';
import { getAuthCapabilities } from './services/security/authCapabilities';
import { startPagePreloading } from './services/pagePreloading';
import { loadAhead } from './services/storage/chunkReload';
import { getAppTarget } from './config/deployment';
import { welcomePath } from './config/publicRoutes';
import { LazyArea } from './components/ui/LazyArea';
import { LoadingScreen } from './components/ui/LoadingScreen';
import { AppShellSkeleton } from './components/ui/skeleton/Skeleton';
import { ScrollToTop } from './components/ui/ScrollToTop';
import { LegacyHashRedirect } from './components/ui/LegacyHashRedirect';
import { ConsentGatedAnalytics } from './components/ConsentGatedAnalytics';

const Dashboard = APP_PAGES['/'];

/** A page of the signed-in app. */
const PrivatePage: React.FC<{ address: string; children: React.ReactNode }> = ({ address, children }) => (
  <VaultGate>
    <LazyArea id={address}>{children}</LazyArea>
  </VaultGate>
);

/** The session opens, or the vault asks for its password: the page that comes next is downloaded meanwhile. */
const OpeningSession: React.FC = () => {
  const { pathname } = useLocation();
  useEffect(() => { loadAhead(() => preloadAppPage(pathname)).catch(() => undefined); }, [pathname]);
  return <AppShellSkeleton />;
};

/** Signed out (sign-up, links of the emails): an empty page for the time it is downloaded. */
const SignedOutPage: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <React.Suspense fallback={<div className="min-h-screen bg-canvas" />}>{children}</React.Suspense>
);

const ProtectedRoute: React.FC<{ address: string; children: React.ReactNode }> = ({ address, children }) => {
  const { user, isLoading } = useAuth();
  const location = useLocation();
  const signedIn = Boolean(user);

  // Everything the page is made of is asked for at once: the frame of the cash flow would ask for its section last.
  // The page itself says it when something is missing.
  useEffect(() => { if (signedIn) preloadAppPage(location.pathname).catch(() => undefined); }, [signedIn, location.pathname]);

  if (isLoading) {
    return <OpeningSession />;
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return <PrivatePage address={address}>{children}</PrivatePage>;
};

/** The root: the dashboard once signed in, the sign-in page on an app host, the public home page elsewhere. */
const RootRoute: React.FC = () => {
  const { user, isLoading } = useAuth();
  const isAppHost = PUBLIC_PAGES === null || getAppTarget() === 'app';

  if (isLoading) {
    // On the app host the root is the dashboard: lay the shell out; a public visitor may land here, so keep the plain screen there
    return isAppHost ? <OpeningSession /> : <LoadingScreen />;
  }

  if (user) {
    return <PrivatePage address="/"><Dashboard /></PrivatePage>;
  }

  return <Navigate to={isAppHost ? '/login' : '/welcome'} replace />;
};

/** The public site inside the app, under /welcome and at its own addresses, except the ones that the app keeps for itself (TGLA-261). */
const publicRoutes = publicPagesAt(({ path, inMenu }) => [welcomePath(path), ...(path === '/' || inMenu ? [] : [path])]).map(({ address, Page }) => (
  <Route key={address} path={address} element={<React.Suspense fallback={<LoadingScreen />}><Page /></React.Suspense>} />
));

/** Loads the pages ahead of the click: the dashboard while the user signs in, then every other one (TGLA-443). */
const PagesAhead: React.FC = () => {
  const { user } = useAuth();
  const signedIn = Boolean(user);
  useEffect(() => startPagePreloading(preloadAppPage, signedIn ? APP_ADDRESSES : ['/']), [signedIn]);
  return null;
};

const App: React.FC = () => {
  if (getAuthCapabilities().misconfigured) {
    return <CloudMisconfiguredScreen />;
  }

  return (
    <AuthProvider>
      <PagesAhead />
      <DataProvider>
        {/* A click comes first: as a transition, the next page would wait until every counter and chart has stopped moving (TGLA-449) */}
        <Router useTransitions={false}>
          <ScrollToTop />
          <LegacyHashRedirect />
          <Layout>
            <Routes>
              <Route path="/" element={<RootRoute />} />
              {publicRoutes}

              <Route path="/login" element={<Login />} />
              <Route path="/forgot-password" element={<SignedOutPage><PasswordReset initialMode="request" /></SignedOutPage>} />
              <Route path="/reset-password" element={<SignedOutPage><PasswordReset initialMode="recover" /></SignedOutPage>} />
              {Object.entries(SIGNED_OUT_PAGES).map(([address, Page]) => <Route key={address} path={address} element={<SignedOutPage><Page /></SignedOutPage>} />)}

              {Object.entries(APP_PAGES).filter(([, Page]) => Page !== Dashboard).map(([address, Page]) => (
                <Route key={address} path={address} element={<ProtectedRoute address={address}><Page /></ProtectedRoute>} />
              ))}
              <Route element={<ProtectedRoute address="/cashflow"><CashflowFrame /></ProtectedRoute>}>
                {Object.entries(CASHFLOW_SECTIONS).map(([address, Section]) => <Route key={address} path={address} element={<Section />} />)}
              </Route>

              {/* Former addresses */}
              <Route path="/cashflow/overview" element={<Navigate to="/cashflow" replace />} />
              <Route path="/analytics/tax" element={<Navigate to="/tax" replace />} />
              <Route path="/reports" element={<Navigate to="/analytics" replace />} />
              <Route path="/reports/*" element={<Navigate to="/analytics" replace />} />
              <Route path="/goals" element={<Navigate to="/progress" replace />} />
              <Route path="/alerts" element={<Navigate to="/notifications" replace />} />

              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Layout>
          <ConsentGatedAnalytics />
        </Router>
      </DataProvider>
    </AuthProvider>
  );
};

export default App;
