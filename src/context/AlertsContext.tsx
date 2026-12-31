/**
 * The notifications, apart from the data (TGLA-448): when one arrives or is read, the bell, the toasts and the lists of
 * alerts are drawn again, not the pages that show figures.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { Alert, AlertRule, AlertRuleMetric, User } from '../types';
import { loadTexts } from '../i18n';
import { alertService, type EvaluateAlertsParams } from '../services/alertService';
import { currencyService } from '../services/currencyService';
import { whenPageHasArrived, whenScreenIsDrawn } from '../services/pagePreloading';
import { ALERTS_CHANGED_EVENT, type AlertsChangedDetail } from '../services/security/securityAlerts';
import { alertTextGroups } from '../utils/alertText';
import { keepUnchanged } from '../utils/keepUnchanged';

export interface AlertsContextType {
  alerts: Alert[];
  /** The stored alerts are still being read: an empty list says nothing yet */
  isLoadingAlerts: boolean;
  unreadAlertsCount: number;
  alertRules: AlertRule[];
  activeToasts: Alert[];
  markAlertAsRead: (alertId: string) => Promise<void>;
  markAllAlertsAsRead: () => Promise<void>;
  deleteAlert: (alertId: string) => Promise<void>;
  clearReadAlerts: () => Promise<void>;
  saveAlertRule: (rule: Partial<AlertRule> & { name: string; metric: AlertRuleMetric; threshold: number }) => Promise<void>;
  toggleAlertRule: (id: string) => Promise<void>;
  deleteAlertRule: (id: string) => Promise<void>;
  dismissToast: (id: string) => void;
}

export const AlertsContext = createContext<AlertsContextType>({} as AlertsContextType);

export const useAlerts = (): AlertsContextType => useContext(AlertsContext);

const NO_ALERTS: Alert[] = [];
const NO_RULES: AlertRule[] = [];
const MAX_TOASTS = 3;

interface AlertCenter {
  /** For the pages, through `AlertsContext` */
  shown: AlertsContextType;
  /** Reads the stored alerts and their rules again */
  readAlerts: () => void;
  /** Works out the alerts on new data */
  checkAlerts: (data: Pick<EvaluateAlertsParams, 'positions' | 'goals' | 'quests' | 'preferences' | 'stillWanted'>) => void;
  /** Nobody is signed in any more */
  forgetAlerts: () => void;
}

/**
 * The notifications of the signed-in user, held by the provider of the data: it says when to read them. They leave the
 * network to the page: the stored ones, and their words, come right after it; new ones are worked out once all is drawn.
 */
export function useAlertCenter(userRef: RefObject<User | null>): AlertCenter {
  /** null until they are read */
  const [readList, setAlerts] = useState<Alert[] | null>(null);
  const [alertRules, setAlertRules] = useState(NO_RULES);
  const [activeToasts, setActiveToasts] = useState(NO_ALERTS);
  const alerts = readList ?? NO_ALERTS;
  /** Counts the lists of alerts read: the words of an older one can arrive after a newer one */
  const listsRead = useRef(0);

  /** Shows a list of alerts, and a toast for the new ones, once their words are there. */
  const showAlerts = useCallback(async (read: Promise<Alert[]>, created: readonly Alert[] = []): Promise<void> => {
    const owner = userRef.current?.id;
    const list = await read;
    const order = ++listsRead.current;
    // Offline, an alert says what is stored in it
    await loadTexts(alertTextGroups(list)).catch(() => undefined);
    if (userRef.current?.id !== owner) return;
    if (order === listsRead.current) setAlerts(shown => keepUnchanged(shown, list));
    const prefs = userRef.current?.preferences;
    if (created.length > 0 && prefs?.notifications !== false && prefs?.notificationPreferences?.inAppToasts !== false) {
      setActiveToasts(shown => [...created, ...shown.filter(toast => !created.some(({ id }) => id === toast.id))].slice(0, MAX_TOASTS));
    }
  }, [userRef]);

  const showRules = useCallback((rules: AlertRule[]): void => setAlertRules(shown => keepUnchanged(shown, rules)), []);

  const readAlerts = useCallback((): void => {
    alertService.getAlertRules().then(showRules).catch(rulesError => console.warn('Alert rules could not be read', rulesError));
    whenPageHasArrived().then(() => showAlerts(alertService.getAlerts())).catch(alertsError => {
      console.warn('Alerts could not be read', alertsError);
      setAlerts(shown => shown ?? []);
    });
  }, [showAlerts, showRules]);

  const checkAlerts = useCallback<AlertCenter['checkAlerts']>(data => {
    const check = async (): Promise<void> => {
      await whenScreenIsDrawn();
      // The thresholds are in the currency of the user
      const currency = data.preferences?.currency || 'EUR';
      const rates = await currencyService.getExchangeRates([...new Set(data.positions.map(p => p.currency || 'EUR'))], currency);
      const positions = data.positions.map(p => ({ ...p, marketValue: currencyService.convertAmount(p.marketValue || 0, p.currency || 'EUR', currency, rates) }));
      const totalPortfolioValue = positions.reduce((sum, p) => sum + p.marketValue, 0);
      const result = await alertService.evaluateSmartAlerts({ ...data, positions, totalPortfolioValue });
      if (result) await showAlerts(Promise.resolve(result.allAlerts), result.newAlerts);
    };
    check().catch(alertsError => console.warn('Alerts could not be worked out', alertsError));
  }, [showAlerts]);

  const forgetAlerts = useCallback((): void => {
    setAlerts(null);
    setAlertRules(NO_RULES);
    setActiveToasts(NO_ALERTS);
  }, []);

  // A service of this tab created notifications (security events, E27): show them now, with a toast when allowed
  useEffect(() => {
    const onAlertsChanged = (event: Event): void => {
      const created = (event as CustomEvent<AlertsChangedDetail>).detail?.created ?? [];
      showAlerts(alertService.getAlerts(), created).catch(() => undefined);
    };
    window.addEventListener(ALERTS_CHANGED_EVENT, onAlertsChanged);
    return () => window.removeEventListener(ALERTS_CHANGED_EVENT, onAlertsChanged);
  }, [showAlerts]);

  const actions = useMemo(() => ({
    markAlertAsRead: (alertId: string) => showAlerts(alertService.markAlertAsRead(alertId)),
    markAllAlertsAsRead: () => showAlerts(alertService.markAllAlertsAsRead()),
    deleteAlert: (alertId: string) => showAlerts(alertService.deleteAlert(alertId)),
    clearReadAlerts: () => showAlerts(alertService.clearReadAlerts()),
    saveAlertRule: async (rule: Parameters<AlertsContextType['saveAlertRule']>[0]) => {
      await alertService.saveAlertRule(rule);
      showRules(await alertService.getAlertRules());
    },
    toggleAlertRule: async (id: string) => showRules(await alertService.toggleAlertRule(id)),
    deleteAlertRule: async (id: string) => showRules(await alertService.deleteAlertRule(id)),
    dismissToast: (id: string) => setActiveToasts(shown => shown.filter(toast => toast.id !== id)),
  }), [showAlerts, showRules]);

  const shown = useMemo<AlertsContextType>(() => ({
    alerts,
    isLoadingAlerts: readList === null,
    unreadAlertsCount: alerts.filter(alert => !alert.read).length,
    alertRules,
    activeToasts,
    ...actions,
  }), [alerts, readList, alertRules, activeToasts, actions]);

  return { shown, readAlerts, checkAlerts, forgetAlerts };
}
