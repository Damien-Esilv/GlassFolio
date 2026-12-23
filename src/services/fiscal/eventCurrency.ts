import type { EnrichedTransaction } from './taxEngine';

/** Currency of a taxable event: the currency of the row's amounts, euros once converted. */
export function eventCurrency(tx: EnrichedTransaction): string {
    if (tx.fxStatus && tx.fxStatus !== 'missing') return 'EUR';
    return tx.originalCurrency || tx.instrument?.denominationCurrency || 'EUR';
}

/** `missingData` flags of a row's currency conversion: an amount without a rate cannot be declared in euros as is. */
export function fxFlags(tx: EnrichedTransaction): string[] {
    const missing = tx.fxStatus ? tx.fxStatus === 'missing' : eventCurrency(tx) !== 'EUR' && !tx.fxRate;
    if (missing) return ['fx_rate_missing'];
    return tx.fxStatus === 'estimated' ? ['fx_rate_estimated'] : [];
}
