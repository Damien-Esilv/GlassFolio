/**
 * The pages of the signed-in app, by address (TGLA-443). Each one is downloaded with its texts the first time it is
 * opened, or ahead of the click, in this order: a new page is a new line here, and nothing more to download at startup.
 */
import { lazyPage, type LazyPage } from './utils/lazyPage';

export const APP_PAGES: Readonly<Record<string, LazyPage>> = {
  '/': lazyPage(() => import('./pages/Dashboard')),
  '/portfolio': lazyPage(() => import('./pages/PortfolioHub')),
  '/portfolio/summary': lazyPage(() => import('./pages/Portfolio')),
  '/positions': lazyPage(() => import('./pages/Positions'), ['transactions']),
  '/transactions': lazyPage(() => import('./pages/Transactions'), ['transactions']),
  '/analytics': lazyPage(() => import('./pages/Analytics'), ['reports']),
  '/analytics/performance': lazyPage(() => import('./pages/PortfolioPerformance'), ['reports']),
  '/analytics/pl': lazyPage(() => import('./pages/RealizedUnrealizedPL'), ['reports']),
  '/analytics/fees': lazyPage(() => import('./pages/FeeAnalysis'), ['reports']),
  '/analytics/projection': lazyPage(() => import('./pages/projection/Projection'), ['projection']),
  '/liabilities': lazyPage(() => import('./pages/liabilities/Liabilities'), ['liabilities']),
  '/tax': lazyPage(() => import('./pages/TaxHub'), ['tax']),
  '/tax/prepare': lazyPage(() => import('./pages/TaxPrepare'), ['tax']),
  '/tax/declaration': lazyPage(() => import('./pages/DeclarationAssistant'), ['tax']),
  '/tax/optimization': lazyPage(() => import('./pages/TaxOptimization'), ['tax']),
  '/tax/estate': lazyPage(() => import('./pages/TaxEstate'), ['tax', 'estate']),
  '/tax/rates': lazyPage(() => import('./pages/TaxRates'), ['tax']),
  '/tax/guide': lazyPage(() => import('./pages/TaxGuide'), ['tax']),
  '/progress': lazyPage(() => import('./pages/Progress')),
  '/notifications': lazyPage(() => import('./pages/Notifications')),
  '/settings': lazyPage(() => import('./pages/Settings'), ['settings']),
  '/import': lazyPage(() => import('./pages/ImportWizard'), ['transactions']),
  '/import-history': lazyPage(() => import('./pages/ImportHistory'), ['transactions']),
};

/** One page whose sections are tabs (config/cashflowPages.ts): the frame stays when the section changes. */
export const CashflowFrame = lazyPage(() => import('./pages/cashflow/CashflowLayout'), ['cashflow']);
export const CASHFLOW_SECTIONS: Readonly<Record<string, LazyPage>> = {
  '/cashflow': lazyPage(() => import('./pages/cashflow/CashflowOverview'), ['cashflow']),
  '/cashflow/flows': lazyPage(() => import('./pages/cashflow/CashflowFlows'), ['cashflow']),
  '/cashflow/categories': lazyPage(() => import('./pages/cashflow/CashflowCategories'), ['cashflow']),
  '/cashflow/distribution': lazyPage(() => import('./pages/cashflow/CashflowDistribution'), ['cashflow']),
  '/cashflow/recurring': lazyPage(() => import('./pages/cashflow/CashflowRecurring'), ['cashflow']),
  '/cashflow/budgets': lazyPage(() => import('./pages/cashflow/CashflowBudgets'), ['cashflow']),
  '/cashflow/rents': lazyPage(() => import('./pages/cashflow/CashflowRents'), ['cashflow']),
  '/cashflow/operations': lazyPage(() => import('./pages/cashflow/CashflowOperations'), ['cashflow']),
};

/** Every page of the menu and the ones they lead to, in the order in which they are loaded ahead. */
export const APP_ADDRESSES: readonly string[] = [...Object.keys(APP_PAGES), ...Object.keys(CASHFLOW_SECTIONS)];

/** Signed out. The sign-in page is not here: it comes with the app, almost every start goes through it. */
export const PasswordReset = lazyPage<{ initialMode?: 'request' | 'recover' }>(() => import('./pages/PasswordResetFlow'));
export const SIGNED_OUT_PAGES: Readonly<Record<string, LazyPage>> = {
  '/signup': lazyPage(() => import('./pages/Signup')),
  '/auth/confirm': lazyPage(() => import('./pages/AuthConfirm')),
  '/auth/google-callback': lazyPage(() => import('./pages/GoogleAuthCallback')),
};

/** Loads the page of an address ahead of its display; an address without a page brings nothing. */
export const preloadAppPage = async (pathname: string): Promise<void> => {
  const section = CASHFLOW_SECTIONS[pathname];
  const reset = pathname === '/forgot-password' || pathname === '/reset-password';
  await Promise.all(section ? [CashflowFrame.preload(), section.preload()] : [(reset ? PasswordReset : APP_PAGES[pathname] ?? SIGNED_OUT_PAGES[pathname])?.preload()]);
};
