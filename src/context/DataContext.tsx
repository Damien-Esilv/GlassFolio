import React, { createContext, useContext, useState, useCallback, useEffect, useMemo, useRef } from 'react';
import type { Transaction, Position, FinancialGoal, Achievement, AssetGroup, GamificationQuest, User, XpEvent } from '../types';
import { AlertsContext, useAlertCenter } from './AlertsContext';
import { useAuth } from './AuthContext';
import { transactionService } from '../services/transactionService';
import { portfolioService } from '../services/portfolioService';
import { goalService } from '../services/goalService';
import { achievementService } from '../services/achievementService';
import { currencyService } from '../services/currencyService';
import { gamificationService } from '../services/gamificationService';
import { getLastPriceFetchTime, clearPriceCache, expirePriceCache } from '../services/priceService';
import { releaseAnnouncementService } from '../services/releaseAnnouncementService';
import { db } from '../services/db';
import CelebrationModal, { CelebrationData } from '../components/CelebrationModal';
import { isDemoAccount } from '../services/security/demoAccount';
import { keepUnchanged } from '../utils/keepUnchanged';
import i18n from '../i18n';

/** What is read from the vault for the pages */
interface UserData {
  transactions: readonly Transaction[];
  positions: Position[];
  goals: FinancialGoal[];
  achievements: Achievement[];
  assetGroups: AssetGroup[];
  quests: GamificationQuest[];
  /** Dated gains of XP (what was earned this week, in the Stats tab) */
  xpEvents: XpEvent[];
  pinnedBadges: string[];
  /** Changes with everything the user owns, loans and budgets included: a page that asks a service for figures asks again then */
  revision: number;
}

interface DataActions {
  /** Force-clears the price cache and triggers a fresh fetch on next data load. */
  forceRefreshPrices: () => Promise<void>;
  saveGoal: (goal: FinancialGoal | Omit<FinancialGoal, 'id'>) => Promise<void>;
  deleteGoal: (id: string) => Promise<void>;
  toggleGoalPin: (id: string) => Promise<void>;
  addAssetGroup: (group: AssetGroup) => Promise<void>;
  updateAssetGroup: (id: string, updates: Partial<AssetGroup>) => Promise<void>;
  togglePinBadge: (badgeId: string) => Promise<void>;
  claimQuest: (questId: string) => Promise<void>;
  refreshData: () => Promise<void>;
  /** The dashboard is opened: the monthly quest counts it, and data that is not recent is read again, with new prices. */
  visitDashboard: () => Promise<void>;
  /** Wipes all account financial & gamification data back to zero while keeping the user account active. */
  resetAccountDataToZero: () => Promise<void>;
}

interface DataContextType extends UserData, DataActions {
  /** Nothing was read yet for this account: the lists are empty for that reason only */
  isLoading: boolean;
  /** ISO timestamp of the last successful Yahoo Finance price fetch. Null if never fetched or offline. */
  lastPriceRefresh: string | null;
}

const NO_DATA: UserData = { transactions: [], positions: [], goals: [], achievements: [], assetGroups: [], quests: [], xpEvents: [], pinnedBadges: [], revision: 0 };
const MAX_PINNED_BADGES = 3;
const RECENT_MS = 60_000;

interface Loaded {
  /** The account that the data belongs to: another one never sees it */
  owner: string | null;
  data: UserData;
  /** What one unit of each currency held is worth. The pages convert the positions with these rates: when they move, the list is a new one for them. */
  rates: Record<string, number>;
}
const NOTHING_LOADED: Loaded = { owner: null, data: NO_DATA, rates: {} };

const ratesOf = (positions: readonly Position[], currency: string): Record<string, number> =>
  Object.fromEntries(positions.map(({ currency: held = 'EUR' }) => [held, currencyService.convertAmount(1, held, currency)]));

/** What was just read, where all that says the same as what is shown stays the same object. */
const keepShown = (shown: UserData, read: UserData, sameRates: boolean): UserData => {
  const next: UserData = {
    // Long, and already the same object until the journal changes
    transactions: read.transactions,
    positions: sameRates ? keepUnchanged(shown.positions, read.positions) : read.positions,
    goals: keepUnchanged(shown.goals, read.goals),
    achievements: keepUnchanged(shown.achievements, read.achievements),
    assetGroups: keepUnchanged(shown.assetGroups, read.assetGroups),
    quests: keepUnchanged(shown.quests, read.quests),
    xpEvents: keepUnchanged(shown.xpEvents, read.xpEvents),
    pinnedBadges: keepUnchanged(shown.pinnedBadges, read.pinnedBadges),
    revision: read.revision,
  };
  return (Object.keys(next) as (keyof UserData)[]).every(part => next[part] === shown[part]) ? shown : next;
};

