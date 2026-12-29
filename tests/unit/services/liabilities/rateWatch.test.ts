import { describe, it, expect } from 'vitest';
import { parseEcbCsv, renegotiationAdvice, fetchEcbMortgageRate } from '../../../../src/services/liabilities/rateWatch';
import type { Liability } from '../../../../src/types/liabilities';

const loan: Liability = {
    id: 'l', ownerId: 'u', name: 'Home', kind: 'amortizing', currency: 'EUR', principal: 250000, annualRate: 4.5,
    startDate: '2024-01-15', durationMonths: 300, share: 1, events: [], createdAt: '', updatedAt: '',
};
const CSV = 'KEY,FREQ,TIME_PERIOD,OBS_VALUE,TITLE\nMIR.M.FR,M,2026-09,3.19,"House purchase, France"\nMIR.M.FR,M,2026-10,3.23,"House purchase, France"';

describe('rate watch (TGLA-037)', () => {
    it('reads the last ECB figure and refuses anything else', () => {
        expect(parseEcbCsv(CSV)).toEqual({ value: 3.23, period: '2026-10', source: 'ecb' });
        expect(parseEcbCsv('<html>error</html>')).toBeNull();
        expect(parseEcbCsv('TIME_PERIOD,OBS_VALUE\n2026-10,abc')).toBeNull();
    });

    it('returns null when the ECB is unreachable', async () => {
        expect(await fetchEcbMortgageRate(async () => { throw new Error('offline'); })).toBeNull();
        expect(await fetchEcbMortgageRate(async () => new Response(CSV, { status: 200 }))).toMatchObject({ value: 3.23 });
    });

    it('advises renegotiating a large gap early in the loan, not a small one', () => {
        const big = renegotiationAdvice(loan, { value: 3.2, period: '2026-10', source: 'ecb' }, '2026-12-05');
        expect(big.gap).toBe(1.3);
        expect(big.worthwhile).toBe(true);
        expect(big.netGain).toBe(Math.round((big.interestSaved - big.penalty - big.estimatedCosts) * 100) / 100);
        expect(renegotiationAdvice(loan, { value: 4.2, period: '2026-10', source: 'ecb' }, '2026-12-05').worthwhile).toBe(false);
        expect(renegotiationAdvice({ ...loan, principal: 60000 }, { value: 3.2, period: '2026-10', source: 'ecb' }, '2026-12-05').worthwhile).toBe(false);
    });
});
