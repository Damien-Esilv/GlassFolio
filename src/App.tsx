import React from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import Layout from './components/Layout';
import Dashboard from './pages/Dashboard';
import Positions from './pages/Positions';
import Transactions from './pages/Transactions';
import Portfolio from './pages/Portfolio';
import PortfolioHub from './pages/PortfolioHub';
import Analytics from './pages/Analytics';
import PortfolioPerformance from './pages/PortfolioPerformance';
import RealizedUnrealizedPL from './pages/RealizedUnrealizedPL';
import FeeAnalysis from './pages/FeeAnalysis';
import TaxHub from './pages/TaxHub';
import DeclarationAssistant from './pages/DeclarationAssistant';
import TaxOptimization from './pages/TaxOptimization';
import TaxGuide from './pages/TaxGuide';
import Settings from './pages/Settings';
import Notifications from './pages/Notifications';
import Progress from './pages/Progress';
import Login from './pages/Login';
import Signup from './pages/Signup';
import { PasswordResetFlow } from './pages/PasswordResetFlow';
import AuthConfirm from './pages/AuthConfirm';
import { DataProvider } from './context/DataContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { useTranslation } from 'react-i18next';
import './i18n'; // Initialize i18n
import './services/tax/taxI18n';

import { VaultGate } from './components/security/VaultGate';
import { CloudMisconfiguredScreen } from './components/security/CloudMisconfiguredScreen';
import { getAuthCapabilities } from './services/security/authCapabilities';
import { getAppTarget } from './config/deployment';
import { LoadingScreen } from './components/ui/LoadingScreen';
import { AppShellSkeleton, PageSkeleton } from './components/ui/skeleton/Skeleton';
import { ScrollToTop } from './components/ui/ScrollToTop';
import { LegacyHashRedirect } from './components/ui/LegacyHashRedirect';
import { ConsentGatedAnalytics } from './components/ConsentGatedAnalytics';

// Lazy-loaded showcase & legal pages to preserve core bundle budget
const isShowcaseExcluded = import.meta.env.VITE_APP_TARGET === 'app';
// Import tooling is only needed on /import: keep it out of the main bundle
// Only used on the return from Google sign-in: keep it (and the recovery-key modal) out of the main bundle.
const GoogleAuthCallback = React.lazy(() => import('./pages/GoogleAuthCallback').then((m) => ({ default: m.GoogleAuthCallback })));
const TaxPrepare = React.lazy(() => import('./pages/TaxPrepare'));
const TaxRates = React.lazy(() => import('./pages/TaxRates'));
const TaxEstate = React.lazy(() => import('./pages/TaxEstate'));
const ImportWizard = React.lazy(() => import('./pages/ImportWizard'));
const ImportHistory = React.lazy(() => import('./pages/ImportHistory'));
// Cash flow (Epic E52): charts stay out of the main bundle
const CashflowLayout = React.lazy(() => import('./pages/cashflow/CashflowLayout'));
const CashflowOverview = React.lazy(() => import('./pages/cashflow/CashflowOverview'));
const CashflowRecurring = React.lazy(() => import('./pages/cashflow/CashflowRecurring'));
const CashflowBudgets = React.lazy(() => import('./pages/cashflow/CashflowBudgets'));
const CashflowFlows = React.lazy(() => import('./pages/cashflow/CashflowFlows'));
const CashflowCategories = React.lazy(() => import('./pages/cashflow/CashflowCategories'));
const CashflowDistribution = React.lazy(() => import('./pages/cashflow/CashflowDistribution'));
const CashflowRents = React.lazy(() => import('./pages/cashflow/CashflowRents'));
const CashflowOperations = React.lazy(() => import('./pages/cashflow/CashflowOperations'));
const Liabilities = React.lazy(() => import('./pages/liabilities/Liabilities'));
const Projection = React.lazy(() => import('./pages/projection/Projection'));

