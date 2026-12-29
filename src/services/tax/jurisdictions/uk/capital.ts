/**
 * Disposals of the year in the UK report (Epic E55 — TGLA-356): each one with what it cost under the share
 * identification rules, the rules of personal possessions, what is not certain and what the user can do about it.
 * Fees paid in coins are disposals too: a wallet makes hundreds of tiny ones, so they are gathered by coin. Pure.
 *
 * - Personal possessions (chattels): the £6,000 rule with marginal relief; cars, wasting assets such as watches and
 *   UK legal-tender coins (Sovereigns, Britannias) are exempt.
 */
import type { CollectibleDetails, PreciousMetalDetails } from '../../../../types';
import type { FiscalConfidence } from '../../../../types/types.backend';
import { COIN_DOUBTS, confidenceOf, type AnomalyLog, type DoubtMeanings } from '../../engine/anomalies';
import { rewardLines } from '../../engine/cryptoRewards';
import type { MissingPrice } from '../../engine/cryptoRows';
import { round2, roundQuantity, sortMissingPrices, type CalcStep, type MatchingRule, type TaxLine } from '../../engine/report';
import { taxClassOf, type EnrichedTransaction } from '../../engine/transactions';
import type { UkRegistryEntry } from '../../registry/schema';
import { isCoin, readUkMovements, type MovementSource, type ReadingOptions } from './movements';
import { matchDisposals, type MatchedDisposal } from './shareMatching';
import { ratioOf } from './taxBands';

/** What kind of gain a disposal makes, for the SA108 section it goes in. */
export type CapitalKind = 'listed' | 'unlisted' | 'crypto' | 'chattel' | 'property';

export type CapitalLine = TaxLine & { capitalKind: CapitalKind };

export interface UkCapital {
    lines: CapitalLine[];
    /** Coins received as rewards over the year: an income */
    rewards: TaxLine[];
    /** Prices nobody gives, that a figure of the year needs */
    missingPrices: MissingPrice[];
}

export interface UkCapitalOptions extends ReadingOptions {
    chattels: UkRegistryEntry['params']['chattels'];
    /** Day the rates change within the year, when they do: disposals before and after are never gathered */
    rateChange: string | null;
    anomalies: AnomalyLog;
}

export const symbolOf = (tx: EnrichedTransaction): string => tx.assetSymbol || tx.instrument?.marketIdentifier.symbol || '';
export const nameOf = (tx: EnrichedTransaction): string => tx.instrument?.name || tx.label || symbolOf(tx);

/** A British company or fund: by its ISIN, or by its listing when it has none */
export function isBritish(tx: EnrichedTransaction): boolean {
    const isin = tx.instrument?.marketIdentifier.isin?.toUpperCase();
    return isin ? isin.startsWith('GB') : symbolOf(tx).toUpperCase().endsWith('.L');
}

export function capitalKindOf(tx: EnrichedTransaction): CapitalKind | null {
    const taxClass = taxClassOf(tx.instrument);
    if (taxClass === 'cash') return null;
    if (taxClass === 'crypto') return 'crypto';
    if (taxClass === 'movable') return 'chattel';
    if (taxClass === 'realEstate') return 'property';
    return tx.instrument?.type === 'private_equity' ? 'unlisted' : 'listed';
}

const FX_DOUBTS: DoubtMeanings = {
    fx_rate_missing: { key: 'fxRateMissing', severity: 'blocking' },
    fx_rate_estimated: { key: 'fxRateEstimated', severity: 'info' },
};
/** What the doubts of the report mean: for coins, a price can be found or typed; for the rest, an operation must be completed */
const ASSET_MEANINGS: DoubtMeanings = {
    ...FX_DOUBTS,
    cost_unknown: { key: 'acquisitionCostUnknown', severity: 'blocking' },
    swap_value_missing: { key: 'acquisitionCostUnknown', severity: 'blocking' },
    crypto_history_incomplete: COIN_DOUBTS.crypto_history_incomplete,
};
const COIN_MEANINGS: DoubtMeanings = {
    ...FX_DOUBTS,
    ...COIN_DOUBTS,
    swap_value_missing: COIN_DOUBTS.sale_price_missing,
    reward_price_missing: COIN_DOUBTS.sale_price_missing,
};
export const meaningsOf = (tx: EnrichedTransaction): DoubtMeanings => (isCoin(tx) ? COIN_MEANINGS : ASSET_MEANINGS);

/** Chattels never taxed: private cars (s. 263), wasting assets such as watches (s. 45), UK coins that are legal tender (s. 21). */
const UK_LEGAL_TENDER_PRODUCTS = /^(sovereign|half_sovereign|britannia_)/;

function chattelExemption(tx: EnrichedTransaction): 'privateCar' | 'wastingAsset' | 'legalTenderCoin' | null {
    const instrument = tx.instrument;
    if (instrument?.type === 'vehicle') return 'privateCar';
    const details = instrument?.details;
    if (details?.kind === 'collectible' && (details as CollectibleDetails).category === 'watch') return 'wastingAsset';
    if (details?.kind === 'precious_metal' && UK_LEGAL_TENDER_PRODUCTS.test((details as PreciousMetalDetails).productId ?? '')) return 'legalTenderCoin';
    return null;
}

