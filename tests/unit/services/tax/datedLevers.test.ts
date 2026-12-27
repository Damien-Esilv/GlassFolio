/** Advice that has a date (TGLA-402): what is left to use before the year ends, and what is worth waiting for. */
import { describe, expect, it } from 'vitest';
import { summarizeEarnedIncome } from '../../../../src/services/tax/engine/earnedIncome';
import { datedLevers, type LeverAccount, type LeverContext, type LeverPosition, type TaxLever } from '../../../../src/services/tax/engine/levers';
import type { TaxReport } from '../../../../src/services/tax/engine/report';
import { emptyHouseholdYear } from '../../../../src/services/tax/household/household';
import { buildFrLevers } from '../../../../src/services/tax/jurisdictions/fr/levers';
import { buildUkLevers } from '../../../../src/services/tax/jurisdictions/uk/levers';

const report = (jurisdiction: 'FR' | 'UK', summary: Record<string, number> = {}, sections: Record<string, Record<string, number>> = {}, over: object = {}): TaxReport => {
    const figures = (values: Record<string, number>) => Object.entries(values).map(([key, amount]) => ({ key, amount }));
    return {
        jurisdiction, taxYear: jurisdiction === 'FR' ? '2026' : '2026-27', currency: jurisdiction === 'FR' ? 'EUR' : 'GBP', forms: [], anomalies: [], carryforwards: [],
        sections: Object.entries(sections).map(([id, values]) => ({ id, figures: figures(values), lines: [], notes: [] })), summary: { figures: figures(summary), steps: [] }, ...over,
    } as unknown as TaxReport;
};
const fr = (over: Partial<LeverContext> = {}, base = report('FR')): TaxLever[] => buildFrLevers({ report: base, profile: { otherTaxableIncome: 40_000, fiscalShares: 1 }, today: '2026-11-20', yearOpen: true, yearEnd: '2026-12-31', positions: [], accounts: [], ...over });
const uk = (over: Partial<LeverContext> = {}, base = report('UK')): TaxLever[] => buildUkLevers({ report: base, profile: { otherTaxableIncome: 30_000 }, today: '2027-03-01', yearOpen: true, yearEnd: '2027-04-05', positions: [], accounts: [], ...over });
const position = (wrapper: string, unrealized: number, taxClass: LeverPosition['taxClass'] = 'securities'): LeverPosition => ({ symbol: 'TEST', accountId: 'a', wrapper, taxClass, value: 5_000, unrealized });
const account = (wrapper: string, openedAt: string): LeverAccount => ({ id: wrapper, wrapper, openedAt, paidInThisYear: 0, paidInTotal: 0 });
const byId = (levers: readonly TaxLever[], id: string): TaxLever | undefined => levers.find(lever => lever.id === id);

describe('a student job through the year', () => {
    const job = (amount: number, birthDate = '2006-05-01', over: Partial<LeverContext> = {}): TaxLever | undefined => byId(fr({
        household: { ...emptyHouseholdYear(), studying: true, birthDate },
        people: summarizeEarnedIncome([{ kind: 'salary', nature: 'student_job', amount, source: 'manual' }]).people,
        birthDates: { self: birthDate },
        ...over,
    }), 'frStudentExemption');

    it('says what can still be earned tax-free, until the end of the year', () => {
        const lever = job(4_000);
        expect(lever).toMatchObject({ status: 'check', detailKey: 'room', params: { earned: 4_000 }, when: { kind: 'before', date: '2026-12-31' } });
        expect(Number(lever?.params?.room)).toBeCloseTo(Number(lever?.params?.job) - 4_000, 2);
    });

    it('says what goes over the limit, with nothing left to wait for', () => {
        const lever = job(7_000);
        expect(lever).toMatchObject({ detailKey: 'reached', params: { room: 0 } });
        expect(Number(lever?.params?.over)).toBeCloseTo(7_000 - Number(lever?.params?.job), 2);
        expect(lever?.when).toBeUndefined();
    });

    it('promises nothing to someone too old, nor for a year that has ended', () => {
        expect(job(4_000, '1995-05-01')).toMatchObject({ params: { room: 0 } });
        expect(job(4_000, '1995-05-01')?.detailKey).toBeUndefined();
        expect(job(4_000, '2006-05-01', { yearOpen: false })?.when).toBeUndefined();
    });
});