const Landing = isShowcaseExcluded ? () => null : React.lazy(() => import('./pages/Landing'));
const LegalCenter = isShowcaseExcluded ? () => null : React.lazy(() => import('./pages/LegalCenter'));
const SelfHost = isShowcaseExcluded ? () => null : React.lazy(() => import('./pages/SelfHost'));
const Download = isShowcaseExcluded ? () => null : React.lazy(() => import('./pages/Download'));
const About = isShowcaseExcluded ? () => null : React.lazy(() => import('./pages/About'));
const Roadmap = isShowcaseExcluded ? () => null : React.lazy(() => import('./pages/Roadmap'));
const Changelog = isShowcaseExcluded ? () => null : React.lazy(() => import('./pages/Changelog'));
const Docs = isShowcaseExcluded ? () => null : React.lazy(() => import('./pages/Docs'));
const Contact = isShowcaseExcluded ? () => null : React.lazy(() => import('./pages/Contact'));
const Features = isShowcaseExcluded ? () => null : React.lazy(() => import('./pages/Features'));
const Sync = isShowcaseExcluded ? () => null : React.lazy(() => import('./pages/Sync'));
const SecurityPage = isShowcaseExcluded ? () => null : React.lazy(() => import('./pages/Security'));
const Ai = isShowcaseExcluded ? () => null : React.lazy(() => import('./pages/Ai'));
const LocalCloud = isShowcaseExcluded ? () => null : React.lazy(() => import('./pages/LocalCloud'));
const Faq = isShowcaseExcluded ? () => null : React.lazy(() => import('./pages/Faq'));

// Helper component for protected routes
const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return <AppShellSkeleton />;
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return <VaultGate>{children}</VaultGate>;
};

// Dual-mode Root Route: Authenticated -> Dashboard, Cloud/Unified -> Landing, App-only -> /login
const RootRoute: React.FC = () => {
  const { user, isLoading } = useAuth();
  const target = getAppTarget();

  if (isLoading) {
    // On the app host the root is the dashboard: lay the shell out; a public visitor may land here, so keep the plain screen there
    return isShowcaseExcluded || target === 'app' ? <AppShellSkeleton /> : <LoadingScreen />;
  }

  if (user) {
    return (
      <VaultGate>
        <Dashboard />
      </VaultGate>
    );
  }

  // App-only target (Docker container or cloud app subdomain) greets with /login
  if (isShowcaseExcluded || target === 'app') {
    return <Navigate to="/login" replace />;
  }

  // Unified or showcase target defaults unauthenticated visitors to /welcome
  return <Navigate to="/welcome" replace />;
};

const LazyLanding: React.FC = () => {
  if (isShowcaseExcluded || !Landing) {
    return <Navigate to="/login" replace />;
  }
  return (
    <React.Suspense fallback={<LoadingScreen />}>
      <Landing />
    </React.Suspense>
  );
};

const LazyLegalCenter: React.FC = () => {
  if (isShowcaseExcluded || !LegalCenter) {
    return <Navigate to="/login" replace />;
  }
  return (
    <React.Suspense fallback={<LoadingScreen />}>
      <LegalCenter />
    </React.Suspense>
  );
};

/** Public showcase page, excluded from the app-only (Docker) build like the landing. */
const lazyPublicPage = (Page: React.ComponentType): React.FC => {
  const LazyPublicPage: React.FC = () => {
    if (isShowcaseExcluded) {
      return <Navigate to="/login" replace />;
    }
    return (
      <React.Suspense fallback={<LoadingScreen />}>
        <Page />
      </React.Suspense>
    );
  };
  return LazyPublicPage;
};

