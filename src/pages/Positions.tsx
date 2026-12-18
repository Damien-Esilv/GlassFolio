import React, { useState, useMemo, useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useData } from '../context/DataContext';
import Button from '../components/Button';
import { Search, Download, AlertTriangle, Edit2, CirclePlus, CircleMinus, Gem, HandCoins } from 'lucide-react';
import { portfolioService } from '../services/portfolioService';
import { Position } from '../types';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { formatCurrency } from '../utils/currency';
import { currencyService } from '../services/currencyService';
import { EditAssetModal } from '../components/positions/EditAssetModal';
import { AddManualAssetDialog } from '../components/positions/AddManualAssetDialog';
import { paperMetalOf } from '../constants/paperMetals';
import { localDay } from '../services/portfolio/valuationHistory';
import ManualEntryDialog from '../components/import/ManualEntryDialog';
import type { ManualEntryInput } from '../services/import/manualEntryService';
import { ASSET_CLASSES_CONFIG, getCanonicalAssetClass } from '../constants/assetClasses';
import { isMarketValued, positionValuationMode } from '../services/portfolio/valuationMode';
import { isSharedProperty, realEstateDetailsOf } from '../services/portfolio/realEstate';
import { instrumentService } from '../services/instrumentService';
import { metalReferenceOf } from '../services/portfolio/metalValuation';
import { STAGGER_DELAY_MS } from '../constants/animations';
import { monthsBetween } from '../services/portfolio/revaluationReminders';

