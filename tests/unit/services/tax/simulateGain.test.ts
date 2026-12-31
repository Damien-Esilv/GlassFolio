/**
 * What one more gain would cost this year (Epic E55 — TGLA-366), on top of the user's own report: losses to use,
 * allowance left, tax band. Every expected figure is worked out by hand from the official rates.
 */
import { describe, expect, it } from 'vitest';
import type { Account, FrTaxProfile, Instrument, UkTaxProfile, UnifiedTransaction } from '../../../../src/types/types.backend';
import { getJurisdiction } from '../../../../src/services/tax/jurisdictions';
import { summarizeEarnedIncome, UNKNOWN_EARNED_INCOME } from '../../../../src/services/tax/engine/earnedIncome';
import type { GainSimulation, GainSimulationRequest } from '../../../../src/services/tax/engine/gainSimulation';
import { frReport, ukReport } from '../../helpers/taxReports';

let seq = 0;
const trade = (type: 'BUY' | 'SELL', instrumentId: string, date: string, price: number): UnifiedTransaction => ({
    id: `t${++seq}`, ownerId: 'u', accountId: 'cto', instrumentId, batchId: 'b', rowHash: `h${seq}`, sourceOrigin: 'MANUAL', isSynthetic: false, isFiscal: true, sourceMode: 'history',
    transactionDate: `${date}T12:00:00Z`, type, rawType: type, assetSymbol: instrumentId, quantity: '1', priceUnit: String(price), amountPrimary: String(type === 'BUY' ? -price : price),
    createdAt: '', updatedAt: '', version: 1,
} as UnifiedTransaction);
const input = (currency: string, transactions: UnifiedTransaction[]) => ({
    transactions,
    accounts: [{ id: 'cto', ownerId: 'u', instituteId: 'i', name: 'Broker', type: 'investment', wrapperType: currency === 'EUR' ? 'CTO' : 'GIA', defaultCurrency: currency } as Account],
    institutes: [],
    instruments: (['ACME', 'BTC'] as const).map(id => ({ id, name: id, type: id === 'BTC' ? 'crypto' : 'stock', marketIdentifier: { symbol: id }, denominationCurrency: currency } as Instrument)),
    cryptoPriceAt: () => 200,
});

function france(request: GainSimulationRequest, { taxYear = '2025', income, transactions = [], profile = {} }: { taxYear?: string; income?: number; transactions?: UnifiedTransaction[]; profile?: Partial<FrTaxProfile> } = {}): GainSimulation {
    const module = getJurisdiction('FR');
    const full = { ...module.profile.defaults, ...profile };
    const earnedIncome = income === undefined ? UNKNOWN_EARNED_INCOME : summarizeEarnedIncome([{ kind: 'other', amount: income, source: 'manual' }]);
    return module.simulateGain(frReport(input('EUR', transactions), { taxYear, profile: full, earnedIncome }), full, request);
}
function unitedKingdom(request: GainSimulationRequest, { taxYear = '2025-26', income = 0, transactions = [], profile = {} }: { taxYear?: string; income?: number; transactions?: UnifiedTransaction[]; profile?: Partial<UkTaxProfile> } = {}): GainSimulation {
    const module = getJurisdiction('UK');
    const full = { ...module.profile.defaults, ...profile };
    const earnedIncome = summarizeEarnedIncome([{ kind: 'salary', amount: income, source: 'manual' }]);
    return module.simulateGain(ukReport(input('GBP', transactions), { taxYear, profile: full, earnedIncome }), full, request);
}

