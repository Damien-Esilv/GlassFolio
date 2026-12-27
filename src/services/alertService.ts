import { Alert, AlertRule, AlertRuleMetric, NotificationCategory, UserPreferences, Position, FinancialGoal, GamificationQuest } from '../types/domain';
import { db, delay } from './db';
import { cashflowAlertCandidates } from './cashflow/cashflowAlerts';
import { upcomingFilingDeadline } from './tax/filingDeadline';
import { taxReminderAlerts } from './tax/reminders/reminderService';
import { revaluationAlertCandidates } from './portfolio/revaluationReminders';
import { liabilityAlertCandidates } from './liabilities/liabilityAlerts';
import { rentAlertCandidates } from './portfolio/rentAlerts';

/** Days before the deadline of a tax return when it is first mentioned, then repeated as a warning */
const FILING_REMINDER_DAYS = 30;
const FILING_LAST_DAYS = 7;

function generateId(prefix: string = 'alrt'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  const bytes = new Uint8Array(8);
  globalThis.crypto?.getRandomValues?.(bytes);
  return `${prefix}-${Date.now().toString(36)}-${Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')}`;
}

const dedupKeysOf = (alerts: readonly Alert[]): Set<string> => new Set(alerts.flatMap(({ dedupKey }) => (dedupKey ? [dedupKey] : [])));

/** Dismissed alerts with a dedupKey stay as hidden tombstones, so the engine never re-creates them. */
const MAX_TOMBSTONES = 500;

const visibleAlerts = (alerts: Alert[]): Alert[] => alerts.filter((a) => !a.archived);

/** Hides `alerts` matching `shouldDismiss`: kept as a tombstone when the engine could re-create them. */
function dismissAlerts(alerts: Alert[], shouldDismiss: (a: Alert) => boolean): Alert[] {
  const kept = alerts.flatMap((a) => {
    if (!shouldDismiss(a)) return [a];
    return a.dedupKey ? [{ ...a, read: true, archived: true }] : [];
  });
  const tombstones = kept.filter((a) => a.archived);
  if (tombstones.length <= MAX_TOMBSTONES) return kept;
  const oldest = new Set(
    [...tombstones].sort((a, b) => a.date.localeCompare(b.date)).slice(0, tombstones.length - MAX_TOMBSTONES).map((a) => a.id)
  );
  return kept.filter((a) => !oldest.has(a.id));
}

export interface EvaluateAlertsParams {
  positions: Position[];
  totalPortfolioValue: number;
  preferences?: UserPreferences;
  goals?: FinancialGoal[];
  quests?: GamificationQuest[];
}

