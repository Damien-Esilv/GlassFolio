import { useState, useCallback } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { loadTexts } from '../i18n';
import { trackPublicEvent } from '../services/consentService';
import { getAppTarget, getAppUrl, buildAppDestinationUrl } from '../config/deployment';
import { orReload } from '../services/storage/chunkReload';
import { getSyncedPublicLanguage, getSyncedPublicTheme } from '../services/storage/publicPreferencesSync';
import { DEMO_ACCOUNT_EMAIL, DEMO_ACCOUNT_PASSWORD } from '../services/security/demoAccount';

export interface UseDemoAccessResult {
  launchDemo: (targetPath?: string) => Promise<void>;
  isLaunchingDemo: boolean;
  demoError: string;
}

/**
 * Shared 1-Click Demo Access Hook (TGLA-057 / TGLA-058).
 *
 * Handles both:
 *  1. Cross-subdomain redirection (from apex showcase to app subdomain with ?demo=1&theme=...&lang=...)
 *  2. Same-origin navigation in unified mode (preserving browser history so 'Back' returns to /welcome)
 */
export function useDemoAccess(): UseDemoAccessResult {
  const { t } = useTranslation();
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [isLaunchingDemo, setIsLaunchingDemo] = useState(false);
  const [demoError, setDemoError] = useState('');

  const launchDemo = useCallback(
    async (targetPath = '/'): Promise<void> => {
      setDemoError('');
      setIsLaunchingDemo(true);
      try {
        const appTarget = getAppTarget();
        const appUrl = getAppUrl();
        const theme = getSyncedPublicTheme();
        const lang = getSyncedPublicLanguage();

        // 1. Cross-subdomain redirection (production apex -> app subdomain)
        if (appTarget === 'showcase' || appUrl) {
          const validPath = (targetPath === '/' || targetPath === '/login' || targetPath === '/signup')
            ? targetPath
            : '/';
          const destination = buildAppDestinationUrl(validPath, {
            demo: true,
            theme,
            lang,
          });
          trackPublicEvent('demo_launch_clicked', { target: destination });
          if (typeof window !== 'undefined') {
            window.location.assign(destination);
          }
          return;
        }

        // 2. Same-origin unified mode (local dev & test)
        trackPublicEvent('demo_launch_clicked', { target: targetPath });
        await login(DEMO_ACCOUNT_EMAIL, DEMO_ACCOUNT_PASSWORD);

        // From /welcome or showcase: push onto history so browser Back returns to /welcome
        const isFromWelcome = location.pathname === '/welcome' || location.pathname === '/';
        navigate(targetPath, { replace: !isFromWelcome });
        // Stays "launching" on success: the navigation may commit after this render, and the login
        // page signs out a demo session it sees while no demo is launching (it did so right here).
      } catch (err: unknown) {
        // The public site never signs in by itself: it starts without the wording of these errors
        const wording = await Promise.all([import('../services/security/authErrorMapper').then(orReload), loadTexts(['auth', 'security'])]).catch(() => null);
        setDemoError(wording ? wording[0].mapAuthErrorMessage(err, t, 'auth:login.failedToLogin') : t('common:errors.failedToLogin'));
        setIsLaunchingDemo(false);
      }
    },
    [login, navigate, location.pathname, t]
  );

  return {
    launchDemo,
    isLaunchingDemo,
    demoError,
  };
}