describe('one more gain in France', () => {
    it('is taxed at the flat rate of the year', () => {
        expect(france({ gain: 1000, asset: 'securities' })).toEqual({ tax: 314, taxableGain: 1000, detail: { option: 'PFU', incomeTax: 128, socialContributions: 186 } });
        expect(france({ gain: 1000, asset: 'securities' }, { taxYear: '2024' })).toMatchObject({ tax: 300, detail: { incomeTax: 128, socialContributions: 172 } });
    });

    it('uses the losses of the year and of earlier years first', () => {
        const losing = [trade('BUY', 'ACME', '2025-01-10', 1000), trade('SELL', 'ACME', '2025-03-10', 600)];
        expect(france({ gain: 1000, asset: 'securities' }, { transactions: losing })).toMatchObject({ taxableGain: 600, tax: 188.4 });
        expect(france({ gain: 1000, asset: 'securities' }, { profile: { lossCarryforwards: { 2023: 700 }, lossCarryforwardsAsOf: '2024' } })).toMatchObject({ taxableGain: 300, tax: 94.2 });
    });

    it('follows the progressive scale when it is chosen, and gives the cost of the other option when the income is known', () => {
        // 30 % band: 1,000 − 6.8 % deductible CSG = 932 → 279.60, plus 186 of social contributions
        expect(france({ gain: 1000, asset: 'securities' }, { income: 50_000, profile: { hasOpted2OP: true } })).toMatchObject({ tax: 465.6, detail: { option: 'BAREME', taxWithOtherOption: 314 } });
        expect(france({ gain: 1000, asset: 'securities' }, { income: 50_000 })).toMatchObject({ tax: 314, detail: { option: 'PFU', taxWithOtherOption: 465.6 } });
        expect(france({ gain: 1000, asset: 'securities' }).detail).not.toHaveProperty('taxWithOtherOption');
    });

    it('leaves crypto sales of a small year exempt, and taxes the whole year once the threshold is passed', () => {
        expect(france({ gain: 100, asset: 'crypto', proceeds: 300 })).toMatchObject({ tax: 0, taxableGain: 0, detail: { belowYearThreshold: true, yearThreshold: 305 } });
        expect(france({ gain: 1000, asset: 'crypto' })).toMatchObject({ tax: 314, taxableGain: 1000, detail: { belowYearThreshold: false } });
        // 200 sold for a gain of 100 earlier in the year, exempt so far: the new sale makes both taxable
        const small = [trade('BUY', 'BTC', '2025-01-10', 100), { ...trade('SELL', 'BTC', '2025-03-10', 200) }];
        const priced = france({ gain: 500, asset: 'crypto', proceeds: 900 }, { transactions: small });
        expect(priced.taxableGain).toBe(600);
        expect(priced.tax).toBe(188.4);
    });
});

describe('one more gain in the United Kingdom', () => {
    it('uses the annual exempt amount, then the basic rate band left by the income', () => {
        expect(unitedKingdom({ gain: 2500, asset: 'securities' })).toEqual({ tax: 0, taxableGain: 0, detail: { annualExemptUsed: 2500, lossesUsed: 0, atBasicRate: 0, atHigherRate: 0 } });
        // £40,000 of salary leaves £10,270 of the basic band
        expect(unitedKingdom({ gain: 5000, asset: 'securities' }, { income: 40_000 })).toMatchObject({ tax: 360, taxableGain: 2000, detail: { annualExemptUsed: 3000, atBasicRate: 2000 } });
        expect(unitedKingdom({ gain: 20_000, asset: 'crypto' }, { income: 40_000 })).toMatchObject({ tax: 3463.8, detail: { atBasicRate: 10_270, atHigherRate: 6730 } });
    });

    it('counts what the year already used', () => {
        const won = [trade('BUY', 'ACME', '2025-05-10', 1000), trade('SELL', 'ACME', '2025-09-10', 3500)];
        expect(unitedKingdom({ gain: 1000, asset: 'securities' }, { transactions: won, income: 40_000 })).toMatchObject({ taxableGain: 500, tax: 90, detail: { annualExemptUsed: 500 } });
        expect(unitedKingdom({ gain: 5000, asset: 'securities' }, { income: 40_000, profile: { capitalLossesBroughtForward: 1500 } })).toMatchObject({ taxableGain: 500, tax: 90, detail: { lossesUsed: 1500 } });
    });

    it('taxes a sale of 2024–25 at the rate of its day', () => {
        expect(unitedKingdom({ gain: 5000, asset: 'securities', date: '2024-05-01' }, { taxYear: '2024-25', income: 20_000 })).toMatchObject({ tax: 200 });
        expect(unitedKingdom({ gain: 5000, asset: 'securities', date: '2024-12-01' }, { taxYear: '2024-25', income: 20_000 })).toMatchObject({ tax: 360 });
    });
});
