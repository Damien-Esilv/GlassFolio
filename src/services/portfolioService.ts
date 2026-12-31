import { Position, PositionFilter, DashboardSummary, Instrument, RealizedPLSummary } from '../types';
import type { ChartPriceMode } from '../types/domain';
import { db } from './db';
import { refreshPositionPrices, fetchRealPriceHistory, HistoricalPricePoint } from './priceService';
import { currencyService } from './currencyService';
import { formatChartDate, DateFormatPattern } from '../utils/date';
import { roundCurrency } from '../utils/currency';
import { ASSET_CLASSES, isAssetClassMatch } from '../constants/assetClasses';
import { portfolioRepository, transactionRepository } from './repositories';
import { instrumentPositionType } from './portfolio/assetTypeMapping';
import { isMarketValued, positionValuationMode, valuationModeOf } from './portfolio/valuationMode';
import { groupValuationPoints, valuationAnchors, type ValuationAnchor } from './portfolio/valuationHistory';
import { hasCashSettlements, rateCashMoves, readSettledJournal, readUnratedMoves } from './portfolio/settledJournal';
import { accountRules, buildLedger, buildRealizedEvents, positionRateOf, rowSymbol } from './portfolio/positionLedger';
import { legacyHoldingSteps, readHoldingSteps } from './portfolio/holdingSteps';
import { curvePeriod, valueCurve } from './portfolio/valueCurve';

/**
 * Version of the rules that turn the journal into positions, kept on each of them. 2: the money of a brokerage account
 * follows its operations (TGLA-375).
 */
const LEDGER_VERSION = 2;

/** Asset class shown for a position, from its instrument (no instrument: equity) */
const positionTypeOf = (instrument: Instrument | undefined): Position['type'] => instrumentPositionType(instrument);

/**
 * The positions matching a filter, without any fetch: the Positions page filters the list it already holds,
 * so changing a filter is instant. `types` (several asset classes) wins over `type`; empty means all.
 */
export function filterPositions(positions: Position[], filter: PositionFilter & { types?: string[] }): Position[] {
    const types = filter.types && filter.types.length > 0
        ? filter.types
        : filter.type && filter.type !== 'All' ? [filter.type] : [];
    const query = (filter.searchQuery ?? '').toLowerCase();
    return positions.filter(p => {
        const matchesType = types.length === 0 || types.some(type => isAssetClassMatch(p.type, type));
        const matchesSource = !filter.source || filter.source === 'All' || p.source === filter.source || p.bankName === filter.source;
        const matchesCurrency = !filter.currency || filter.currency === 'All' || p.currency === filter.currency;
        const matchesSearch = !query || p.symbol.toLowerCase().includes(query) || p.instrument.toLowerCase().includes(query);
        return matchesType && matchesSource && matchesCurrency && matchesSearch;
    });
}

/** Real closing prices of the assets priced by the market, by symbol, oldest first (cached 15 min by priceService). */
async function closingPrices(positions: readonly Position[], timeRange: string): Promise<Map<string, HistoricalPricePoint[]>> {
    const histories = new Map<string, HistoricalPricePoint[]>();
    await Promise.all(positions.filter(p => p.type !== 'Cash' && isMarketValued(positionValuationMode(p))).map(async p => {
        try {
            const points = await fetchRealPriceHistory(p, timeRange);
            if (points.length > 0) histories.set(p.symbol, [...points].sort((a, b) => a.timestamp - b.timestamp));
        } catch {
            // Missing history falls back to the estimate for this asset
        }
    }));
    return histories;
}

/**
 * Dated values of the assets not priced by the market (TGLA-276), by symbol, in the currency of their position: the curve
 * goes straight from one to the next. An empty list for an asset that has none yet.
 */