const Positions: React.FC = () => {
  const { t } = useTranslation('portfolio');
  const { positions: globalPositions, refreshData } = useData();
  const { user } = useAuth();
  const locale = user?.preferences?.language === 'fr' ? 'fr-FR' : 'en-US';
  const prefCurrency = user?.preferences?.currency || 'EUR';

  const [filterType, setFilterType] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState('All');
  const [currencyFilter, setCurrencyFilter] = useState('All');

  const [filteredPositions, setFilteredPositions] = useState<Position[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Manual price update state
  const [editingPosition, setEditingPosition] = useState<Position | null>(null);
  // Buy or sell shortcut (TGLA-273): the entry form prefilled from the position
  const [trade, setTrade] = useState<{ mode: 'buy' | 'sell' | 'distribution'; initial: ManualEntryInput } | null>(null);
  // An asset held outside the market: coins, bars, property… (E34)
  const [addingAsset, setAddingAsset] = useState(false);
  const today = localDay();

  // "Update" in a reminder (TGLA-282) opens the asset's form: /positions?revalue=<instrument id>
  const [searchParams, setSearchParams] = useSearchParams();
  const revalueId = searchParams.get('revalue');
  useEffect(() => {
    if (!revalueId || globalPositions.length === 0) return;
    const target = globalPositions.find(pos => pos.instrumentId === revalueId && pos.quantity > 0);
    if (target) setEditingPosition(target);
    const next = new URLSearchParams(searchParams);
    next.delete('revalue');
    setSearchParams(next, { replace: true });
  }, [revalueId, globalPositions, searchParams, setSearchParams]);

  const dateFormat = useMemo(() => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }), [locale]);

  const openTrade = (pos: Position, mode: 'buy' | 'sell' | 'distribution') => {
    // A distribution of an unlisted holding (TGLA-281) is entered as a dividend on the asset
    if (mode === 'distribution') {
      setTrade({
        mode,
        initial: { accountId: pos.accountId ?? '', kind: 'dividend', date: localDay(), symbol: pos.symbol, name: pos.instrument, currency: pos.currency },
      });
      return;
    }
    setTrade({
      mode,
      initial: {
        accountId: pos.accountId ?? '',
        kind: mode,
        date: new Date().toISOString().slice(0, 10),
        symbol: pos.symbol,
        name: pos.instrument,
        // A sale proposes the quantity held; both propose the last price
        ...(mode === 'sell' ? { quantity: pos.quantity } : {}),
        ...(pos.lastPrice > 0 ? { price: pos.lastPrice } : {}),
        currency: pos.currency,
      },
    });
  };

  // Only the classes the portfolio holds, each with its number of lines (TGLA-299): twelve empty
  // tabs in a scrolling strip were hard to read.
  const typeTabs = useMemo(() => {
    const counts = new Map<string, number>();
    globalPositions.forEach(p => {
      const id = getCanonicalAssetClass(p.type);
      counts.set(id, (counts.get(id) ?? 0) + 1);
    });
    return [
      { value: 'All', label: t('positions.filters.all'), count: globalPositions.length },
      ...ASSET_CLASSES_CONFIG
        .filter(ac => counts.has(ac.id))
        .map(ac => ({
          value: ac.id,
          label: t(`categories.${ac.i18nKey}`, { defaultValue: ac.id }),
          count: counts.get(ac.id) ?? 0,
        })),
    ];
  }, [globalPositions, t]);

  // A class that no longer holds anything falls back to everything.
  useEffect(() => {
    if (filterType !== 'All' && globalPositions.length > 0 && !typeTabs.some(tab => tab.value === filterType)) {
      setFilterType('All');
    }
  }, [filterType, typeTabs, globalPositions.length]);

  // Derive unique values from global state (for dropdowns)
  const sources = useMemo(() => ['All', ...Array.from(new Set(globalPositions.map(p => p.source).filter(Boolean) as string[]))], [globalPositions]);
  const currencies = useMemo(() => ['All', ...Array.from(new Set(globalPositions.map(p => p.currency)))], [globalPositions]);

  // Filter Logic via Service
  useEffect(() => {
    const fetchPositions = async () => {
      setIsLoading(true);
      try {
        const result = await portfolioService.getPositions({
          type: filterType,
          searchQuery: searchQuery,
          source: sourceFilter,
          currency: currencyFilter
        });
        setFilteredPositions(result);
      } catch (error) {
        console.error("Failed to fetch positions", error);
      } finally {
        setIsLoading(false);
      }
    };

    const debounce = setTimeout(fetchPositions, 300);
    return () => clearTimeout(debounce);
  }, [filterType, searchQuery, sourceFilter, currencyFilter, globalPositions]);


  const cardStyle = "rounded-xl bg-card shadow-lg border border-subtle";

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 pb-4 border-b border-subtle">
        <h1 className="text-3xl font-bold text-primary">{t('navigation:menu.positions')}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" className="flex items-center gap-2" onClick={() => setAddingAsset(true)}>
            <Gem size={16} />
            {t('positions.addAsset.button')}
          </Button>
          <Link to="/import">
            <Button className="flex items-center gap-2 bg-primary text-white hover:bg-primary/90">
              <Download size={16} />
              {t('common:buttons.import')}
            </Button>
          </Link>
        </div>
      </div>

      {/* Filters and Search */}
      <div className={`${cardStyle} p-3 flex flex-col xl:flex-row xl:items-center justify-between gap-3`}>

        {/* Left: the classes held, wrapping instead of scrolling */}
        <div role="group" aria-label={t('positions.filters.classLabel')} className="flex flex-wrap gap-1.5 min-w-0">
          {typeTabs.map(tab => {
            const active = filterType === tab.value;
            return (
              <button
                key={tab.value}
                type="button"
                aria-pressed={active}
                onClick={() => setFilterType(tab.value)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium transition-colors whitespace-nowrap focus:outline-hidden focus-visible:ring-2 focus-visible:ring-primary ${active ? 'bg-primary text-white shadow-xs' : 'bg-subtle text-secondary hover:text-primary'}`}
              >
                {tab.label}
                <span className={`text-xs tabular-nums ${active ? 'text-white/80' : 'text-tertiary'}`}>{tab.count}</span>
              </button>
            );
          })}
        </div>

        {/* Right: Dropdowns & Search */}
        <div className="flex flex-col sm:flex-row gap-3 shrink-0">
          <select
            aria-label={t('positions.filters.sourceLabel')}
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            className="bg-subtle border border-subtle text-primary text-sm rounded-lg focus:ring-primary focus:border-primary p-2.5"
          >
            {sources.map(s => (
              <option key={s} value={s}>
                {s === 'All' ? t('positions.filters.allSources') : s}
              </option>
            ))}
          </select>

          <select
            aria-label={t('positions.filters.currencyLabel')}
            value={currencyFilter}
            onChange={(e) => setCurrencyFilter(e.target.value)}
            className="bg-subtle border border-subtle text-primary text-sm rounded-lg focus:ring-primary focus:border-primary p-2.5"
          >
            {currencies.map(c => (
              <option key={c} value={c}>
                {c === 'All' ? t('positions.filters.allCurrencies') : c}
              </option>
            ))}
          </select>

          <div className="relative">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-tertiary" size={16} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('common:labels.search')}
              className="bg-subtle border border-subtle text-primary text-sm rounded-lg focus:ring-primary focus:border-primary block w-full pl-10 p-2.5 placeholder-tertiary"
            />
          </div>
        </div>
      </div>

      {/* Data Table */}
      <div className={`${cardStyle} overflow-hidden`}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left text-secondary">
            <thead className="text-xs text-tertiary uppercase bg-subtle border-b border-subtle">
              <tr>
                <th scope="col" className="px-6 py-4 font-medium tracking-wider">{t('positions.table.instrument')}</th>
                <th scope="col" className="px-6 py-4 font-medium tracking-wider">{t('positions.table.sourceBank')}</th>
                <th scope="col" className="px-6 py-4 font-medium tracking-wider text-right">{t('positions.table.quantity')}</th>
                <th scope="col" className="px-6 py-4 font-medium tracking-wider text-right">{t('positions.table.avgCost')}</th>
                <th scope="col" className="px-6 py-4 font-medium tracking-wider text-right">{t('positions.table.price')}</th>
                <th scope="col" className="px-6 py-4 font-medium tracking-wider text-right">{t('positions.table.marketValue')}</th>
                 <th scope="col" className="px-6 py-4 font-medium tracking-wider text-right">{t('positions.table.unrealizedPl')}</th>
                <th scope="col" className="px-6 py-4 font-medium tracking-wider text-center">{t('positions.table.currency')}</th>
                <th scope="col" className="px-6 py-4 font-medium tracking-wider text-right">{t('positions.table.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-subtle">
              {isLoading ? (
                <tr>
                  <td colSpan={9} className="px-6 py-8 text-center text-tertiary">
                    {t('common:labels.loading')}
                  </td>
                </tr>
              ) : filteredPositions.map((pos, idx) => {
                const posCurr = pos.currency || 'EUR';
                const isForeign = posCurr.toUpperCase() !== prefCurrency.toUpperCase();
                const convertedValue = currencyService.convertAmount(pos.marketValue, posCurr, prefCurrency);
                const convertedPL = currencyService.convertAmount(pos.unrealizedPL, posCurr, prefCurrency);

                // Untracked price detection (detect non-standard symbols like emojis, random text, or un-resolvable Yahoo tickers)
                const isStandardTicker = /^[A-Za-z0-9.-]+$/.test(pos.symbol.trim());
                // Assets not valued by the market take a price entered by hand, so a missing price is what to flag.
                const valuation = positionValuationMode(pos);
                const isManualPriced = !isMarketValued(valuation);
                // A metal-backed ETC counted with precious metals, priced by the market ("paper gold")
                const paperMetal = pos.type === 'PreciousMetal' && valuation === 'market' ? paperMetalOf({ isin: pos.isin, symbol: pos.symbol, name: pos.instrument }) : null;
                // A property is held by a share of the whole: 0.5 reads 50 % (TGLA-278)
                const rowInstrument = pos.type === 'RealEstate' || pos.type === 'PreciousMetal' ? instrumentService.findInstrumentForPosition(pos) : undefined;
                const sharedProperty = pos.type === 'RealEstate' && isSharedProperty(realEstateDetailsOf(rowInstrument));
                // A piece of jewellery with a stone not estimated yet is worth at least its metal (TGLA-294)
                const partialValue = valuation === 'reference' && Boolean(metalReferenceOf(rowInstrument)?.partial);
                const valuedOn = isManualPriced && pos.valuedAt && pos.valuedAt !== today ? pos.valuedAt : null;
                const isUntracked = pos.type !== 'Cash' && (isManualPriced
                  ? pos.lastPrice === 0
                  : (!isStandardTicker || pos.symbol.startsWith('UNTRACKED') || pos.lastPrice === 0 || pos.symbol.includes('MANUAL')));

                return (
                  <tr
                    key={pos.id}
                    className="hover:bg-subtle transition-colors animate-row-in"
                    style={{ animationDelay: `${idx * STAGGER_DELAY_MS}ms`, animationFillMode: 'both' }}
                  >
                    <td className="px-6 py-4 font-medium text-primary whitespace-nowrap">
                      <div className="flex flex-col">
                        <div className="flex items-center gap-2">
                          <span className="font-bold">{pos.instrument}</span>
                          {isUntracked && (
                            <div 
                              className="flex items-center gap-1 bg-warning-subtle text-warning text-[10px] font-semibold px-2 py-0.5 rounded-full border border-warning/20"
                              title={t('positions.badges.untrackedTooltip')}
                            >
                              <AlertTriangle size={12} />
                              <span>{t('positions.badges.untracked')}</span>
                            </div>
                          )}
                        </div>
                        <div className="flex gap-2 text-xs text-secondary items-center mt-0.5">
                          <span>{pos.symbol}</span>
                          {pos.type === 'Cash' && <span className="bg-success/10 text-success px-1 rounded-sm">{t('positions.badges.cash')}</span>}
                          {isManualPriced && !isUntracked && (valuation === 'reference'
                            ? <span className="bg-accent-gold/10 text-accent-gold px-1 rounded-sm" title={t('positions.badges.referencePriceTooltip')}>{t('positions.badges.referencePrice')}</span>
                            : valuation === 'estimate'
                            ? <span className="bg-subtle text-secondary px-1 rounded-sm" title={t('positions.badges.estimateTooltip')}>{t('positions.badges.estimate')}</span>
                            : <span className="bg-subtle text-secondary px-1 rounded-sm" title={t('positions.badges.manualPriceTooltip')}>{t('positions.badges.manualPrice')}</span>)}
                          {partialValue && <span className="bg-warning/10 text-warning px-1 rounded-sm" title={t('positions.badges.partialValueTooltip')}>{t('positions.badges.partialValue')}</span>}
                          {paperMetal && <span className="bg-accent-gold/10 text-accent-gold px-1 rounded-sm" title={t('positions.badges.paperMetalTooltip')}>{t(`positions.badges.paperMetal.${paperMetal}`)}</span>}
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4 text-secondary">
                      {pos.type === 'Cash' ? (
                        <div className="flex flex-col">
                          <span className="font-semibold text-primary">{pos.bankName || pos.source}</span>
                          <span className="text-xs">{pos.accountName || t('positions.fallback.mainAccount')}</span>
                        </div>
                      ) : (
                        pos.source || t('positions.fallback.noSource')
                      )}
                    </td>
                    <td className="px-6 py-4 text-right" title={sharedProperty ? t('positions.badges.propertyShareTooltip') : undefined}>
                      {sharedProperty
                        ? pos.quantity.toLocaleString(locale, { style: 'percent', maximumFractionDigits: 2 })
                        : pos.quantity.toLocaleString(locale, { maximumFractionDigits: 8 })}
                    </td>
                    <td className="px-6 py-4 text-right">{formatCurrency(pos.avgCost, posCurr, locale)}</td>
                    <td className="px-6 py-4 text-right text-tertiary">
                      <span>{formatCurrency(pos.lastPrice, posCurr, locale)}</span>
                      {valuedOn && (
                        <div className="text-xs" title={t('positions.badges.valuedOnTooltip')}>
                          {t('positions.badges.valuedOn', { date: dateFormat.format(new Date(`${valuedOn}T00:00:00`)) })}
                          {/* Age of the value (TGLA-283): a value a year old or more is flagged */}
                          {monthsBetween(valuedOn, today) >= 1 && (
                            <span className={`ml-1 px-1 rounded-sm ${monthsBetween(valuedOn, today) >= 12 ? 'bg-warning/10 text-warning' : 'bg-subtle text-secondary'}`}>
                              {t('positions.badges.valueAge', { count: monthsBetween(valuedOn, today) })}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="px-6 py-4 text-right">
                      <div className="font-semibold text-primary">{formatCurrency(pos.marketValue, posCurr, locale)}</div>
                      {isForeign && (
                        <div className="text-xs text-tertiary font-normal">
                          ≈ {formatCurrency(convertedValue, prefCurrency, locale)}
                        </div>
                      )}
                    </td>
                    <td className={`px-6 py-4 text-right font-medium ${pos.unrealizedPL >= 0 ? 'text-accent-green' : 'text-accent-red'}`}>
                      <div>{pos.unrealizedPL >= 0 ? '+' : ''}{formatCurrency(pos.unrealizedPL, posCurr, locale)} <span className="text-xs opacity-70">({pos.unrealizedPLPercent.toFixed(2)}%)</span></div>
                      {isForeign && (
                        <div className="text-xs opacity-80 font-normal">
                          ≈ {convertedPL >= 0 ? '+' : ''}{formatCurrency(convertedPL, prefCurrency, locale)}
                        </div>
                      )}
                    </td>
                    <td className="px-6 py-4 text-center">
                      <span className={`px-2 py-0.5 rounded-sm text-xs ${isForeign ? 'bg-primary/10 text-primary font-bold' : 'text-secondary'}`}>
                        {posCurr}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-right">
                      <div className="inline-flex items-center gap-1">
                        {pos.type !== 'Cash' && (
                          <>
                            <button
                              type="button"
                              onClick={() => openTrade(pos, 'buy')}
                              className="p-1.5 rounded-lg text-tertiary hover:text-positive hover:bg-subtle transition-colors"
                              title={t('transactions:operationDialog.buyAction')}
                              aria-label={`${t('transactions:operationDialog.buyAction')} ${pos.symbol}`}
                            >
                              <CirclePlus size={16} />
                            </button>
                            <button
                              type="button"
                              onClick={() => openTrade(pos, 'sell')}
                              className="p-1.5 rounded-lg text-tertiary hover:text-negative hover:bg-subtle transition-colors"
                              title={t('transactions:operationDialog.sellAction')}
                              aria-label={`${t('transactions:operationDialog.sellAction')} ${pos.symbol}`}
                            >
                              <CircleMinus size={16} />
                            </button>
                            {pos.type === 'PrivateEquity' && (
                              <button
                                type="button"
                                onClick={() => openTrade(pos, 'distribution')}
                                className="p-1.5 rounded-lg text-tertiary hover:text-positive hover:bg-subtle transition-colors"
                                title={t('transactions:operationDialog.distributionAction')}
                                aria-label={`${t('transactions:operationDialog.distributionAction')} ${pos.symbol}`}
                              >
                                <HandCoins size={16} />
                              </button>
                            )}
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => setEditingPosition(pos)}
                          className="p-1.5 rounded-lg text-tertiary hover:text-primary hover:bg-subtle transition-colors"
                          title={t('common:buttons.edit')}
                        >
                          <Edit2 size={16} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!isLoading && filteredPositions.length === 0 && (
          <div className="p-8 text-center text-tertiary">
            {t('emptyState', { defaultValue: 'Aucune position trouvée.' })}
          </div>
        )}
      </div>

      {editingPosition && (
        <EditAssetModal
          position={editingPosition}
          onClose={() => setEditingPosition(null)}
          onSaved={refreshData}
        />
      )}

      {addingAsset && <AddManualAssetDialog onClose={() => setAddingAsset(false)} />}

      {trade && (
        <ManualEntryDialog
          mode={trade.mode}
          initial={trade.initial}
          onClose={() => setTrade(null)}
        />
      )}
    </div>
  );
};

export default Positions;