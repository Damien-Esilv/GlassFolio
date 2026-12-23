/**
 * What the user can fix in a report, once per kind of problem (Epic E55 — TGLA-354): the rows and the assets concerned
 * are gathered under one entry, at its most serious severity.
 */
import type { FiscalConfidence } from '../../../types/types.backend';
import type { AnomalySeverity, TaxAnomaly } from './report';

/** Assets named in a sentence before it says there are others */
const MAX_NAMES = 5;
const RANK: Record<AnomalySeverity, number> = { info: 0, warning: 1, blocking: 2 };

interface AnomalyDetails {
    /** Rows to look at */
    ids?: Iterable<string>;
    /** Assets concerned, given to the text as `{{symbols}}` */
    symbols?: Iterable<string>;
    params?: TaxAnomaly['params'];
}

/** What a doubt on a figure (`tax:report.missing.<doubt>`) means for the user: key of the anomaly, and how serious it is */
export interface DoubtMeaning {
    key: string;
    severity: AnomalySeverity;
    /** The rows at hand do not tell which assets are concerned */
    unnamed?: true;
}
export type DoubtMeanings = Readonly<Record<string, DoubtMeaning>>;

/** The doubts any country can have on the coins of a journal. */
export const COIN_DOUBTS: DoubtMeanings = {
    acquisition_cost_unknown: { key: 'cryptoCostUnknown', severity: 'blocking' },
    acquisition_cost_assumed: { key: 'cryptoCostAssumed', severity: 'warning' },
    sale_price_missing: { key: 'cryptoPriceMissing', severity: 'blocking' },
    sale_price_assumed: { key: 'cryptoSalePriceAssumed', severity: 'warning' },
    crypto_history_incomplete: { key: 'cryptoHistoryIncomplete', severity: 'warning' },
};

/** A doubt nothing settles leaves a figure without a basis; any other makes it an estimate. */
export function confidenceOf(doubts: Iterable<string>, meanings: DoubtMeanings): FiscalConfidence {
    let confidence: FiscalConfidence = 'determined';
    for (const doubt of doubts) {
        if (meanings[doubt]?.severity === 'blocking') return 'insufficient_data';
        confidence = 'estimated';
    }
    return confidence;
}

interface AnomalyEntry {
    severity: AnomalySeverity;
    ids: Set<string>;
    symbols: Set<string>;
    params: NonNullable<TaxAnomaly['params']>;
}

export class AnomalyLog {
    private readonly entries = new Map<string, AnomalyEntry>();

    add(key: string, severity: AnomalySeverity, details: AnomalyDetails = {}): void {
        const entry = this.entries.get(key) ?? { severity, ids: new Set<string>(), symbols: new Set<string>(), params: {} };
        if (RANK[severity] > RANK[entry.severity]) entry.severity = severity;
        for (const id of details.ids ?? []) entry.ids.add(id);
        for (const symbol of details.symbols ?? []) if (symbol) entry.symbols.add(symbol);
        Object.assign(entry.params, details.params);
        this.entries.set(key, entry);
    }

    /** What the doubts behind a figure mean for the user; those without a meaning only show on the line. */
    addDoubts(doubts: Iterable<string>, meanings: DoubtMeanings, details: AnomalyDetails): void {
        for (const doubt of doubts) {
            const meaning = meanings[doubt];
            if (meaning) this.add(meaning.key, meaning.severity, meaning.unnamed ? { ...details, symbols: [] } : details);
        }
    }

    list(): TaxAnomaly[] {
        return [...this.entries].map(([key, { severity, ids, symbols, params }]) => {
            const names = [...symbols];
            const all = names.length > 0
                ? { ...params, symbols: names.slice(0, MAX_NAMES).join(', ') + (names.length > MAX_NAMES ? '…' : '') }
                : params;
            return { key, severity, transactionIds: [...ids], ...(Object.keys(all).length > 0 ? { params: all } : {}) };
        });
    }
}