function datedValues(positions: readonly Position[]): Map<string, readonly ValuationAnchor[]> {
    const instruments = new Map(db.getInstruments().map(instrument => [instrument.id, instrument]));
    const currencies = new Map(positions.map(p => [p.symbol, p.currency]));
    const dated = new Map<string, readonly ValuationAnchor[]>();
    for (const instrument of instruments.values()) {
        if (!isMarketValued(valuationModeOf(instrument))) dated.set(instrument.marketIdentifier.symbol, []);
    }
    for (const p of positions) {
        if (p.type === 'Cash') continue;
        if (isMarketValued(positionValuationMode(p))) dated.delete(p.symbol);
        else dated.set(p.symbol, []);
    }
    for (const [instrumentId, points] of groupValuationPoints()) {
        const instrument = instruments.get(instrumentId);
        const symbol = instrument?.marketIdentifier.symbol ?? '';
        if (dated.get(symbol)?.length !== 0) continue;
        const currency = (currencies.get(symbol) || instrument?.denominationCurrency || 'EUR').toUpperCase();
        dated.set(symbol, valuationAnchors(points, point => currencyService.convertAmount(point.value, point.currency, currency)));
    }
    return dated;
}

export const portfolioService = {
    /**
     * Works out again the positions an earlier version of the app stored, when its rules gave other ones. Positions no
     * journal explains (the demo, an old backup) are left as they are.
     */
    refreshOutdatedPositions: async (): Promise<void> => {
        if (!db.hasStoredJournal()) return;
        const stored = db.getPositions();
        if (stored.every(position => position.ledgerVersion === LEDGER_VERSION)) return;
        if (hasCashSettlements()) await portfolioService.recalculatePositions();
        else db.savePositions(stored.map(position => ({ ...position, ledgerVersion: LEDGER_VERSION })));
    },

    getPositions: async (filter?: PositionFilter): Promise<Position[]> => {
        await portfolioService.refreshOutdatedPositions();
        let allPositions: Position[] = [];
        for (let attempt = 0; attempt < 3; attempt++) {
            const stored = await portfolioRepository.getPositions();
            // Refresh live prices from Yahoo Finance on ALL positions (15-min cache)
            allPositions = await refreshPositionPrices(stored);
            // The price fetch is slow: an import may have recalculated the positions meanwhile, and
            // saving this older list would bring removed or outdated positions back.
            const current = await portfolioRepository.getPositions();
            if (current.length === stored.length && current.every((p, i) => p.id === stored[i].id && p.quantity === stored[i].quantity)) {
                // Persist updated prices for all positions (never save filtered subset)
                await portfolioRepository.savePositions(allPositions);
                break;
            }
            // Newer positions: price them instead (the prices are cached by now)
        }

        if (!filter) {
            return allPositions;
        }

        return filterPositions(allPositions, filter);
    },

    /**
     * Return (%) since the start of `timeRange` of what is held now, per asset class and for the whole
     * portfolio ('All'), weighted by current value in `baseCurrency`, from each asset's price history.
     * Cash counts at 0 %. A class without any history is left out (no invented curve).
     */
    getHoldingsReturnSeries: async (
        positions: Position[],
        timeRange: '1M' | '3M' | '1Y' | 'ALL',
        pointsCount: number,
        baseCurrency: string
    ): Promise<Record<string, number[]>> => {
        const rates = await currencyService.getExchangeRates([...new Set(positions.map(p => p.currency || 'EUR'))], baseCurrency);
        const withReturns = (await Promise.all(positions.map(async (p) => {
            const weight = Math.max(0, currencyService.convertAmount(p.marketValue || 0, p.currency || 'EUR', baseCurrency, rates));
            if (weight === 0) return null;
            if (p.type === 'Cash') return { p, weight, returns: Array.from({ length: pointsCount }, () => 0) };
            const points = [...await fetchRealPriceHistory(p, timeRange, { allowEstimate: false }).catch(() => [] as HistoricalPricePoint[])]
                .sort((a, b) => a.timestamp - b.timestamp);
            if (points.length < 2 || points[0].price <= 0) return null;
            const first = points[0].price;
            const returns = Array.from({ length: pointsCount }, (_, i) => {
                const idx = Math.round(i * (points.length - 1) / Math.max(1, pointsCount - 1));
                return (points[idx].price / first - 1) * 100;
            });
            return { p, weight, returns };
        }))).filter((item): item is { p: Position; weight: number; returns: number[] } => item !== null);

        const combine = (items: typeof withReturns): number[] | undefined => {
            const total = items.reduce((sum, item) => sum + item.weight, 0);
            if (total === 0 || items.every(item => item.p.type === 'Cash')) return undefined;
            return Array.from({ length: pointsCount }, (_, i) =>
                Math.round(items.reduce((sum, item) => sum + item.weight * item.returns[i], 0) / total * 100) / 100);
        };

        const result: Record<string, number[]> = {};
        const all = combine(withReturns);
        if (all) result.All = all;
        for (const assetClass of ASSET_CLASSES) {
            const curve = combine(withReturns.filter(item => isAssetClassMatch(item.p.type, assetClass)));
            if (curve) result[assetClass] = curve;
        }
        return result;
    },

    recalculatePositions: async (): Promise<void> => {
        const unrated = readUnratedMoves();
        if (unrated.length > 0) await rateCashMoves(unrated);

        const unifiedTxs = readSettledJournal();
        const accounts = db.getAccounts();
        const institutes = db.getInstitutes();
        const instruments = db.getInstruments();

        // BOLT OPTIMIZATION:
        // Pre-build O(1) Map lookups for instruments, accounts, and institutes to avoid O(N * (Inst + A + I)) linear array searches.
        const instrumentMap = new Map(instruments.map(i => [i.id, i]));
        const accountMap = new Map(accounts.map(a => [a.id, a]));
        const instituteMap = new Map(institutes.map(i => [i.id, i]));

        // Replay the journal through the shared ledger (WAC or FIFO per account; a bank account may be overdrawn, Epic E52)
        const ledger = buildLedger(unifiedTxs, accountRules(accounts));

        const positionMap = new Map<string, Position>();

        for (const { key, state, firstTx, lastTx } of ledger.values()) {
            const instrument = instrumentMap.get(firstTx.instrumentId);
            const account = accountMap.get(firstTx.accountId);
            const institute = account ? instituteMap.get(account.instituteId) : null;
            const symbol = instrument?.marketIdentifier.symbol || rowSymbol(firstTx) || firstTx.assetSymbol;
            const isCash = instrument?.type === 'cash';
            const lastPrice = isCash ? 1 : parseFloat(lastTx.priceUnit || '0') * positionRateOf(lastTx) || (state.quantity > 0 ? state.costBasis / state.quantity : 0);

            positionMap.set(key, {
                // Stable across recalculations (account + asset), so a selection or a link survives them
                id: `pos-${key}`,
                instrumentId: instrument?.id,
                instrument: instrument?.name || firstTx.label || symbol,
                symbol,
                // A bank's last quote is kept by ISIN: without it on the position, the price fallback cannot find it
                isin: instrument?.marketIdentifier.isin || firstTx.assetIsin || undefined,
                quantity: state.quantity,
                avgCost: state.quantity > 0 ? state.costBasis / state.quantity : isCash ? 1 : 0,
                lastPrice,
                marketValue: 0,
                unrealizedPL: 0,
                unrealizedPLPercent: 0,
                // The fee asset (e.g. BNB) is not the currency the position is priced in
                currency: instrument?.denominationCurrency || account?.defaultCurrency || 'EUR',
                type: positionTypeOf(instrument),
                valuationMode: isCash ? 'market' : valuationModeOf(instrument),
                source: institute?.name || 'Unknown',
                bankName: institute?.name,
                accountId: account?.id,
                accountName: account?.name,
                ledgerVersion: LEDGER_VERSION
            });
        }

        // Filter out zero positions; an overdrawn currency line stays (negative)
        const positions = Array.from(positionMap.values())
            .filter(p => p.quantity > 0.000001 || (p.type === 'Cash' && p.quantity < -0.000001));

        // Calculate PL
        positions.forEach(p => {
            p.marketValue = roundCurrency(p.quantity * p.lastPrice);
            p.unrealizedPL = roundCurrency(p.marketValue - (p.quantity * p.avgCost));
            const invested = p.quantity * p.avgCost;
            p.unrealizedPLPercent = invested > 0 ? roundCurrency((p.unrealizedPL / invested) * 100) : 0;
        });

        // Save calculated positions to DB (cache)
        await portfolioRepository.savePositions(positions);
    },

    /**
     * Realized gains and losses from the journal: every sale replayed through the ledger of its
     * account (WAC or FIFO), converted to the base currency. An unlisted holding (TGLA-281) also realizes
     * its distributions and interest: that is how a fund, a start-up or a crowdfunding loan pays back.
     */
    getRealizedPL: async (baseCurrency: string = 'EUR'): Promise<RealizedPLSummary> => {
        const journal = db.getUnifiedTransactions();
        const instrumentById = new Map(db.getInstruments().map(i => [i.id, i]));
        const txById = new Map(journal.map(tx => [tx.id, tx]));

        const sales = buildRealizedEvents(journal, accountRules(db.getAccounts()))
            .map(event => ({ txId: event.txId, date: event.date, realizedPL: event.realizedPL }));
        const distributions = journal
            .filter(tx => tx.type === 'INCOME' && instrumentById.get(tx.instrumentId)?.type === 'private_equity')
            .map(tx => ({
                txId: tx.id,
                date: tx.transactionDate,
                // What reached the account: the distribution less its fees and withheld tax
                realizedPL: Math.abs(parseFloat(tx.amountPrimary) || 0) - (parseFloat(tx.feeAmount ?? '') || 0) - (parseFloat(tx.taxAmount ?? '') || 0),
            }));
        const events = [...sales, ...distributions];
        if (events.length === 0) return { total: 0, byMonth: [], entries: [] };

        const currencyOf = (txId: string): string => {
            const tx = txById.get(txId);
            return (tx ? instrumentById.get(tx.instrumentId)?.denominationCurrency : undefined) || 'EUR';
        };
        const rates = await currencyService.getExchangeRates([...new Set(events.map(e => currencyOf(e.txId)))], baseCurrency);

        const entries = events.map(event => {
            const tx = txById.get(event.txId);
            const instrument = tx ? instrumentById.get(tx.instrumentId) : undefined;
            return {
                date: event.date,
                symbol: instrument?.marketIdentifier.symbol || (tx ? rowSymbol(tx) || tx.assetSymbol : '') || '',
                assetType: positionTypeOf(instrument),
                value: roundCurrency(currencyService.convertAmount(event.realizedPL, currencyOf(event.txId), baseCurrency, rates))
            };
        });

        const months = new Map<string, number>();
        for (const entry of entries) {
            const month = entry.date.slice(0, 7);
            months.set(month, (months.get(month) ?? 0) + entry.value);
        }

        return {
            total: roundCurrency(entries.reduce((sum, entry) => sum + entry.value, 0)),
            byMonth: [...months.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, value]) => ({ month, value: roundCurrency(value) })),
            entries
        };
    },

    getDashboardSummary: async (
        timeRange: string = '1Y',
        baseCurrency: string = 'EUR',
        locale: string = 'fr-FR',
        dateFormatPattern: DateFormatPattern = 'DD/MM/YYYY',
        options: { chartMode?: ChartPriceMode } = {}
    ): Promise<DashboardSummary> => {
        // Live prices, saved without overwriting a recalculation made during the fetch
        const positions = await portfolioService.getPositions();
        const rates = await currencyService.getExchangeRates(positions.map(p => p.currency || 'EUR'), baseCurrency);
        const toBase = (amount: number, currency: string): number => currencyService.convertAmount(amount, currency, baseCurrency, rates);

        const totalValue = roundCurrency(positions.reduce((sum, p) => sum + toBase(p.marketValue, p.currency || 'EUR'), 0));
        const totalInvested = roundCurrency(positions.reduce((sum, p) => sum + toBase(p.quantity * p.avgCost, p.currency || 'EUR'), 0));
        const totalPL = roundCurrency(totalValue - totalInvested);
        const plPercent = totalInvested > 0 ? roundCurrency((totalPL / totalInvested) * 100) : 0;

        const now = new Date();
        const steps = db.getUnifiedTransactions().length > 0 ? readHoldingSteps() : legacyHoldingSteps(await transactionRepository.getAll());
        const { times, label } = curvePeriod(timeRange, now, steps[0]?.time);
        const histories = options.chartMode === 'historical' ? await closingPrices(positions, timeRange) : new Map<string, HistoricalPricePoint[]>();
        const chartData = valueCurve(steps, times, { now: now.getTime(), positions, histories, dated: datedValues(positions), toBase }).map(({ value, invested }, i) => ({
            name: formatChartDate(new Date(times[i]), label, dateFormatPattern, locale),
            value: roundCurrency(value),
            invested: roundCurrency(invested),
        }));

        return {
            totalValue,
            totalCost: totalInvested,
            totalPL,
            plPercent,
            chartData
        };
    }
};