/** What the rules of an asset make of the gain of a disposal */
interface Outcome {
    result: number;
    kind: 'disposal' | 'exempt';
    noteKey?: string;
    steps: CalcStep[];
}

/** The £6,000 rule, object by object (a coin, a bar, a painting): exemption, marginal relief, restricted loss (s. 262). */
function chattelOutcome(disposal: MatchedDisposal, rules: UkRegistryEntry['params']['chattels']): Outcome {
    const units = disposal.quantity >= 1 ? Math.round(disposal.quantity) : 1;
    const proceeds = disposal.proceeds / units;
    const cost = (disposal.cost + disposal.fees) / units;
    const gain = proceeds - cost;
    const threshold = rules.exemption.value;
    const outcome = (perUnit: number, noteKey?: string): Outcome => ({
        result: perUnit * units,
        kind: noteKey === 'chattelExempt' ? 'exempt' : 'disposal',
        noteKey,
        steps: noteKey ? [{ key: noteKey, params: { units, proceeds: round2(proceeds), threshold } }] : [],
    });
    if (gain < 0) return proceeds < threshold ? outcome(-Math.max(0, cost - threshold), 'chattelLossRestricted') : outcome(gain);
    if (proceeds <= threshold) return outcome(0, 'chattelExempt');
    const cap = ratioOf(rules.marginalReliefFactor) * (proceeds - threshold);
    return cap < gain ? outcome(cap, 'chattelMarginalRelief') : outcome(gain);
}

function outcomeOf(tx: EnrichedTransaction, disposal: MatchedDisposal, rules: UkRegistryEntry['params']['chattels']): Outcome {
    const kind = capitalKindOf(tx);
    if (kind === 'chattel') {
        const exemption = chattelExemption(tx);
        return exemption ? { result: 0, kind: 'exempt', noteKey: exemption, steps: [] } : chattelOutcome(disposal, rules);
    }
    return { result: gainOf(disposal), kind: 'disposal', noteKey: kind === 'property' ? 'ukProperty' : undefined, steps: [] };
}

const gainOf = (disposal: MatchedDisposal): number => disposal.proceeds - disposal.fees - disposal.cost;

const resultStep = ({ proceeds, fees, cost, result }: { proceeds: number; fees: number; cost: number; result: number }): CalcStep =>
    ({ key: 'disposalResult', params: { proceeds: round2(proceeds), fees: round2(fees), cost: round2(cost), result: round2(result) } });

const MATCH_STEPS: Readonly<Record<MatchingRule, string>> = {
    sameDay: 'matchSameDay', bedAndBreakfast: 'matchBedAndBreakfast', section104: 'matchSection104', unmatched: 'matchUnmatched',
};

/** One disposal day of an asset. */
function disposalLine(pool: string, disposal: MatchedDisposal, sources: readonly MovementSource[], doubts: readonly string[], confidence: FiscalConfidence, outcome: Outcome): CapitalLine {
    const { tx } = sources[0];
    const capitalKind = capitalKindOf(tx) ?? 'listed';
    return {
        id: `uk-${pool}-${disposal.date}`,
        transactionIds: disposal.movementIds,
        date: disposal.date,
        symbol: symbolOf(tx),
        name: nameOf(tx),
        accountId: tx.accountId,
        kind: outcome.kind,
        ...((capitalKind === 'listed' || capitalKind === 'unlisted') && !isBritish(tx) ? { foreign: true } : {}),
        proceeds: round2(disposal.proceeds),
        cost: round2(disposal.cost),
        fees: round2(disposal.fees),
        result: round2(outcome.result),
        quantity: roundQuantity(disposal.quantity),
        matches: disposal.matches,
        confidence: capitalKind === 'property' ? 'complex' : confidence,
        steps: [
            ...sources.flatMap(source => source.market ?? []).map(({ symbol, quantity, value }) => ({ key: 'marketValue', params: { quantity: roundQuantity(quantity), symbol, value: round2(value) } })),
            ...disposal.matches.map(match => ({ key: MATCH_STEPS[match.rule], params: { quantity: roundQuantity(match.quantity), cost: round2(match.cost), ...(match.acquiredOn ? { date: match.acquiredOn } : {}) } })),
            ...outcome.steps,
            resultStep({ ...disposal, result: outcome.result }),
        ],
        missing: [...doubts],
        legalRef: capitalKind === 'chattel' ? 'TCGA 1992, s. 262' : 'TCGA 1992, ss. 104–106A',
        ...(outcome.noteKey ? { noteKey: outcome.noteKey } : {}),
        capitalKind,
    };
}

/** Disposals made of fees only, being gathered: exact amounts, rounded once added up */
interface FeeGroup {
    id: string;
    tx: EnrichedTransaction;
    disposals: MatchedDisposal[];
    doubts: Set<string>;
}

