import React, { useState, useEffect, useMemo, Suspense, lazy } from 'react';
import { ResponsiveContainer, AreaChart, Area, CartesianGrid, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle, PlusCircle } from 'lucide-react';
import { useData } from '../context/DataContext';
import Button from '../components/Button';
import GoalCard from '../components/GoalCard';
import AchievementBadge from '../components/AchievementBadge';
import { DashboardSummary } from '../types';
import { useNavigate } from 'react-router-dom';
import { portfolioService } from '../services/portfolioService';
import { currencyService } from '../services/currencyService';
import PerformerCard from '../components/dashboard/PerformerCard';
import { usePerformerHistory } from '../hooks/usePerformerHistory';
import { useStableValue } from '../hooks/useStableValue';
import { useSettledValue } from '../hooks/useSettledValue';
import ChartModeToggle from '../components/ui/ChartModeToggle';
import { useChartPriceMode } from '../hooks/useChartPriceMode';
import { usePerformerClasses } from '../hooks/usePerformerClasses';
import { filterPerformerPositions } from '../services/portfolio/performerClasses';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { formatCurrency } from '../utils/currency';
import { ANIMATION_DURATION_MS, ANIMATION_EASING, ENTRANCE_DELAY_MS, STAGGER_DELAY_MS } from '../constants/animations';
import AnimatedCounter from '../components/AnimatedCounter';
import { AllocationCard } from '../components/dashboard/AllocationCard';
import { TrendBadge } from '../components/ui/TrendBadge';
import { SkeletonBlock, SkeletonCard, SkeletonChart, SkeletonFigure, SkeletonRegion } from '../components/ui/skeleton/Skeleton';
import { computeWeeklyStats } from '../services/progressStatsService';
import { gamificationService } from '../services/gamificationService';
import WeeklyProgressCard from '../components/progress/WeeklyProgressCard';
import { alertText } from '../utils/alertText';
import { wealthBreakdown } from '../services/portfolio/wealthBreakdown';
import { CHART_AXIS, CHART_AXIS_TICK, CHART_GRID } from '../constants/charts';
import { chartAnimationActive } from '../services/preferences/motionPreferences';

/** Cash flow and budgets row (Epic E52): its code, services and texts load apart from the main bundle */
const CashflowWidget = lazy(() => import('../components/dashboard/CashflowWidget'));
const NetWorthWidget = lazy(() => import('../components/dashboard/NetWorthWidget'));


/** Longest the loading screen waits for the performer charts' data before showing the page anyway. */
const HISTORY_WAIT_MAX_MS = 4000;

