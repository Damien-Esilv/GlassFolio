/** What the user can fix, once per kind of problem (TGLA-354). */
import { describe, expect, it } from 'vitest';
import { AnomalyLog } from '../../../../../src/services/tax/engine/anomalies';

describe('AnomalyLog', () => {
    it('keeps one anomaly per key: every row and asset concerned, the most serious severity', () => {
        const log = new AnomalyLog();
        log.add('acquisitionCostUnknown', 'warning', { ids: ['a', 'b'], symbols: ['ETH'] });
        log.add('withdrawalUnmatched', 'info', { ids: ['c'] });
        log.add('acquisitionCostUnknown', 'blocking', { ids: ['b', 'd'], symbols: ['BTC', 'ETH', ''] });
        log.add('ratesCarriedOver', 'info', { params: { year: '2025' } });
        expect(log.list()).toEqual([
            { key: 'acquisitionCostUnknown', severity: 'blocking', transactionIds: ['a', 'b', 'd'], params: { symbols: 'ETH, BTC' } },
            { key: 'withdrawalUnmatched', severity: 'info', transactionIds: ['c'] },
            { key: 'ratesCarriedOver', severity: 'info', transactionIds: [], params: { year: '2025' } },
        ]);
    });

    it('names the first assets of a long list', () => {
        const log = new AnomalyLog();
        log.add('cryptoPriceMissing', 'blocking', { symbols: ['A', 'B', 'C', 'D', 'E', 'F', 'G'] });
        expect(log.list()[0].params?.symbols).toBe('A, B, C, D, E…');
    });
});