function feeLine({ id, tx, disposals, doubts }: FeeGroup): CapitalLine {
    const sum = (pick: (disposal: MatchedDisposal) => number): number => disposals.reduce((total, disposal) => total + pick(disposal), 0);
    const amounts = { proceeds: sum(disposal => disposal.proceeds), fees: 0, cost: sum(disposal => disposal.cost), result: sum(gainOf) };
    const quantity = roundQuantity(sum(disposal => disposal.quantity));
    return {
        id,
        transactionIds: disposals.flatMap(disposal => disposal.movementIds),
        date: disposals[disposals.length - 1].date,
        symbol: symbolOf(tx),
        name: nameOf(tx),
        kind: 'disposal',
        proceeds: round2(amounts.proceeds),
        cost: round2(amounts.cost),
        fees: 0,
        result: round2(amounts.result),
        quantity,
        count: disposals.length,
        confidence: confidenceOf(doubts, meaningsOf(tx)),
        steps: [{ key: 'networkFees', params: { count: disposals.length, quantity, symbol: symbolOf(tx) } }, resultStep(amounts)],
        missing: [...doubts],
        legalRef: 'HMRC Cryptoassets Manual CRYPTO22280',
        noteKey: 'ukNetworkFees',
        capitalKind: 'crypto',
    };
}

/** The capital side of the year, from the rows of the taxable accounts. */
export function ukCapital(rows: readonly EnrichedTransaction[], options: UkCapitalOptions): UkCapital {
    const { inYear, windowDays, chattels, rateChange, anomalies } = options;
    const journal = readUkMovements(rows, options);
    const lines: CapitalLine[] = [];
    const feeGroups = new Map<string, FeeGroup>();
    const wanted = new Map<string, MissingPrice>();
    const explain = ({ tx, doubts, wanted: prices }: MovementSource): void => {
        anomalies.addDoubts(doubts, meaningsOf(tx), { ids: [tx.id], symbols: [symbolOf(tx)] });
        for (const price of prices ?? []) wanted.set(`${price.symbol}|${price.day}`, price);
    };
    const sourcesOf = (ids: readonly string[]): MovementSource[] =>
        ids.map(id => journal.sources.get(id)).filter((source): source is MovementSource => source !== undefined);

    for (const [pool, movements] of journal.byPool) {
        for (const disposal of matchDisposals(movements, windowDays).disposals) {
            if (!inYear(disposal.date)) continue;
            const sources = sourcesOf(disposal.movementIds);
            const { tx } = sources[0];
            // What an object always exempt cost changes nothing
            const known = capitalKindOf(tx) === 'chattel' && chattelExemption(tx) !== null;
            const behind = known ? [] : [...sources, ...sourcesOf(disposal.doubtful)];
            behind.forEach(explain);
            const doubts = new Set(behind.flatMap(source => source.doubts));
            const short = disposal.shortfall > 0 && !known;
            if (short) anomalies.add('disposalExceedsHoldings', 'blocking', { ids: disposal.movementIds, symbols: [symbolOf(tx)] });

            if (sources.every(source => source.fee) && !short) {
                const id = `uk-fees-${pool}-${rateChange && disposal.date < rateChange ? 'before' : 'after'}-${gainOf(disposal) < 0 ? 'loss' : 'gain'}`;
                const group = feeGroups.get(id) ?? { id, tx, disposals: [], doubts: new Set<string>() };
                group.disposals.push(disposal);
                doubts.forEach(doubt => group.doubts.add(doubt));
                feeGroups.set(id, group);
                continue;
            }
            const confidence = short ? 'insufficient_data' : confidenceOf(doubts, meaningsOf(tx));
            lines.push(disposalLine(pool, disposal, sources, [...doubts, ...(short ? ['holdings_shortfall'] : [])], confidence, outcomeOf(tx, disposal, chattels)));
        }
    }
    lines.push(...[...feeGroups.values()].map(feeLine));
    lines.sort((a, b) => a.date.localeCompare(b.date) || a.symbol.localeCompare(b.symbol));

    sourcesOf(journal.rewards.map(receipt => receipt.tx.id)).forEach(explain);
    const rewards = rewardLines(journal.rewards, tx => (tx.subType === 'AIRDROP' ? 'ukAirdrop' : 'ukMiscIncome'), doubts => confidenceOf(doubts, COIN_MEANINGS));

    const tell = (key: string, found: readonly EnrichedTransaction[]): void => {
        if (found.length > 0) anomalies.add(key, 'info', { ids: found.map(tx => tx.id), symbols: found.map(symbolOf) });
    };
    tell('ukWithdrawalUnmatched', journal.unmatchedWithdrawals);
    tell('ukPlacementNeutral', journal.placements);
    tell('ukNetworkFeesUnpriced', journal.unpricedFees);
    return { lines, rewards, missingPrices: sortMissingPrices([...wanted.values()]) };
}
