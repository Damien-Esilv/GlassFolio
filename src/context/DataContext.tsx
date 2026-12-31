import React, { createContext, useContext, useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { Transaction, Position, Alert, AlertRule, AlertRuleMetric, FinancialGoal, Achievement, AssetGroup, GamificationQuest, XpEvent } from '../types';
import { useAuth } from './AuthContext';
import { transactionService } from '../services/transactionService';
import { portfolioService } from '../services/portfolioService';
import { alertService, type EvaluateAlertsParams } from '../services/alertService';
import { goalService } from '../services/goalService';
import { achievementService } from '../services/achievementService';
import { gamificationService } from '../services/gamificationService';
import { getLastPriceFetchTime, clearPriceCache, expirePriceCache } from '../services/priceService';
import { currencyService } from '../services/currencyService';
import { releaseAnnouncementService } from '../services/releaseAnnouncementService';
import { whenScreenIsDrawn } from '../services/pagePreloading';
import { db } from '../services/db';
import CelebrationModal, { CelebrationData } from '../components/CelebrationModal';
import { isDemoAccount } from '../services/security/demoAccount';
import { ALERTS_CHANGED_EVENT, type AlertsChangedDetail } from '../services/security/securityAlerts';
import { alertTextGroups } from '../utils/alertText';
import i18n, { loadTexts } from '../i18n';

interface DataContextType {
  transactions: Transaction[];
  positions: Position[];
  alerts: Alert[];
  /** The stored alerts are still being read: an empty list says nothing yet */
  isLoadingAlerts: boolean;
  unreadAlertsCount: number;
  alertRules: AlertRule[];
  activeToasts: Alert[];
  goals: FinancialGoal[];
  achievements: Achievement[];
  assetGroups: AssetGroup[];
  quests: GamificationQuest[];
  /** Dated gains of XP (what was earned this week, in the Stats tab) */
  xpEvents: XpEvent[];
  pinnedBadges: string[];
  isLoading: boolean;
  error: string | null;
  /** ISO timestamp of the last successful Yahoo Finance price fetch. Null if never fetched or offline. */
  lastPriceRefresh: string | null;
  /** Force-clears the price cache and triggers a fresh fetch on next data load. */
  forceRefreshPrices: () => Promise<void>;
  saveGoal: (goal: FinancialGoal | Omit<FinancialGoal, 'id'>) => Promise<void>;
  deleteGoal: (id: string) => Promise<void>;
  toggleGoalPin: (id: string) => Promise<void>;
  addAssetGroup: (group: AssetGroup) => Promise<void>;
  updateAssetGroup: (id: string, updates: Partial<AssetGroup>) => Promise<void>;
  deleteAssetGroup: (id: string) => Promise<void>;
  togglePinBadge: (badgeId: string) => Promise<void>;
  claimQuest: (questId: string) => Promise<void>;
  markAlertAsRead: (alertId: string) => Promise<void>;
  markAllAlertsAsRead: () => Promise<void>;
  deleteAlert: (alertId: string) => Promise<void>;
  clearReadAlerts: () => Promise<void>;
  saveAlertRule: (rule: Partial<AlertRule> & { name: string; metric: AlertRuleMetric; threshold: number }) => Promise<void>;
  toggleAlertRule: (id: string) => Promise<void>;
  deleteAlertRule: (id: string) => Promise<void>;
  dismissToast: (id: string) => void;
  activeCelebration: CelebrationData | null;
  dismissCelebration: () => void;
  triggerCelebration: (data: CelebrationData) => void;
  refreshData: () => Promise<void>;
  /** Wipes all account financial & gamification data back to zero while keeping the user account active. */
  resetAccountDataToZero: () => Promise<void>;
}

const NO_ALERTS: Alert[] = [];

const DataContext = createContext<DataContextType>({} as DataContextType);

export const useData = () => useContext(DataContext);

export const DataProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, updateProfile } = useAuth();

  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [positions, setPositions] = useState<Position[]>([]);
  /** null until they are read */
  const [readAlerts, setAlerts] = useState<Alert[] | null>(null);
  const alerts = readAlerts ?? NO_ALERTS;
  const [alertRules, setAlertRules] = useState<AlertRule[]>([]);
  const [activeToasts, setActiveToasts] = useState<Alert[]>([]);
  const [goals, setGoals] = useState<FinancialGoal[]>([]);
  const [achievements, setAchievements] = useState<Achievement[]>([]);
  const [assetGroups, setAssetGroups] = useState<AssetGroup[]>([]);
  const [quests, setQuests] = useState<GamificationQuest[]>([]);
  const [xpEvents, setXpEvents] = useState<XpEvent[]>([]);
  const [pinnedBadges, setPinnedBadges] = useState<string[]>(['ac4', 'ac3', 'ac1']);
  const [activeCelebration, setActiveCelebration] = useState<CelebrationData | null>(null);
  const [lastPriceRefresh, setLastPriceRefresh] = useState<string | null>(() => getLastPriceFetchTime());

  const unreadAlertsCount = useMemo(() => alerts.filter(a => !a.read).length, [alerts]);

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<null | string>(null);

  const dismissCelebration = useCallback(() => {
    setActiveCelebration(null);
  }, []);

  const triggerCelebration = useCallback((data: CelebrationData) => {
    setActiveCelebration(data);
  }, []);

  const userRef = useRef(user);
  userRef.current = user;
  // Read through a ref: a new updateProfile identity must not re-run the whole data load.
  const updateProfileRef = useRef(updateProfile);
  updateProfileRef.current = updateProfile;

  /** Counts the lists of alerts read: the words of an older one can arrive after a newer one */
  const alertsRead = useRef(0);
  /** Counts the loads of the data: the alerts of an older one are given up */
  const loads = useRef(0);

  /** Shows a list of alerts, and a toast for the new ones, once their words are there. */
  const showAlerts = useCallback(async (read: Promise<Alert[]>, created: readonly Alert[] = []): Promise<void> => {
    const owner = userRef.current?.id;
    const list = await read;
    const order = ++alertsRead.current;
    // Offline, an alert says what is stored in it
    await loadTexts(alertTextGroups(list)).catch(() => undefined);
    if (userRef.current?.id !== owner) return;
    if (order === alertsRead.current) setAlerts(list);
    const prefs = userRef.current?.preferences;
    if (created.length > 0 && prefs?.notifications !== false && prefs?.notificationPreferences?.inAppToasts !== false) {
      setActiveToasts(prev => [...created, ...prev.filter(toast => !created.some(({ id }) => id === toast.id))].slice(0, 3));
    }
  }, []);

  /** Works out the alerts (Multi-Domain Engine), on values in the base currency. */
  const checkAlerts = useCallback(async (data: Pick<EvaluateAlertsParams, 'positions' | 'goals' | 'quests' | 'preferences' | 'stillWanted'>): Promise<void> => {
    const baseCurr = data.preferences?.currency || 'EUR';
    const rates = await currencyService.getExchangeRates([...new Set(data.positions.map(p => p.currency || 'EUR'))], baseCurr);
    const positions = data.positions.map(p => ({
      ...p,
      marketValue: currencyService.convertAmount(p.marketValue || 0, p.currency || 'EUR', baseCurr, rates),
    }));
    const result = await alertService.evaluateSmartAlerts({
      ...data,
      positions,
      totalPortfolioValue: positions.reduce((sum, p) => sum + p.marketValue, 0),
    });
    if (result) await showAlerts(Promise.resolve(result.allAlerts), result.newAlerts);
  }, [showAlerts]);

  const refreshData = useCallback(async () => {
    const currentUser = userRef.current;
    const load = ++loads.current;
    if (!currentUser) {
      setTransactions([]);
      setPositions([]);
      setAlerts(null);
      setAlertRules([]);
      setGoals([]);
      setAchievements([]);
      setAssetGroups([]);
      setQuests([]);
      setXpEvents([]);
      setPinnedBadges([]);
      setIsLoading(false);
      return;
    }

    try {
      setIsLoading(true);
      const baseCurr = currentUser?.preferences?.currency || 'EUR';
      // A new version since the last visit becomes a notification before the alerts are read (Epic E44)
      try {
        releaseAnnouncementService.checkForNewRelease(currentUser?.preferences);
      } catch (releaseError) {
        console.warn('Release announcement check failed', releaseError);
      }
      // The code and the words of the alerts leave the network to the page: they come once it is drawn
      whenScreenIsDrawn().then(() => showAlerts(alertService.getAlerts())).catch(alertsError => {
        console.warn('Alerts could not be read', alertsError);
        setAlerts(shown => shown ?? []);
      });
      // Goals and achievements read the stored positions on their own: they must be up to date first (TGLA-375)
      try {
        await portfolioService.refreshOutdatedPositions();
      } catch (positionsError) {
        console.warn('Positions refresh failed', positionsError);
      }
      const [txs, pos, rules, gls, achData, grps, activeQuests, pinned, events] = await Promise.all([
        transactionService.getTransactions(),
        portfolioService.getPositions(),
        alertService.getAlertRules(),
        goalService.getGoals(baseCurr),
        achievementService.getAchievements(),
        goalService.getAssetGroups(),
        gamificationService.getQuests(),
        gamificationService.getPinnedBadges(),
        gamificationService.getXpEvents()
      ]);

      setTransactions(txs);
      setPositions(pos);
      setAlertRules(rules);
      setGoals(gls);
      setAchievements(achData.achievements);
      setAssetGroups(grps);
      setQuests(activeQuests);
      setXpEvents(events);
      setPinnedBadges(pinned);

      setLastPriceRefresh(getLastPriceFetchTime());
      setIsLoading(false);

      whenScreenIsDrawn()
        .then(() => checkAlerts({ positions: pos, goals: gls, quests: activeQuests, preferences: currentUser.preferences, stillWanted: () => load === loads.current }))
        .catch(alertsError => console.warn('Alerts could not be worked out', alertsError));

      // Update XP if gained (Game Engine Logic)
      if (currentUser && achData.xpGained > 0) {
        const newXp = (currentUser.xp || 0) + achData.xpGained;
        const oldLevel = currentUser.level || 1;
        const newLevel = Math.floor(Math.sqrt(newXp / 100)) + 1;
        updateProfileRef.current({ xp: newXp, level: newLevel }).catch(err => console.error('Failed to save XP', err));

        // Date every gain, so the XP earned this week can be told
        for (const unlocked of achData.unlockedEvents ?? []) {
          await gamificationService.recordXp(unlocked.xpReward, 'achievement', unlocked.achievementId);
        }
        setXpEvents(await gamificationService.getXpEvents());

        const isDemo = isDemoAccount(currentUser);

        // Do not trigger celebration popup in demo mode upon login/data refresh
        if (!isDemo) {
          if (newLevel > oldLevel) {
            setActiveCelebration({
              type: 'level_up',
              title: i18n.t('gamification:celebration.levelUp'),
              level: newLevel,
              xpGained: achData.xpGained
            });
          } else if (achData.unlockedEvents && achData.unlockedEvents.length > 0) {
            const topEvent = achData.unlockedEvents[0];
            setActiveCelebration({
              type: 'achievement',
              title: topEvent.title,
              level: topEvent.level,
              xpGained: topEvent.xpReward,
              iconType: topEvent.iconType,
              color: topEvent.color
            });
          }
        }
      }

    } catch (err) {
      console.error("Failed to fetch data", err);
      setError(i18n.t('common:errors.failedToLoad'));
    } finally {
      setIsLoading(false);
    }
  }, [user?.id, showAlerts, checkAlerts]);

  /** Asks every market price again (the fallbacks stay) and reloads the data. */
  const forceRefreshPrices = useCallback(async () => {
    expirePriceCache();
    await refreshData();
  }, [refreshData]);

  // Initial fetch
  useEffect(() => {
    refreshData();
  }, [refreshData]);

  // Another tab of this browser saved data: reload it here, or this tab would show (and act on) a stale copy
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = db.subscribeExternalChanges(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { void refreshData(); }, 300);
    });
    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
    };
  }, [refreshData]);

  // A service of this tab created notifications (security events, E27): show them now, with a toast when allowed
  useEffect(() => {
    const onAlertsChanged = (event: Event) => {
      const created = (event as CustomEvent<AlertsChangedDetail>).detail?.created ?? [];
      showAlerts(alertService.getAlerts(), created).catch(() => undefined);
    };
    window.addEventListener(ALERTS_CHANGED_EVENT, onAlertsChanged);
    return () => window.removeEventListener(ALERTS_CHANGED_EVENT, onAlertsChanged);
  }, [showAlerts]);

  const saveGoal = useCallback(async (goal: FinancialGoal | Omit<FinancialGoal, 'id'>) => {
    await goalService.saveGoal(goal);
    await refreshData();
  }, [refreshData]);

  const deleteGoal = useCallback(async (id: string) => {
    await goalService.deleteGoal(id);
    setGoals(prev => prev.filter(g => g.id !== id));
  }, []);

  const toggleGoalPin = useCallback(async (id: string) => {
    await goalService.toggleGoalPin(id);
    setGoals(prev => prev.map(g => g.id === id ? { ...g, isPinned: !g.isPinned } : g));
  }, []);

  const addAssetGroup = useCallback(async (group: AssetGroup) => {
    setAssetGroups(prev => [...prev, group]);
    await goalService.saveAssetGroup(group);
    await refreshData();
  }, [refreshData]);

  const updateAssetGroup = useCallback(async (id: string, updates: Partial<AssetGroup>) => {
    setAssetGroups(prev => prev.map(g => g.id === id ? { ...g, ...updates } : g));
    await goalService.updateAssetGroup(id, updates);
    await refreshData();
  }, [refreshData]);

  const deleteAssetGroup = useCallback(async (id: string) => {
    setAssetGroups(prev => prev.filter(g => g.id !== id));
    await goalService.deleteAssetGroup(id);
    await refreshData();
  }, [refreshData]);

  const togglePinBadge = useCallback(async (badgeId: string) => {
    const isCurrentlyPinned = pinnedBadges.includes(badgeId);
    let updated: string[];
    if (isCurrentlyPinned) {
      updated = pinnedBadges.filter(id => id !== badgeId);
    } else {
      if (pinnedBadges.length >= 3) {
        updated = [pinnedBadges[1], pinnedBadges[2], badgeId];
      } else {
        updated = [...pinnedBadges, badgeId];
      }
    }
    setPinnedBadges(updated);
    await gamificationService.setPinnedBadges(updated);
  }, [pinnedBadges]);

  const claimQuest = useCallback(async (questId: string) => {
    const res = await gamificationService.claimQuestReward(questId);
    if (res.success && res.xpReward > 0 && user) {
      const newXp = (user.xp || 0) + res.xpReward;
      const oldLevel = user.level || 1;
      const newLevel = Math.floor(Math.sqrt(newXp / 100)) + 1;
      updateProfile({ xp: newXp, level: newLevel });
      await gamificationService.recordXp(res.xpReward, 'quest', questId);
      setXpEvents(await gamificationService.getXpEvents());
      if (newLevel > oldLevel) {
        setActiveCelebration({
          type: 'level_up',
          title: i18n.t('gamification:celebration.levelUp'),
          level: newLevel,
          xpGained: res.xpReward
        });
      } else {
        setActiveCelebration({
          type: 'rank',
          title: i18n.t('gamification:celebration.xpGained', { xp: res.xpReward }),
          subtitle: i18n.t('gamification:celebration.questDone'),
          xpGained: res.xpReward
        });
      }
      setQuests(prev => prev.map(q => q.id === questId ? { ...q, completed: true, claimed: true } : q));
    }
  }, [user, updateProfile]);

  const markAlertAsRead = useCallback((alertId: string) => showAlerts(alertService.markAlertAsRead(alertId)), [showAlerts]);
  const markAllAlertsAsRead = useCallback(() => showAlerts(alertService.markAllAlertsAsRead()), [showAlerts]);
  const deleteAlert = useCallback((alertId: string) => showAlerts(alertService.deleteAlert(alertId)), [showAlerts]);
  const clearReadAlerts = useCallback(() => showAlerts(alertService.clearReadAlerts()), [showAlerts]);

  const saveAlertRule = useCallback(async (rule: Partial<AlertRule> & { name: string; metric: AlertRuleMetric; threshold: number }) => {
    await alertService.saveAlertRule(rule);
    const updatedRules = await alertService.getAlertRules();
    setAlertRules(updatedRules);
  }, []);

  const toggleAlertRule = useCallback(async (id: string) => {
    const updatedRules = await alertService.toggleAlertRule(id);
    setAlertRules(updatedRules);
  }, []);

  const deleteAlertRule = useCallback(async (id: string) => {
    const updatedRules = await alertService.deleteAlertRule(id);
    setAlertRules(updatedRules);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setActiveToasts(prev => prev.filter(t => t.id !== id));
  }, []);

  const resetAccountDataToZero = useCallback(async () => {
    clearPriceCache();
    db.resetAccountDataToZero();
    if (user) {
      await updateProfile({ xp: 0, level: 1 });
    }
    await refreshData();
  }, [user, updateProfile, refreshData]);

  return (
    <DataContext.Provider value={{
      transactions,
      positions,
      alerts,
      isLoadingAlerts: readAlerts === null,
      unreadAlertsCount,
      alertRules,
      activeToasts,
      goals,
      achievements,
      assetGroups,
      quests,
      xpEvents,
      pinnedBadges,
      isLoading,
      error,
      lastPriceRefresh,
      forceRefreshPrices,
      saveGoal,
      deleteGoal,
      toggleGoalPin,
      addAssetGroup,
      updateAssetGroup,
      deleteAssetGroup,
      togglePinBadge,
      claimQuest,
      markAlertAsRead,
      markAllAlertsAsRead,
      deleteAlert,
      clearReadAlerts,
      saveAlertRule,
      toggleAlertRule,
      deleteAlertRule,
      dismissToast,
      activeCelebration,
      dismissCelebration,
      triggerCelebration,
      refreshData,
      resetAccountDataToZero
    }}>
      {children}
      <CelebrationModal 
        isOpen={!!activeCelebration} 
        onClose={dismissCelebration} 
        data={activeCelebration} 
      />
    </DataContext.Provider>
  );
};