const LazySelfHost = lazyPublicPage(SelfHost);
const LazyDownload = lazyPublicPage(Download);
const LazyAbout = lazyPublicPage(About);
const LazyRoadmap = lazyPublicPage(Roadmap);
const LazyChangelog = lazyPublicPage(Changelog);
const LazyDocs = lazyPublicPage(Docs);
const LazyContact = lazyPublicPage(Contact);
const LazyFeatures = lazyPublicPage(Features);
const LazySync = lazyPublicPage(Sync);
const LazySecurityPage = lazyPublicPage(SecurityPage);
const LazyAi = lazyPublicPage(Ai);
const LazyLocalCloud = lazyPublicPage(LocalCloud);
const LazyFaq = lazyPublicPage(Faq);

const App: React.FC = () => {
  if (getAuthCapabilities().misconfigured) {
    return <CloudMisconfiguredScreen />;
  }

  return (
    <AuthProvider>
      <DataProvider>
        <Router>
          <ScrollToTop />
          <LegacyHashRedirect />
          <Layout>
            <Routes>
              {/* Public Showcase & Legal Routes */}
              <Route path="/" element={<RootRoute />} />
              <Route path="/welcome" element={<LazyLanding />} />
              {/* Pages of the public main menu (TGLA-261): under /welcome only, the app keeps its own root paths */}
              <Route path="/welcome/features" element={<LazyFeatures />} />
              <Route path="/welcome/sync" element={<LazySync />} />
              <Route path="/welcome/security" element={<LazySecurityPage />} />
              <Route path="/welcome/ai" element={<LazyAi />} />
              <Route path="/welcome/local-cloud" element={<LazyLocalCloud />} />
              <Route path="/welcome/faq" element={<LazyFaq />} />
              <Route path="/legal" element={<LazyLegalCenter />} />
              <Route path="/privacy" element={<LazyLegalCenter />} />
              <Route path="/terms" element={<LazyLegalCenter />} />
              <Route path="/cookies" element={<LazyLegalCenter />} />
              <Route path="/accessibility" element={<LazyLegalCenter />} />
              <Route path="/self-host" element={<LazySelfHost />} />
              <Route path="/welcome/self-host" element={<LazySelfHost />} />
              <Route path="/download" element={<LazyDownload />} />
              <Route path="/welcome/download" element={<LazyDownload />} />
              <Route path="/about" element={<LazyAbout />} />
              <Route path="/welcome/about" element={<LazyAbout />} />
              <Route path="/roadmap" element={<LazyRoadmap />} />
              <Route path="/welcome/roadmap" element={<LazyRoadmap />} />
              <Route path="/changelog" element={<LazyChangelog />} />
              <Route path="/welcome/changelog" element={<LazyChangelog />} />
              <Route path="/docs" element={<LazyDocs />} />
              <Route path="/welcome/docs" element={<LazyDocs />} />
              <Route path="/contact" element={<LazyContact />} />
              <Route path="/welcome/contact" element={<LazyContact />} />
              <Route path="/welcome/legal" element={<LazyLegalCenter />} />
              <Route path="/welcome/privacy" element={<LazyLegalCenter />} />
              <Route path="/welcome/terms" element={<LazyLegalCenter />} />
              <Route path="/welcome/cookies" element={<LazyLegalCenter />} />
              <Route path="/welcome/accessibility" element={<LazyLegalCenter />} />

              <Route path="/login" element={<Login />} />
              <Route path="/signup" element={<Signup />} />
              <Route path="/auth/confirm" element={<AuthConfirm />} />
              <Route path="/auth/google-callback" element={<GoogleAuthCallback />} />
              <Route path="/forgot-password" element={<PasswordResetFlow initialMode="request" />} />
              <Route path="/reset-password" element={<PasswordResetFlow initialMode="recover" />} />
              <Route path="/portfolio" element={<ProtectedRoute><PortfolioHub /></ProtectedRoute>} />
              <Route path="/portfolio/summary" element={<ProtectedRoute><Portfolio /></ProtectedRoute>} />
              <Route path="/positions" element={<ProtectedRoute><Positions /></ProtectedRoute>} />
              <Route path="/transactions" element={<ProtectedRoute><Transactions /></ProtectedRoute>} />
              <Route path="/analytics" element={<ProtectedRoute><Analytics /></ProtectedRoute>} />
              <Route path="/analytics/performance" element={<ProtectedRoute><PortfolioPerformance /></ProtectedRoute>} />
              <Route path="/analytics/pl" element={<ProtectedRoute><RealizedUnrealizedPL /></ProtectedRoute>} />
              <Route path="/analytics/fees" element={<ProtectedRoute><FeeAnalysis /></ProtectedRoute>} />
              <Route path="/cashflow" element={<ProtectedRoute><React.Suspense fallback={<PageSkeleton />}><CashflowLayout /></React.Suspense></ProtectedRoute>}>
                <Route index element={<CashflowOverview />} />
                <Route path="overview" element={<Navigate to="/cashflow" replace />} />
                <Route path="flows" element={<CashflowFlows />} />
                <Route path="categories" element={<CashflowCategories />} />
                <Route path="distribution" element={<CashflowDistribution />} />
                <Route path="recurring" element={<CashflowRecurring />} />
                <Route path="budgets" element={<CashflowBudgets />} />
                <Route path="rents" element={<CashflowRents />} />
                <Route path="operations" element={<CashflowOperations />} />
              </Route>
              <Route path="/liabilities" element={<ProtectedRoute><React.Suspense fallback={<PageSkeleton />}><Liabilities /></React.Suspense></ProtectedRoute>} />
              <Route path="/analytics/projection" element={<ProtectedRoute><React.Suspense fallback={<PageSkeleton />}><Projection /></React.Suspense></ProtectedRoute>} />
              {/* /analytics/tax → redirect to the new fiscal module */}
              <Route path="/analytics/tax" element={<Navigate to="/tax" replace />} />

              {/* Fiscalité Module */}
              <Route path="/tax" element={<ProtectedRoute><TaxHub /></ProtectedRoute>} />
              <Route path="/tax/prepare" element={<ProtectedRoute><React.Suspense fallback={<PageSkeleton />}><TaxPrepare /></React.Suspense></ProtectedRoute>} />
              <Route path="/tax/declaration" element={<ProtectedRoute><DeclarationAssistant /></ProtectedRoute>} />
              <Route path="/tax/optimization" element={<ProtectedRoute><TaxOptimization /></ProtectedRoute>} />
              <Route path="/tax/estate" element={<ProtectedRoute><React.Suspense fallback={<PageSkeleton />}><TaxEstate /></React.Suspense></ProtectedRoute>} />
              <Route path="/tax/rates" element={<ProtectedRoute><React.Suspense fallback={<PageSkeleton />}><TaxRates /></React.Suspense></ProtectedRoute>} />
              <Route path="/tax/guide" element={<ProtectedRoute><TaxGuide /></ProtectedRoute>} />
              
              {/* Legacy route redirects */}
              <Route path="/reports" element={<Navigate to="/analytics" replace />} />
              <Route path="/reports/*" element={<Navigate to="/analytics" replace />} />
              <Route path="/goals" element={<Navigate to="/progress" replace />} />
              <Route path="/alerts" element={<Navigate to="/notifications" replace />} />

              <Route path="/notifications" element={<ProtectedRoute><Notifications /></ProtectedRoute>} />
              <Route path="/settings" element={<ProtectedRoute><Settings /></ProtectedRoute>} />
              <Route path="/progress" element={<ProtectedRoute><Progress /></ProtectedRoute>} />
              <Route path="/import" element={<ProtectedRoute><React.Suspense fallback={<PageSkeleton />}><ImportWizard /></React.Suspense></ProtectedRoute>} />
              <Route path="/import-history" element={<ProtectedRoute><React.Suspense fallback={<PageSkeleton />}><ImportHistory /></React.Suspense></ProtectedRoute>} />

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