describe('waiting for the new year in France', () => {
    const gains = { positions: [position('CTO', 900), position('', 300, 'crypto'), position('PEA', 5_000)] };

    it('says that a sale in January is taxed a year later, near the end of the year', () => {
        expect(byId(fr(gains), 'frSellNextYear')).toMatchObject({ status: 'check', params: { gain: 1_200, year: '2026', nextYear: '2027' }, when: { kind: 'from', date: '2027-01-01' } });
        expect(byId(fr({ ...gains, today: '2026-06-01' }), 'frSellNextYear')).toMatchObject({ status: 'info' });
        expect(byId(fr({ positions: [position('CTO', -900)] }), 'frSellNextYear')?.when).toBeUndefined();
    });

    it('says the contrary while the income is not taxed: sell before the year ends', () => {
        const levers = fr({ ...gains, profile: {} });
        expect(byId(levers, 'frSellNextYear')?.status).toBe('info');
        expect(byId(levers, 'frZeroBand')).toMatchObject({ status: 'check', when: { kind: 'before', date: '2026-12-31' } });
    });

    it('uses carried losses in their last year rather than waiting', () => {
        const base = report('FR', {}, {}, { carryforwards: [{ amount: 500, expiresAfter: '2026' }] });
        expect(byId(fr(gains, base), 'frCarriedLosses')).toMatchObject({ when: { kind: 'before', date: '2026-12-31' } });
        expect(byId(fr(gains, base), 'frSellNextYear')?.status).toBe('info');
        expect(byId(fr(gains, report('FR', {}, {}, { carryforwards: [{ amount: 500, expiresAfter: '2027' }] })), 'frCarriedLosses')?.when).toBeUndefined();
    });

    it('waits for a PEA or a life insurance contract about to mature', () => {
        expect(byId(fr({ accounts: [account('PEA', '2022-03-01')] }), 'frPeaClock')).toMatchObject({ status: 'check', when: { kind: 'from', date: '2027-03-01' } });
        expect(byId(fr({ accounts: [account('PEA', '2025-03-01')] }), 'frPeaClock')).toMatchObject({ status: 'info' });
        expect(byId(fr({ accounts: [account('ASSURANCE_VIE', '2019-06-01')] }), 'frLifeInsuranceClock')).toMatchObject({ status: 'check', when: { kind: 'from', date: '2027-06-01' } });
        expect(byId(fr({ accounts: [account('ASSURANCE_VIE', '2012-06-01')] }), 'frLifeInsuranceAllowance')).toMatchObject({ when: { kind: 'before', date: '2026-12-31' } });
    });

    it('dates the sale at a loss, the crypto threshold and the retirement payment', () => {
        const levers = fr({ positions: [position('CTO', -400), position('', 50, 'crypto')] }, report('FR', {}, { securities: { net: 1_000 } }));
        for (const id of ['frHarvestLosses', 'frCryptoThreshold', 'frOpenPer']) expect(byId(levers, id)?.when, id).toEqual({ kind: 'before', date: '2026-12-31' });
    });
});

describe('the British year', () => {
    it('dates the allowances that are lost on 5 April', () => {
        const levers = uk({ positions: [position('GIA', 800), position('GIA', -300)] }, report('UK', { ukTaxableGains: 400 }));
        for (const id of ['ukIsaAllowance', 'ukBedAndIsa', 'ukUseAnnualExempt', 'ukHarvestLosses']) expect(byId(levers, id)?.when, id).toEqual({ kind: 'before', date: '2027-04-05' });
        expect(byId(uk({ profile: { otherTaxableIncome: 110_000 } }), 'ukPensionTaper')?.when).toEqual({ kind: 'before', date: '2027-04-05' });
        // £10,000 put aside saves 45 % of it and gives £5,000 of allowance back in Scotland, 40 % elsewhere
        expect(byId(uk({ profile: { otherTaxableIncome: 110_000 }, subdivisionId: 'scotland' }), 'ukPensionTaper')?.saving).toBe(6_750);
        expect(byId(uk({ profile: { otherTaxableIncome: 110_000 }, subdivisionId: 'england' }), 'ukPensionTaper')?.saving).toBe(6_000);
    });

    it('waits for 6 April once the exempt amount is used up', () => {
        const spent = report('UK', { ukAnnualExemptUsed: 3_000 });
        const lever = byId(uk({ positions: [position('GIA', 1_000)] }, spent), 'ukSellNextYear');
        expect(lever).toMatchObject({ status: 'check', when: { kind: 'from', date: '2027-04-06' }, params: { gain: 1_000 } });
        expect(lever?.saving).toBeCloseTo(1_000 * Number(lever?.params?.rate), 2);
        expect(byId(uk({ positions: [position('GIA', 1_000)] }), 'ukSellNextYear')?.status).toBe('info');
    });

    it('says what a low earner can still earn without Income Tax', () => {
        expect(byId(uk({ profile: { otherTaxableIncome: 9_000 } }), 'ukAllowanceRoom')).toMatchObject({ status: 'check', params: { earned: 9_000, room: 3_570 }, when: { kind: 'before', date: '2027-04-05' } });
        expect(byId(uk(), 'ukAllowanceRoom')?.status).toBe('info');
        const unknown = report('UK', {}, {}, { anomalies: [{ key: 'earnedIncomeMissing', severity: 'warning', transactionIds: [] }] });
        expect(byId(uk({ profile: { otherTaxableIncome: 0 } }, unknown), 'ukAllowanceRoom')?.status).toBe('info');
    });
});

describe('datedLevers', () => {
    it('keeps what has a date and concerns the user, the nearest date first, then the largest saving', () => {
        const lever = (id: string, over: Partial<TaxLever>): TaxLever => ({ id, category: 'losses', status: 'check', ...over });
        expect(datedLevers([
            lever('later', { when: { kind: 'from', date: '2027-01-01' } }),
            lever('info', { status: 'info', when: { kind: 'before', date: '2026-12-31' } }),
            lever('undated', {}),
            lever('small', { when: { kind: 'before', date: '2026-12-31' }, saving: 10 }),
            lever('large', { when: { kind: 'before', date: '2026-12-31' }, saving: 90 }),
        ]).map(({ id }) => id)).toEqual(['large', 'small', 'later']);
    });
});