export const alertService = {
  /**
   * Retrieves all alerts with simulated latency.
   */
  getAlerts: async (): Promise<Alert[]> => {
    await delay(100);
    return visibleAlerts(db.getAlerts());
  },

  /**
   * Persists alerts array.
   */
  saveAlerts: async (alerts: Alert[]): Promise<void> => {
    await delay(100);
    db.saveAlerts(alerts);
  },

  /**
   * Marks a single alert as read.
   */
  markAlertAsRead: async (alertId: string): Promise<Alert[]> => {
    await delay(80);
    const alerts = db.getAlerts();
    const updated = alerts.map((a) => (a.id === alertId ? { ...a, read: true } : a));
    db.saveAlerts(updated);
    return visibleAlerts(updated);
  },

  /**
   * Marks all alerts as read.
   */
  markAllAlertsAsRead: async (): Promise<Alert[]> => {
    await delay(80);
    const alerts = db.getAlerts();
    const updated = alerts.map((a) => ({ ...a, read: true }));
    db.saveAlerts(updated);
    return visibleAlerts(updated);
  },

  /**
   * Deletes an alert by ID.
   */
  deleteAlert: async (alertId: string): Promise<Alert[]> => {
    await delay(80);
    const updated = dismissAlerts(db.getAlerts(), (a) => a.id === alertId);
    db.saveAlerts(updated);
    return visibleAlerts(updated);
  },

  /**
   * Clears all read alerts.
   */
  clearReadAlerts: async (): Promise<Alert[]> => {
    await delay(80);
    const updated = dismissAlerts(db.getAlerts(), (a) => Boolean(a.read) && !a.archived);
    db.saveAlerts(updated);
    return visibleAlerts(updated);
  },

  /**
   * Retrieves all custom alert rules.
   */
  getAlertRules: async (): Promise<AlertRule[]> => {
    await delay(100);
    return db.getAlertRules();
  },

  /**
   * Saves or creates a custom alert rule.
   */
  saveAlertRule: async (
    rule: Partial<AlertRule> & { name: string; metric: AlertRuleMetric; threshold: number }
  ): Promise<AlertRule> => {
    await delay(120);
    const rules = db.getAlertRules();
    const now = new Date().toISOString();

    if (rule.id) {
      const existingIdx = rules.findIndex((r) => r.id === rule.id);
      if (existingIdx !== -1) {
        const updatedRule: AlertRule = {
          ...rules[existingIdx],
          ...rule,
          id: rule.id,
        };
        rules[existingIdx] = updatedRule;
        db.saveAlertRules(rules);
        return updatedRule;
      }
    }

    const newRule: AlertRule = {
      id: rule.id || generateId('rule'),
      name: rule.name,
      metric: rule.metric,
      symbol: rule.symbol ? rule.symbol.toUpperCase().trim() : undefined,
      threshold: rule.threshold,
      enabled: rule.enabled ?? true,
      createdAt: now,
      lastTriggeredAt: rule.lastTriggeredAt,
    };

    const nextRules = [newRule, ...rules];
    db.saveAlertRules(nextRules);
    return newRule;
  },

  /**
   * Toggles the enabled state of an alert rule.
   */
  toggleAlertRule: async (id: string): Promise<AlertRule[]> => {
    await delay(80);
    const rules = db.getAlertRules();
    const updated = rules.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r));
    db.saveAlertRules(updated);
    return updated;
  },

  /**
   * Deletes an alert rule by ID.
   */
  deleteAlertRule: async (id: string): Promise<AlertRule[]> => {
    await delay(80);
    const rules = db.getAlertRules();
    const updated = rules.filter((r) => r.id !== id);
    db.saveAlertRules(updated);
    return updated;
  },

  /**
   * Evaluates smart rules & custom user rules across portfolio, tax, goals, and quests.
   * Performs idempotent deduplication via dedupKey.
   */
  evaluateSmartAlerts: async (
    params: EvaluateAlertsParams
  ): Promise<{ newAlerts: Alert[]; allAlerts: Alert[] }> => {
    const { positions, totalPortfolioValue, preferences, goals, quests } = params;

    // Respect master notification switch
    const notifPrefs = preferences?.notificationPreferences;
    const isMasterEnabled = preferences?.notifications ?? true;
    if (!isMasterEnabled || notifPrefs?.masterEnabled === false) {
      const current = db.getAlerts();
      return { newAlerts: [], allAlerts: visibleAlerts(current) };
    }

    const categoryFlags = {
      portfolio: notifPrefs?.categories?.portfolio ?? true,
      fiscal: notifPrefs?.categories?.fiscal ?? true,
      goals: notifPrefs?.categories?.goals ?? true,
      security: notifPrefs?.categories?.security ?? true,
      cashflow: notifPrefs?.categories?.cashflow ?? true,
    };

    const dormantCashThreshold = notifPrefs?.dormantCashThresholdPercent ?? 25;
    const baseCurrency = preferences?.currency || 'EUR';

    const generatedCandidates: Alert[] = [];
    const nowIso = new Date().toISOString();

    // 1. Portfolio Custom Rules Evaluation
    if (categoryFlags.portfolio) {
      const allRules = db.getAlertRules();
      const activeRules = allRules.filter((r) => r.enabled);
      const triggeredRuleIds = new Set<string>();

      let totalCashValue = 0;
      const positionsBySymbol = new Map<string, Position>();
      for (const p of positions) {
        if (p.type === 'Cash') {
          totalCashValue += p.marketValue || 0;
        }
        const upperSym = p.symbol.toUpperCase();
        if (!positionsBySymbol.has(upperSym)) {
          positionsBySymbol.set(upperSym, p);
        }
      }

      for (const rule of activeRules) {
        let isTriggered = false;
        let alertTitle = rule.name;
        let alertMessage = '';
        let messageKey = '';
        let messageParams: Record<string, string | number> = {};
        let targetUrl = '/positions';

        if (rule.metric === 'cash_ratio_above') {
          const ratio = totalPortfolioValue > 0 ? (totalCashValue / totalPortfolioValue) * 100 : 0;
          if (ratio >= rule.threshold) {
            isTriggered = true;
            alertTitle = rule.name;
            alertMessage = `Cash share (${ratio.toFixed(1)}%) is above your ${rule.threshold}% threshold.`;
            messageKey = 'notifications:engine.cashRatioAbove';
            messageParams = { ratio, threshold: rule.threshold };
            targetUrl = '/portfolio/summary';
          }
        } else if (rule.symbol) {
          const pos = positionsBySymbol.get(rule.symbol.toUpperCase());
          if (pos) {
            if (rule.metric === 'price_above' && pos.lastPrice >= rule.threshold) {
              isTriggered = true;
              alertMessage = `${pos.symbol} price (${pos.lastPrice.toFixed(2)}) reached your upper threshold of ${rule.threshold}.`;
              messageKey = 'notifications:engine.priceAbove';
            } else if (rule.metric === 'price_below' && pos.lastPrice <= rule.threshold) {
              isTriggered = true;
              alertMessage = `${pos.symbol} price (${pos.lastPrice.toFixed(2)}) fell below your lower threshold of ${rule.threshold}.`;
              messageKey = 'notifications:engine.priceBelow';
            } else if (rule.metric === 'pl_percent_above' && pos.unrealizedPLPercent >= rule.threshold) {
              isTriggered = true;
              alertMessage = `${pos.symbol} unrealised gain (+${pos.unrealizedPLPercent.toFixed(1)}%) is above ${rule.threshold}%.`;
              messageKey = 'notifications:engine.plAbove';
            } else if (rule.metric === 'pl_percent_below' && pos.unrealizedPLPercent <= rule.threshold) {
              isTriggered = true;
              alertMessage = `${pos.symbol} unrealised result (${pos.unrealizedPLPercent.toFixed(1)}%) is below ${rule.threshold}%.`;
              messageKey = 'notifications:engine.plBelow';
            }
            messageParams = { symbol: pos.symbol, price: pos.lastPrice, percent: pos.unrealizedPLPercent, threshold: rule.threshold };
          }
        }

        if (isTriggered) {
          triggeredRuleIds.add(rule.id);
          // Once a day: the date of the previous alert would let a second one through on the same day
          const dedupKey = `rule-${rule.id}-${nowIso.slice(0, 10)}`;
          generatedCandidates.push({
            id: generateId('rule-alert'),
            type: rule.metric.includes('below') ? 'warning' : 'info',
            category: 'portfolio',
            title: alertTitle,
            message: alertMessage,
            messageKey: messageKey || undefined,
            params: messageParams,
            date: nowIso,
            read: false,
            dedupKey,
            actionUrl: targetUrl,
            actionLabelKey: 'common:actions.review',
          });
        }
      }

      // Update lastTriggeredAt on rules
      if (triggeredRuleIds.size > 0) {
        const updatedRules = allRules.map((r) =>
          triggeredRuleIds.has(r.id) ? { ...r, lastTriggeredAt: nowIso } : r
        );
        db.saveAlertRules(updatedRules);
      }

      // Built-in Smart Dormant Cash Check
      const cashPct = totalPortfolioValue > 0 ? (totalCashValue / totalPortfolioValue) * 100 : 0;
      if (cashPct >= dormantCashThreshold && totalPortfolioValue > 1000) {
        generatedCandidates.push({
          id: generateId('cash-alert'),
          type: 'warning',
          category: 'portfolio',
          title: 'High idle cash',
          message: `${cashPct.toFixed(1)}% of your wealth (${Math.round(totalCashValue)} ${baseCurrency}) is not invested.`,
          titleKey: 'notifications:engine.dormantCashTitle',
          messageKey: 'notifications:engine.dormantCash',
          params: { percent: cashPct, amount: Math.round(totalCashValue), currency: baseCurrency },
          date: nowIso,
          read: false,
          dedupKey: `smart-dormant-cash-${nowIso.slice(0, 7)}`,
          actionUrl: '/portfolio/summary',
          actionLabelKey: 'common:actions.review',
        });
      }
    }

    // 2. The tax return to file, in the user's tax country: when it opens, a month before, then again in the last week
    if (categoryFlags.fiscal) {
      try {
        const filing = upcomingFilingDeadline(preferences?.fiscalProfile, nowIso.slice(0, 10));
        if (filing && filing.daysLeft <= FILING_REMINDER_DAYS) {
          const lastWeek = filing.daysLeft <= FILING_LAST_DAYS;
          generatedCandidates.push({
            id: generateId('fiscal-alert'),
            type: lastWeek ? 'warning' : 'info',
            category: 'fiscal',
            title: `Tax return ${filing.taxYear}`,
            message: `It must be filed online by ${filing.date}.`,
            titleKey: 'notifications:engine.taxFilingTitle',
            messageKey: 'notifications:engine.taxFiling',
            params: { year: filing.taxYear, deadline: filing.date },
            date: nowIso,
            read: false,
            dedupKey: `smart-tax-filing-${filing.jurisdiction}-${filing.taxYear}-${lastWeek ? 'last-week' : 'month'}`,
            actionUrl: `/tax/prepare?year=${filing.taxYear}`,
            actionLabelKey: 'tax:deadlines.prepare',
          });
        } else if (filing?.opening && filing.opening <= nowIso.slice(0, 10)) {
          generatedCandidates.push({
            id: generateId('fiscal-alert'),
            type: 'info',
            category: 'fiscal',
            title: `Tax return ${filing.taxYear}`,
            message: `The online return is open until ${filing.date}.`,
            titleKey: 'notifications:engine.taxOpeningTitle',
            messageKey: 'notifications:engine.taxOpening',
            params: { year: filing.taxYear, deadline: filing.date },
            date: nowIso,
            read: false,
            dedupKey: `smart-tax-filing-${filing.jurisdiction}-${filing.taxYear}-opening`,
            actionUrl: `/tax/prepare?year=${filing.taxYear}`,
            actionLabelKey: 'tax:deadlines.prepare',
          });
        }
      } catch {
        // The tax reminder never blocks the other alerts
      }
    }

    // A change in the family to report, a gift to declare, the notice that arrived, advice that ends with the year (TGLA-404)
    if (categoryFlags.fiscal) {
      try {
        generatedCandidates.push(...await taxReminderAlerts(preferences?.fiscalProfile, dedupKeysOf(db.getAlerts()), nowIso));
      } catch {
        // The reminders never block the other alerts
      }
    }

    // Values to update: assets valued by hand or estimated, and jewellery stones without a value (E34, TGLA-282)
    if (categoryFlags.portfolio) {
      try {
        generatedCandidates.push(...revaluationAlertCandidates(nowIso));
      } catch {
        // The reminders never block the other alerts
      }
    }

    // Cash flow: budgets over their cap, new subscriptions, price rises (Epic E52)
    if (categoryFlags.cashflow) {
      try {
        generatedCandidates.push(...await cashflowAlertCandidates(baseCurrency, nowIso));
      } catch {
        // The cash flow alerts never block the others
      }
    }

    // Rents that did not come (Epic E57)
    if (categoryFlags.cashflow) {
      try {
        generatedCandidates.push(...await rentAlertCandidates(nowIso));
      } catch {
        // The rents never block the other alerts
      }
    }

    // Loans: renegotiation worth a look at the market rate (Epic E09)
    if (categoryFlags.portfolio) {
      try {
        generatedCandidates.push(...liabilityAlertCandidates(nowIso));
      } catch {
        // The loan alerts never block the others
      }
    }

    // 3. Goals & Gamification Smart Checks
    if (categoryFlags.goals && goals) {
      for (const goal of goals) {
        const current = goal.currentAmount || 0;
        const target = goal.targetAmount || 1;
        const pct = (current / target) * 100;
        if (pct >= 100) {
          generatedCandidates.push({
            id: generateId('goal-alert'),
            type: 'info',
            category: 'goals',
            title: `Goal reached: ${goal.title}`,
            message: `You reached your goal of ${target} ${baseCurrency}.`,
            titleKey: 'notifications:engine.goalReachedTitle',
            messageKey: 'notifications:engine.goalReached',
            params: { goal: goal.title, target, currency: baseCurrency },
            date: nowIso,
            read: false,
            dedupKey: `smart-goal-reached-${goal.id}`,
            actionUrl: '/progress?tab=goals',
            actionLabelKey: 'common:actions.review',
          });
        }
      }
    }

    if (categoryFlags.goals && quests) {
      const unclaimedQuests = quests.filter((q) => q.completed && !q.claimed);
      for (const quest of unclaimedQuests) {
        generatedCandidates.push({
          id: generateId('quest-alert'),
          type: 'info',
          category: 'goals',
          title: 'Quest reward available',
          message: `Your quest is complete: claim your +${quest.rewardXp} XP.`,
          titleKey: 'notifications:engine.questRewardTitle',
          messageKey: 'notifications:engine.questReward',
          params: { xp: quest.rewardXp },
          date: nowIso,
          read: false,
          // One reminder per quest and period: next month's completion deserves its own
          dedupKey: `smart-quest-unclaimed-${quest.id}${quest.periodKey ? `-${quest.periodKey}` : ''}`,
          actionUrl: '/progress?tab=quests',
          actionLabelKey: 'gamification:quests.claimReward',
        });
      }
    }

    // Read only now: another check, or the user, may have changed the alerts while this one was working
    const existingAlerts = db.getAlerts();
    const existingDedupKeys = dedupKeysOf(existingAlerts);

    // Filter out candidates that already exist via dedupKey
    const trulyNewAlerts = generatedCandidates.filter(
      (c) => c.dedupKey && !existingDedupKeys.has(c.dedupKey)
    );

    if (trulyNewAlerts.length > 0) {
      const mergedAlerts = [...trulyNewAlerts, ...existingAlerts];
      db.saveAlerts(mergedAlerts);
      return { newAlerts: trulyNewAlerts, allAlerts: visibleAlerts(mergedAlerts) };
    }

    return { newAlerts: [], allAlerts: visibleAlerts(existingAlerts) };
  },
};