const DataContext = createContext<DataContextType>({} as DataContextType);

export const useData = (): DataContextType => useContext(DataContext);

/** The data of the signed-in user. A page that shows it is drawn again when it changes, and only then (TGLA-448). */
export const DataProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, updateProfile } = useAuth();
  const userId = user?.id ?? null;
  const currency = user?.preferences?.currency;
  // Read when they are needed: a new copy of the profile must not run the whole load again
  const userRef = useRef(user);
  userRef.current = user;
  const updateProfileRef = useRef(updateProfile);
  updateProfileRef.current = updateProfile;

  const { shown: alerts, readAlerts, checkAlerts, forgetAlerts } = useAlertCenter(userRef);
  const [loaded, setLoaded] = useState<Loaded>(NOTHING_LOADED);
  const data = loaded.owner === userId ? loaded.data : NO_DATA;
  const isLoading = loaded.owner !== userId;
  // A page opened before the first load asks the services at once: it asks again only if something was stored since
  const revision = isLoading ? db.getRevision() : data.revision;
  const [lastPriceRefresh, setLastPriceRefresh] = useState<string | null>(() => getLastPriceFetchTime());
  const [celebration, setCelebration] = useState<CelebrationData | null>(null);
  /** Counts the loads of the data, and says which one is on the screen: an older one never replaces it */
  const loads = useRef(0);
  const shownLoad = useRef(0);
  const lastLoadAt = useRef(0);

  const change = useCallback((work: (shown: UserData) => Partial<UserData>): void => {
    setLoaded(shown => ({ ...shown, data: { ...shown.data, ...work(shown.data) } }));
  }, []);

  /** Adds experience points to the profile, each gain with its date (what was earned this week can be told), and says the level reached. */
  const gainXp = useCallback(async (owner: User, gains: readonly { amount: number; source: XpEvent['source']; refId: string }[]): Promise<{ level: number; isNew: boolean }> => {
    const xp = (owner.xp || 0) + gains.reduce((sum, { amount }) => sum + amount, 0);
    const level = gamificationService.calculateLevel(xp);
    updateProfileRef.current({ xp, level }).catch(err => console.error('Failed to save XP', err));
    for (const { amount, source, refId } of gains) await gamificationService.recordXp(amount, source, refId);
    const xpEvents = await gamificationService.getXpEvents();
    change(() => ({ xpEvents }));
    return { level, isNew: level > (owner.level || 1) };
  }, [change]);

  const refreshData = useCallback(async (): Promise<void> => {
    const currentUser = userRef.current;
    const load = ++loads.current;
    lastLoadAt.current = Date.now();
    if (!currentUser) {
      setLoaded(shown => (shown.owner === null ? shown : NOTHING_LOADED));
      forgetAlerts();
      return;
    }
    const isLast = (): boolean => load === loads.current;
    /** The account is still open: another one gets nothing that was read for it */
    const isOpen = (): boolean => userRef.current?.id === currentUser.id;

    try {
      // A new version since the last visit becomes a notification before the alerts are read (Epic E44)
      try {
        releaseAnnouncementService.checkForNewRelease(currentUser.preferences);
      } catch (releaseError) {
        console.warn('Release announcement check failed', releaseError);
      }
      readAlerts();
      // Goals and achievements read the stored positions on their own: they must be up to date first (TGLA-375)
      try {
        await portfolioService.refreshOutdatedPositions();
      } catch (positionsError) {
        console.warn('Positions refresh failed', positionsError);
      }
      if (!isOpen()) return;

      const [transactions, positions, goals, { achievements, xpGained, unlockedEvents }, assetGroups, quests, pinnedBadges, xpEvents] = await Promise.all([
        transactionService.getTransactions(),
        portfolioService.getPositions(),
        goalService.getGoals(currentUser.preferences?.currency || 'EUR'),
        achievementService.getAchievements(),
        goalService.getAssetGroups(),
        gamificationService.getQuests(),
        gamificationService.getPinnedBadges(),
        gamificationService.getXpEvents(),
      ]);

      if (!isOpen()) return;

      if (load > shownLoad.current) {
        shownLoad.current = load;
        const read: UserData = { transactions, positions, goals, achievements, assetGroups, quests, xpEvents, pinnedBadges, revision: db.getRevision() };
        const readRates = ratesOf(positions, currentUser.preferences?.currency || 'EUR');
        setLoaded(shown => {
          const former = shown.owner === currentUser.id ? shown : NOTHING_LOADED;
          const rates = keepUnchanged(former.rates, readRates);
          const kept = keepShown(former.data, read, rates === former.rates);
          return former.owner && kept === former.data ? shown : { owner: currentUser.id, data: kept, rates };
        });
        setLastPriceRefresh(getLastPriceFetchTime());
        checkAlerts({ positions, goals, quests, preferences: currentUser.preferences, stillWanted: isLast });
      }

      // The badges just earned count once, whichever load noticed them
      if (unlockedEvents.length > 0 && userRef.current) {
        const { level, isNew } = await gainXp(userRef.current, unlockedEvents.map(({ xpReward, achievementId }) => ({ amount: xpReward, source: 'achievement', refId: achievementId })));
        const [first] = unlockedEvents;
        // Nothing is celebrated in the demo, which starts with its badges
        if (!isDemoAccount(currentUser)) {
          setCelebration(isNew
            ? { type: 'level_up', title: i18n.t('gamification:celebration.levelUp'), level, xpGained }
            : { type: 'achievement', title: first.title, level: first.level, xpGained: first.xpReward, iconType: first.iconType, color: first.color });
        }
      }
    } catch (err) {
      console.error("Failed to fetch data", err);
      if (isLast()) setLoaded(shown => (shown.owner === currentUser.id ? shown : { ...NOTHING_LOADED, owner: currentUser.id, data: { ...NO_DATA, revision: db.getRevision() } }));
    }
  }, [readAlerts, checkAlerts, forgetAlerts, gainXp]);

  // First load, and a new one for another account or another currency, which the goals are converted to
  useEffect(() => {
    void refreshData();
  }, [userId, currency, refreshData]);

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

  const actions = useMemo<DataActions>(() => ({
    refreshData,
    visitDashboard: async () => {
      const counts = await gamificationService.recordDashboardVisit().catch(() => false);
      if (counts || Date.now() - lastLoadAt.current > RECENT_MS) await refreshData();
    },
    forceRefreshPrices: async () => {
      // Every market price is asked again, the fallbacks stay
      expirePriceCache();
      await refreshData();
    },
    saveGoal: async goal => {
      await goalService.saveGoal(goal);
      await refreshData();
    },
    deleteGoal: async id => {
      await goalService.deleteGoal(id);
      change(({ goals }) => ({ goals: goals.filter(goal => goal.id !== id) }));
    },
    toggleGoalPin: async id => {
      await goalService.toggleGoalPin(id);
      change(({ goals }) => ({ goals: goals.map(goal => (goal.id === id ? { ...goal, isPinned: !goal.isPinned } : goal)) }));
    },
    addAssetGroup: async group => {
      change(({ assetGroups }) => ({ assetGroups: [...assetGroups, group] }));
      await goalService.saveAssetGroup(group);
      await refreshData();
    },
    updateAssetGroup: async (id, updates) => {
      change(({ assetGroups }) => ({ assetGroups: assetGroups.map(group => (group.id === id ? { ...group, ...updates } : group)) }));
      await goalService.updateAssetGroup(id, updates);
      await refreshData();
    },
    togglePinBadge: async badgeId => {
      const pinned = await gamificationService.getPinnedBadges();
      const pinnedBadges = pinned.includes(badgeId) ? pinned.filter(id => id !== badgeId) : [...pinned, badgeId].slice(-MAX_PINNED_BADGES);
      change(() => ({ pinnedBadges }));
      await gamificationService.setPinnedBadges(pinnedBadges);
    },
    claimQuest: async questId => {
      const { success, xpReward } = await gamificationService.claimQuestReward(questId);
      const currentUser = userRef.current;
      if (!success || xpReward <= 0 || !currentUser) return;
      const { level, isNew } = await gainXp(currentUser, [{ amount: xpReward, source: 'quest', refId: questId }]);
      setCelebration(isNew
        ? { type: 'level_up', title: i18n.t('gamification:celebration.levelUp'), level, xpGained: xpReward }
        : { type: 'rank', title: i18n.t('gamification:celebration.xpGained', { xp: xpReward }), subtitle: i18n.t('gamification:celebration.questDone'), xpGained: xpReward });
      change(({ quests }) => ({ quests: quests.map(quest => (quest.id === questId ? { ...quest, completed: true, claimed: true } : quest)) }));
    },
    resetAccountDataToZero: async () => {
      clearPriceCache();
      db.resetAccountDataToZero();
      if (userRef.current) await updateProfileRef.current({ xp: 0, level: 1 });
      await refreshData();
    },
  }), [refreshData, change, gainXp]);

  const value = useMemo<DataContextType>(() => ({ ...data, ...actions, revision, isLoading, lastPriceRefresh }), [data, actions, revision, isLoading, lastPriceRefresh]);
  const closeCelebration = useCallback(() => setCelebration(null), []);

  return (
    <DataContext.Provider value={value}>
      <AlertsContext.Provider value={alerts}>
        {children}
        <CelebrationModal isOpen={celebration !== null} onClose={closeCelebration} data={celebration} />
      </AlertsContext.Provider>
    </DataContext.Provider>
  );
};