const Dashboard: React.FC = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const locale = user?.preferences?.language === 'fr' ? 'fr-FR' : 'en-US';
  const dateFormat = user?.preferences?.dateFormat || 'DD/MM/YYYY';
  const currency = user?.preferences?.currency || 'USD';
  const { transactions, xpEvents, positions, alerts, goals, achievements, markAlertAsRead, refreshData } = useData();
  const [timeRange, setTimeRange] = useState('1Y');
  const [displayedRange, setDisplayedRange] = useState('1Y');
  const [chartMode, setChartMode] = useChartPriceMode();
  const [freshSummary, setSummary] = useState<DashboardSummary | null>(null);
  // Same content, same reference: a refresh that recomputes equal figures must not cut the chart animation.
  const summary = useStableValue(freshSummary);
  const [isLoadingSummary, setIsLoadingSummary] = useState(true);
  const [animActive, setAnimActive] = useState(false);

  useEffect(() => {
    // Opening the dashboard is the monthly review quest
    void gamificationService.recordDashboardVisit().catch(() => undefined).finally(refreshData);
  }, [refreshData]);

  useEffect(() => {
    if (!isLoadingSummary && summary && !animActive) {
      const timer = setTimeout(() => setAnimActive(true), ENTRANCE_DELAY_MS);
      return () => clearTimeout(timer);
    }
  }, [isLoadingSummary, summary, animActive]);

  // Fetch Dashboard Summary
  useEffect(() => {
    const fetchSummary = async () => {
      try {
        setIsLoadingSummary(true);
        const data = await portfolioService.getDashboardSummary(timeRange, currency, locale, dateFormat, { chartMode });
        setSummary(data);
        setDisplayedRange(timeRange);
      } catch (e) {
        console.error(e);
      } finally {
        setIsLoadingSummary(false);
      }
    };

    fetchSummary();
  }, [transactions, positions, timeRange, currency, locale, dateFormat, chartMode]);

  // This week's figures: transactions of the week, current streak, XP earned this week
  const weeklyStats = useMemo(() => computeWeeklyStats(transactions, xpEvents), [transactions, xpEvents]);
  const compactAmount = useMemo(() => new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }), [locale]);

  // Financial wealth (a market price) against assets valued by hand or estimated, and liquidity (TGLA-283)
  const wealth = useMemo(
    () => wealthBreakdown(positions ?? [], (amount, from) => currencyService.convertAmount(amount, from, currency)),
    [positions, currency]
  );
  const hasEstimated = wealth.estimated > 0;
  const financialPLPercent = wealth.financialCost > 0 ? ((wealth.financial - wealth.financialCost) / wealth.financialCost) * 100 : 0;

  // Best and worst performers, among the asset classes chosen in Settings (TGLA-297; cash never ranks)
  const [performerClasses] = usePerformerClasses();
  const nonCashPositions = useMemo(
    () => filterPerformerPositions(positions, performerClasses),
    [positions, performerClasses],
  );

  const bestPerformer = useMemo(() => {
    if (nonCashPositions.length === 0) return null;
    return [...nonCashPositions].sort((a, b) => b.unrealizedPLPercent - a.unrealizedPLPercent)[0];
  }, [nonCashPositions]);

  const worstPerformer = useMemo(() => {
    if (nonCashPositions.length === 0) return null;
    return [...nonCashPositions].sort((a, b) => a.unrealizedPLPercent - b.unrealizedPLPercent)[0];
  }, [nonCashPositions]);

  // Real price history of both performers, for the selected range. The hook keeps the same data
  // across refreshes, so the sparklines draw once.
  const bestHistory = usePerformerHistory(bestPerformer, timeRange);
  const worstHistory = usePerformerHistory(worstPerformer, timeRange);
  const historiesReady = (!bestPerformer || bestHistory !== null) && (!worstPerformer || worstHistory !== null);

  // The loading screen stays until the summary and both histories are in (or a short grace period
  // ends), so every chart appears with its data and animates once. It never comes back afterwards.
  const [revealed, setRevealed] = useState(false);
  useEffect(() => {
    if (revealed || !summary) return;
    if (historiesReady) {
      setRevealed(true);
      return;
    }
    const timer = setTimeout(() => setRevealed(true), HISTORY_WAIT_MAX_MS);
    return () => clearTimeout(timer);
  }, [revealed, summary, historiesReady]);

  // Figures that are refreshed while the main chart draws itself wait for the end of its animation.
  const chartData = useSettledValue(summary?.chartData, revealed, ANIMATION_DURATION_MS + ENTRANCE_DELAY_MS);

  // Dynamic screen column capacity (1 on sm, 2 on md, 3 on lg)
  const [maxCols, setMaxCols] = useState<number>(() => {
    if (typeof window === 'undefined') return 3;
    if (window.innerWidth >= 1024) return 3;
    if (window.innerWidth >= 768) return 2;
    return 1;
  });

  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth >= 1024) setMaxCols(3);
      else if (window.innerWidth >= 768) setMaxCols(2);
      else setMaxCols(1);
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Display pinned goals first, then others.
  const orderedGoals = useMemo(() => {
    const pinned = goals.filter(g => g.isPinned);
    const others = goals.filter(g => !g.isPinned);
    return [...pinned, ...others];
  }, [goals]);

  // Show Quick Add card only if goals count < maxCols (so total items fit on 1 line)
  const showAddGoalCard = orderedGoals.length > 0 && orderedGoals.length < maxCols;

  const visibleGoals = useMemo(() => {
    const limit = showAddGoalCard ? orderedGoals.length : Math.min(orderedGoals.length, maxCols);
    return orderedGoals.slice(0, limit);
  }, [orderedGoals, showAddGoalCard, maxCols]);

  const cardStyle = "rounded-2xl bg-card p-6 border border-border";

  if (!summary || !revealed) {
    // The page is laid out at once (TGLA-347): card titles are real, only figures and charts wait as skeletons
    return (
      <SkeletonRegion className="space-y-6">
        <SkeletonCard title={t('dashboard:totalPortfolioValue')}>
          <SkeletonFigure size="lg" className="-mt-2" />
          <SkeletonBlock className="h-3 w-32 mt-3" />
          <SkeletonChart className="mt-6" />
        </SkeletonCard>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {(['dashboard:assetAllocation', 'dashboard:bestPerformer', 'dashboard:worstPerformer'] as const).map(key => (
            <SkeletonCard key={key} title={t(key)}>
              <SkeletonFigure />
              <SkeletonBlock className="h-24 w-full mt-6" />
            </SkeletonCard>
          ))}
        </div>
      </SkeletonRegion>
    );
  }

  return (
    <div className="space-y-6">
      {/* 1. Main Portfolio Overview Section */}
      <div className="grid grid-cols-1 gap-6">
        <div className={`${cardStyle} relative overflow-hidden flex flex-col`}>
          {/* Header of the card */}
          <div className="flex flex-wrap justify-between items-start gap-4 z-10">
            <div>
              <h3 className="text-secondary text-sm font-medium">{t('dashboard:totalPortfolioValue')}</h3>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1">
                <h1 className="text-4xl font-bold text-primary">
                  <AnimatedCounter value={summary.totalValue} currency={currency} locale={locale} />
                </h1>
                <TrendBadge value={summary.plPercent} isPercent showIcon animated className="text-xs font-bold" />
              </div>
              <p className="text-tertiary text-xs mt-1">{t('dashboard:realTimeEstimate')}</p>
              {hasEstimated && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-2 text-xs">
                  <span className="text-secondary" title={t('dashboard:wealth.financialHint')}>
                    {t('dashboard:wealth.financial')}{' '}
                    <span className="font-semibold text-primary font-mono">{formatCurrency(wealth.financial, currency, locale)}</span>
                  </span>
                  {wealth.financialCost > 0 && <TrendBadge value={financialPLPercent} isPercent className="font-bold" />}
                  <span className="text-secondary" title={t('dashboard:wealth.estimatedHint')}>
                    {t('dashboard:wealth.estimated')}{' '}
                    <span className="font-semibold text-primary font-mono">{formatCurrency(wealth.estimated, currency, locale)}</span>
                  </span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
            <ChartModeToggle mode={chartMode} onChange={mode => void setChartMode(mode)} />
            {/* Time Range Selector */}
            <div className="flex gap-1 p-1 bg-subtle rounded-lg">
              {['1D', '1W', '1M', '1Y', 'ALL'].map(range => (
                <button
                  key={range}
                  onClick={() => setTimeRange(range)}
                  aria-pressed={timeRange === range}
                  className={`px-3 py-1 text-xs font-mono rounded-md transition-colors ${timeRange === range ? 'bg-card text-primary' : 'text-tertiary hover:text-secondary'}`}
                >
                  {range}
                </button>
              ))}
            </div>
            </div>
          </div>

          {/* Main Chart Section with X-Axis Dates */}
          <div className="h-[300px] w-full mt-6">
            <ResponsiveContainer key={displayedRange} width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 10, right: 12, left: 40, bottom: 24 }}>
                <defs>
                  <linearGradient id="colorValue" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--color-brand)" stopOpacity={0.14} />
                    <stop offset="100%" stopColor="var(--color-brand)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid {...CHART_GRID} />
                <YAxis
                  orientation="right"
                  {...CHART_AXIS}
                  // Room for "330 k" with its space and the card's padding, so the unit is never cut
                  width={68}
                  domain={['auto', 'auto']}
                  tickFormatter={(value: number) => compactAmount.format(value)}
                />
                <XAxis
                  dataKey="name"
                  axisLine={false}
                  tickLine={false}
                  tick={CHART_AXIS_TICK}
                  interval="equidistantPreserveStart"
                  minTickGap={30}
                  dy={10}
                />
                <Tooltip
                  content={({ active, payload }) => {
                    if (active && payload && payload.length) {
                      const val = payload[0].value;
                      const dateName = payload[0].payload?.name || '';
                      return (
                        <div className="bg-card border border-border shadow-float px-3 py-2 rounded-lg text-xs text-primary">
                          <p className="text-xs text-tertiary font-normal mb-0.5">{dateName}</p>
                          <p className="text-sm font-bold text-primary font-mono">
                            {formatCurrency(Number(val), currency, locale, { maximumFractionDigits: 0 })}
                          </p>
                        </div>
                      );
                    }
                    return null;
                  }}
                  cursor={{ stroke: 'var(--border-strong)', strokeWidth: 1 }}
                />
                <Area
                  type="monotone"
                  dataKey="value"
                  stroke="var(--color-brand)"
                  strokeWidth={2}
                  activeDot={{ r: 4, strokeWidth: 0, fill: 'var(--color-brand)' }}
                  fillOpacity={1}
                  fill="url(#colorValue)"
                  isAnimationActive={chartAnimationActive()}
                  animationDuration={ANIMATION_DURATION_MS}
                  animationEasing={ANIMATION_EASING}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* 2. Middle Row: Donut Allocation + Best Performer + Worst Performer (3-column grid) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <AllocationCard positions={positions ?? []} currency={currency} locale={locale} animate={animActive} />

        {/* Best Performer Card */}
        <PerformerCard
          title={t('dashboard:bestPerformer')}
          position={bestPerformer}
          isWorst={false}
          realHistory={bestHistory}
          timeRange={timeRange}
          currency={currency}
          locale={locale}
        />

        {/* Worst Performer Card */}
        <PerformerCard
          title={t('dashboard:worstPerformer')}
          position={worstPerformer}
          isWorst={true}
          realHistory={worstHistory}
          timeRange={timeRange}
          currency={currency}
          locale={locale}
        />
      </div>

      {/* Cash flow of the month and budgets (Epic E52), when bank operations exist */}
      <Suspense fallback={null}>
        <CashflowWidget currency={currency} locale={locale} />
      </Suspense>

      {/* Net worth after loans (Epic E09), when a loan exists */}
      <Suspense fallback={null}>
        <NetWorthWidget currency={currency} locale={locale} />
      </Suspense>

      {/* 3. Row 3: Financial Goals (Full Width) */}
      <div className={`${cardStyle}`}>
        <div className="flex justify-between items-center mb-6">
          <h3 className="text-xl font-bold text-primary tracking-tight">{t('dashboard:financialGoals')}</h3>
          <button
            onClick={() => navigate('/progress')}
            className="text-xs font-bold text-primary hover:text-primary/80 transition-colors"
          >
            {t('common:actions.seeAll')}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {visibleGoals.length === 0 && (
            <p className="col-span-full text-xs text-tertiary text-center py-8">{t('dashboard:noGoalsYet')}</p>
          )}

          {visibleGoals.map((goal) => (
            <div
              key={goal.id}
              className="cursor-default"
            >
              <GoalCard
                goal={goal}
                showDetailTags={false}
              />
            </div>
          ))}

          {showAddGoalCard && (
            <button
              onClick={() => navigate('/progress?action=new')}
              className="group h-full min-h-[160px] p-6 rounded-2xl border-2 border-dashed border-border text-tertiary hover:text-primary hover:border-primary hover:bg-primary/5 transition-colors flex flex-col items-center justify-center gap-3"
            >
              <div className="p-3 rounded-full bg-subtle group-hover:bg-primary/10 transition-colors">
                <PlusCircle size={24} />
              </div>
              <span className="font-bold text-sm">{t('dashboard:addNewGoal')}</span>
            </button>
          )}
        </div>
      </div>

      {/* 4. Row 4: Achievements & Weekly Progress (Pairs) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Achievements */}
        <div className={`${cardStyle}`}>
          <div className="flex justify-between items-center mb-6">
            <h3 className="text-lg font-bold text-primary">{t('dashboard:achievements')}</h3>
            <button
              onClick={() => navigate('/progress?tab=achievements')}
              className="text-xs font-bold text-primary hover:underline"
            >
              {t('common:actions.viewBadges')}
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {achievements.slice(0, 4).map((ach) => (
              <div
                key={ach.id}
              >
                <AchievementBadge
                  achievement={ach}
                  compact
                  onClick={() => navigate(`/progress?tab=achievements&openId=${ach.id}`)}
                />
              </div>
            ))}
          </div>
        </div>

        {/* Weekly Progress */}
        <WeeklyProgressCard stats={weeklyStats} animated={animActive} />
      </div>

      {/* 5. Row 5: Recent Alerts */}
      <div className={`${cardStyle}`}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-bold text-primary">{t('dashboard:recentAlerts')}</h3>
          <button
            onClick={() => navigate('/notifications')}
            className="text-xs font-bold text-primary hover:underline transition-colors"
          >
            {t('common:actions.viewHistory')}
          </button>
        </div>
        <div className="space-y-3">
          {alerts.length === 0 ? (
            <p className="text-xs text-secondary text-center py-4">{t('notifications:center.empty')}</p>
          ) : (
            alerts.slice(0, 3).map((alert, idx) => (
              <div
                key={alert.id}
                className={`flex items-center justify-between p-3 rounded-xl transition-colors ${alert.type === 'warning' ? 'bg-warning-subtle ring-1 ring-warning/20' : 'bg-positive-subtle ring-1 ring-positive/20'}`}
                style={{
                  opacity: animActive ? 1 : 0,
                  transform: animActive ? 'scale(1)' : 'scale(0.92)',
                  transitionDuration: `${ANIMATION_DURATION_MS}ms`,
                  transitionTimingFunction: ANIMATION_EASING,
                  transitionDelay: `${idx * STAGGER_DELAY_MS}ms`
                }}
              >
                <div 
                  className="flex items-center gap-3 min-w-0 mr-2 flex-1 cursor-pointer"
                  onClick={() => {
                    if (!alert.read) {
                      markAlertAsRead(alert.id);
                    }
                    if (alert.actionUrl) {
                      navigate(alert.actionUrl);
                    } else {
                      navigate('/notifications');
                    }
                  }}
                >
                  <AlertTriangle size={18} className={alert.type === 'warning' ? 'text-warning shrink-0' : 'text-positive shrink-0'} />
                  <div className="min-w-0">
                    <p className="font-bold text-xs text-primary truncate hover:underline">{alertText(alert, t).title}</p>
                    <p className="text-xs text-tertiary truncate">{alertText(alert, t).message}</p>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-xs font-bold shrink-0"
                  onClick={() => {
                    if (!alert.read) {
                      markAlertAsRead(alert.id);
                    }
                    if (alert.actionUrl) {
                      navigate(alert.actionUrl);
                    } else {
                      navigate('/notifications');
                    }
                  }}
                >
                  {alert.actionLabelKey ? t(alert.actionLabelKey) : t('common:actions.review')}
                </Button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

export default Dashboard;