/**
 * The UK report from a whole journal (TGLA-356), 2025–26: shares in a GIA, a sale inside an ISA, UK and foreign
 * dividends, a crypto swap, staking, a Sovereign and a painting. Every expected figure is worked out by hand.
 */
import { describe, expect, it } from 'vitest';
import type { Account, Institute, Instrument, UkTaxProfile, UnifiedTransaction, WrapperType } from '../../../../../src/types/types.backend';
import { computeUkReport } from '../../../../../src/services/tax/jurisdictions/uk/compute';
import { summarizeEarnedIncome, UNKNOWN_EARNED_INCOME } from '../../../../../src/services/tax/engine/earnedIncome';

const STAMP = '2024-01-01T00:00:00Z';

const account = (id: string, wrapperType: WrapperType): Account => ({
    id, ownerId: 'u', instituteId: 'broker', name: id, type: 'investment', defaultCurrency: 'GBP', isActive: true, wrapperType, createdAt: STAMP, updatedAt: STAMP,
} as Account);

const instrument = (id: string, type: Instrument['type'], extra: Partial<Instrument> = {}): Instrument => ({
    id, ownerId: 'u', name: id, type, marketIdentifier: { symbol: id }, isMarketReady: true, denominationCurrency: 'GBP', createdAt: STAMP, updatedAt: STAMP, ...extra,
} as Instrument);

let seq = 0;
const tx = (accountId: string, instrumentId: string, type: UnifiedTransaction['type'], date: string, fields: Partial<UnifiedTransaction>): UnifiedTransaction => ({
    id: `t${++seq}`, ownerId: 'u', accountId, instrumentId, batchId: 'b', rowHash: `h${seq}`, sourceOrigin: 'MANUAL', isSynthetic: false, isFiscal: true,
    sourceMode: 'history', transactionDate: `${date}T12:00:00Z`, type, rawType: type, assetSymbol: instrumentId, createdAt: STAMP, updatedAt: STAMP, version: 1,
    ...fields,
} as UnifiedTransaction);

const institutes: Institute[] = [{ id: 'broker', ownerId: 'u', name: 'Broker', type: 'broker', isCustom: true, country: 'GB', createdAt: STAMP, updatedAt: STAMP }];
const accounts = [account('gia', 'GIA'), account('isa', 'ISA'), account('exchange', 'OTHER'), account('home', 'OTHER')];
const instruments = [
    instrument('VOD', 'stock', { marketIdentifier: { symbol: 'VOD', isin: 'GB00BH4HKS39' } }),
    instrument('VWRL', 'etf', { marketIdentifier: { symbol: 'VWRL', isin: 'IE00B3RBWM25' } }),
    instrument('BTC', 'crypto'),
    instrument('ETH', 'crypto'),
    instrument('SOV', 'precious_metal', { details: { kind: 'precious_metal', metal: 'gold', form: 'coin', productId: 'sovereign', fineness: 916.7, fineWeightGrams: 7.3224 } }),
    instrument('PAINTING', 'collectible', { details: { kind: 'collectible', category: 'art' } }),
];

const transactions: UnifiedTransaction[] = [
    tx('gia', 'VOD', 'BUY', '2025-05-01', { quantity: '1000', priceUnit: '1', amountPrimary: '-1000', feeAmount: '10' }),
    tx('gia', 'VOD', 'SELL', '2025-09-01', { quantity: '400', priceUnit: '1.5', amountPrimary: '600', feeAmount: '5' }),
    tx('isa', 'VWRL', 'BUY', '2025-04-20', { quantity: '10', priceUnit: '90', amountPrimary: '-900' }),
    tx('isa', 'VWRL', 'SELL', '2025-10-01', { quantity: '10', priceUnit: '100', amountPrimary: '1000' }),
    tx('gia', 'VOD', 'INCOME', '2025-11-01', { subType: 'DIVIDEND', amountPrimary: '300' }),
    tx('gia', 'VWRL', 'INCOME', '2025-12-01', { subType: 'DIVIDEND', amountPrimary: '150' }),
    tx('exchange', 'BTC', 'BUY', '2025-04-10', { quantity: '1', priceUnit: '20000', amountPrimary: '-20000' }),
    tx('exchange', 'BTC', 'SWAP', '2025-06-01', { quantity: '-0.5', priceUnit: '30000', amountPrimary: '-15000' }),
    tx('exchange', 'ETH', 'SWAP', '2025-06-01', { quantity: '5', priceUnit: '3000', amountPrimary: '15000' }),
    tx('exchange', 'ETH', 'INCOME', '2025-07-01', { subType: 'STAKING_REWARD', quantity: '0.1', priceUnit: '2000', amountPrimary: '200' }),
    tx('home', 'SOV', 'BUY', '2024-02-01', { quantity: '1', priceUnit: '400', amountPrimary: '-400' }),
    tx('home', 'SOV', 'SELL', '2025-08-01', { quantity: '1', priceUnit: '500', amountPrimary: '500' }),
    tx('home', 'PAINTING', 'BUY', '2024-01-01', { quantity: '1', priceUnit: '5000', amountPrimary: '-5000' }),
    tx('home', 'PAINTING', 'SELL', '2026-01-15', { quantity: '1', priceUnit: '7000', amountPrimary: '7000' }),
];

const report = computeUkReport({ transactions, accounts, institutes, instruments }, { taxYear: '2025-26', profile: { otherTaxableIncome: 40000, capitalLossesBroughtForward: 0 }, nation: 'england' });
const section = (id: string) => report.sections.find(s => s.id === id);
const box = (formId: string, boxId: string) => report.forms.find(f => f.formId === formId)?.boxes.find(b => b.boxId === boxId)?.amount;

describe('computeUkReport (2025–26)', () => {
    it('matches the GIA sale against its Section 104 pool', () => {
        const [line] = section('securities')!.lines;
        // 400 of 1,000 bought for £1,010: £404. £600 − £5 fees − £404 = £191
        expect(line).toMatchObject({ symbol: 'VOD', proceeds: 600, fees: 5, cost: 404, result: 191, confidence: 'determined' });
        expect(box('SA108', '23')).toBe(1);
        expect(box('SA108', '24')).toBe(600);
        expect(box('SA108', '25')).toBe(409);
        expect(box('SA108', '26')).toBe(191);
    });

    it('taxes a crypto-to-crypto swap and keeps the ISA sale apart', () => {
        const [line] = section('crypto')!.lines;
        // Half of the bitcoin bought for £20,000, exchanged for ether worth £15,000: £5,000 gain
        expect(line).toMatchObject({ symbol: 'BTC', proceeds: 15000, cost: 10000, result: 5000 });
        expect(box('SA108', '13.2')).toBe(15000);
        expect(section('wrappers')!.lines).toEqual([expect.objectContaining({ symbol: 'VWRL', kind: 'exempt', proceeds: 1000, noteKey: 'ukWrapperISA' })]);
    });

    it('applies the chattel rules: a Sovereign is exempt, the painting gets marginal relief', () => {
        const lines = section('chattels')!.lines;
        expect(lines.find(line => line.symbol === 'SOV')).toMatchObject({ kind: 'exempt', noteKey: 'legalTenderCoin', result: 0 });
        // £7,000 − £5,000 = £2,000, capped at 5/3 × (£7,000 − £6,000) = £1,666.67
        expect(lines.find(line => line.symbol === 'PAINTING')).toMatchObject({ result: 1666.67, noteKey: 'chattelMarginalRelief' });
        expect(box('SA108', '14')).toBe(1);
        expect(box('SA108', '17')).toBe(1666.67);
    });

    it('asks nothing about what an exempt object cost', () => {
        const sold = computeUkReport({
            transactions: [tx('home', 'SOV', 'DEPOSIT', '2024-02-01', { quantity: '1', amountPrimary: '0' }), tx('home', 'SOV', 'SELL', '2025-08-01', { quantity: '2', priceUnit: '500', amountPrimary: '1000' })],
            accounts, institutes, instruments,
        }, { taxYear: '2025-26', profile: { otherTaxableIncome: 40000, capitalLossesBroughtForward: 0 }, nation: 'england' });
        expect(sold.sections.find(s => s.id === 'chattels')!.lines).toEqual([expect.objectContaining({ kind: 'exempt', noteKey: 'legalTenderCoin', result: 0, confidence: 'determined', missing: [] })]);
        expect(sold.anomalies).toEqual([]);
    });

    it('reads a split as a change in the number of shares, with nothing to check', () => {
        const divided = computeUkReport({
            transactions: [
                tx('gia', 'VOD', 'BUY', '2025-05-01', { quantity: '100', priceUnit: '3', amountPrimary: '-300' }),
                tx('gia', 'VOD', 'BALANCE_ADJUSTMENT', '2025-06-02', { subType: 'SPLIT', isFiscal: false, quantity: '200', amountPrimary: '0', metadata: { reconciliationType: 'increase', costDelta: 0 } }),
                tx('gia', 'VOD', 'SELL', '2025-09-01', { quantity: '150', priceUnit: '1.2', amountPrimary: '180' }),
            ],
            accounts, institutes, instruments,
        }, { taxYear: '2025-26', profile: { otherTaxableIncome: 40000, capitalLossesBroughtForward: 0 }, nation: 'england' });
        expect(divided.sections.find(s => s.id === 'securities')!.lines).toEqual([expect.objectContaining({ proceeds: 180, cost: 150, result: 30, confidence: 'determined', missing: [] })]);
        expect(divided.anomalies).toEqual([]);
    });

    it('takes the tax withheld from the line the broker wrote it on', () => {
        const dividend = tx('gia', 'VWRL', 'INCOME', '2025-12-01', { subType: 'DIVIDEND', amountPrimary: '150' });
        const withheld = tx('gia', 'VWRL', 'EXPENSE', '2025-12-01', { subType: 'WITHHOLDING_TAX', amountPrimary: '-22.5' });
        const taxed = computeUkReport({ transactions: [dividend, withheld], accounts, institutes, instruments }, { taxYear: '2025-26', profile: { otherTaxableIncome: 40000, capitalLossesBroughtForward: 0 }, nation: 'england' });
        expect(taxed.sections[0].lines).toEqual([expect.objectContaining({ proceeds: 150, tax: 22.5 })]);
        expect(taxed.sections[0].figures).toContainEqual({ key: 'withholdingTax', amount: 22.5 });
    });

    it('says which income could not be converted', () => {
        const dividend = tx('gia', 'VWRL', 'INCOME', '2025-12-01', { subType: 'DIVIDEND', amountPrimary: '150', originalCurrency: 'USD' });
        const converted = computeUkReport({ transactions: [dividend], accounts, institutes, instruments }, { taxYear: '2025-26', profile: { otherTaxableIncome: 40000, capitalLossesBroughtForward: 0 }, nation: 'england' });
        expect(converted.sections[0].lines[0]).toMatchObject({ confidence: 'insufficient_data', missing: ['fx_rate_missing'] });
        expect(converted.anomalies).toEqual([{ key: 'fxRateMissing', severity: 'blocking', transactionIds: [dividend.id], params: { symbols: 'VWRL' } }]);
    });

    it('puts UK and foreign dividends in their SA100 boxes', () => {
        expect(box('SA100', '4')).toBe(300);
        // An Irish-domiciled ETF pays foreign dividends; up to £500 they stay on the main return
        expect(box('SA100', '6')).toBe(150);
        expect(report.forms.some(form => form.formId === 'SA106')).toBe(false);
    });

    it('works out the tax of the year', () => {
        // Income: £40,000 − £12,570 = £27,430; the £200 of staking is within the £1,000 trading allowance. Dividends £450, all in the £500 allowance.
        // Band left: £37,700 − (£27,430 + £450) = £9,820.
        // Gains £191 + £5,000 + £1,666.67 = £6,857.67, less £3,000: £3,857.67 at 18 % = £694.38
        const figure = (key: string) => report.summary.figures.find(f => f.key === key)?.amount;
        expect(figure('ukTaxableGains')).toBe(3857.67);
        expect(figure('ukCgt')).toBe(694.38);
        expect(figure('ukMiscIncomeTax')).toBe(0);
        expect(figure('ukDividendTax')).toBe(0);
        expect(report.headline.estimatedTax).toBe(694.38);
        // Nothing to report in box 17 either
        expect(box('SA100', '17')).toBeUndefined();
        expect(report.anomalies.filter(a => a.severity === 'blocking')).toEqual([]);
        expect(report.currency).toBe('GBP');
        expect(report.period).toEqual({ start: '2025-04-06', end: '2026-04-05' });
    });
});

describe('crowdfunding loans (TGLA-356)', () => {
    it('reports what a crowdfunding loan pays as interest, even when it was entered as a dividend', () => {
        const loan = instrument('LOAN', 'other', { details: { kind: 'private_equity', vehicle: 'crowdfunding_loan' } as Instrument['details'] });
        const result = computeUkReport({
            transactions: [tx('gia', 'LOAN', 'INCOME', '2025-09-01', { subType: 'DIVIDEND', amountPrimary: '80' })],
            accounts, institutes, instruments: [...instruments, loan],
        }, { taxYear: '2025-26', profile: { otherTaxableIncome: 40000, capitalLossesBroughtForward: 0 }, nation: 'england' });
        const figures = result.sections.find(s => s.id === 'income')!.figures;
        expect(figures.find(f => f.key === 'ukInterest')?.amount).toBe(80);
        expect(figures.find(f => f.key === 'ukDividends')).toBeUndefined();
    });
});

describe('earned income of the year (TGLA-374)', () => {
    const options = { taxYear: '2025-26', profile: { otherTaxableIncome: 40000, capitalLossesBroughtForward: 0 }, nation: 'england' as const };

    it('uses the lines of the year instead of the profile figure', () => {
        const result = computeUkReport({ transactions, accounts, institutes, instruments }, { ...options, earnedIncome: summarizeEarnedIncome([{ kind: 'salary', amount: 35000, source: 'payslip' }, { kind: 'pension', amount: 5000, source: 'manual' }]) });
        expect(result.summary.figures.find(f => f.key === 'earnedTaxable')?.amount).toBe(40000);
        // Same income as the profile figure: the same tax
        expect(result.headline.estimatedTax).toBe(report.headline.estimatedTax);
    });

    it('says the income is missing instead of assuming none', () => {
        const result = computeUkReport({ transactions, accounts, institutes, instruments }, { ...options, earnedIncome: UNKNOWN_EARNED_INCOME });
        expect(result.anomalies.find(a => a.key === 'earnedIncomeMissing')?.severity).toBe('warning');
        expect(result.summary.figures.find(f => f.key === 'earnedTaxable')).toBeUndefined();
    });
});


describe('where the taxpayer lives (E63)', () => {
    const profile = { otherTaxableIncome: 40_000, capitalLossesBroughtForward: 0 };
    const dividend = (instrumentId: string, date: string, amount: string) => tx('gia', instrumentId, 'INCOME', date, { subType: 'DIVIDEND', amountPrimary: amount });
    const staking = (date: string, value: number) => tx('exchange', 'ETH', 'INCOME', date, { subType: 'STAKING_REWARD', quantity: '1', priceUnit: String(value), amountPrimary: String(value) });
    const reportOf = (rows: UnifiedTransaction[], over: { nation?: string; residence?: UkTaxProfile['residence'] } = {}) =>
        computeUkReport({ transactions: rows, accounts, institutes, instruments }, { taxYear: '2025-26', profile: { ...profile, ...(over.residence ? { residence: over.residence } : {}) }, nation: over.nation ?? 'england' });
    const lines = (result: ReturnType<typeof reportOf>, id: string) => result.sections.find(s => s.id === id)?.lines ?? [];

    it('uses the Scottish bands for income that is neither savings nor dividends', () => {
        // £1,200 of rewards, £200 above the trading allowance: 21 % in Scotland at £40,000 of pay, 20 % elsewhere
        const scotland = reportOf([staking('2025-07-01', 1_200)], { nation: 'scotland' });
        expect(scotland.headline.estimatedTax).toBe(42);
        expect(scotland.anomalies).toEqual([]);
        expect(reportOf([staking('2025-07-01', 1_200)]).headline.estimatedTax).toBe(40);
    });

    it('sends all the foreign income to the foreign pages once one part is above its limit', () => {
        const large = reportOf([dividend('VWRL', '2025-12-01', '501')]);
        expect(large.forms.map(({ formId }) => formId)).toEqual(['SA106']);
        expect(large.forms[0].boxes[0]).toMatchObject({ labelKey: 'tax:report.boxes.SA106.foreign_dividends', amount: 501, steps: [{ key: 'ukForeignIncomeLimit', params: { interest: 2_000, dividends: 500 } }] });
        expect(reportOf([dividend('VWRL', '2025-12-01', '500')]).forms.map(({ formId }) => formId)).toEqual(['SA100']);
    });

    it('leaves out the foreign income and the sales of the days lived abroad', () => {
        const rows = [
            tx('gia', 'VWRL', 'BUY', '2025-04-20', { quantity: '10', priceUnit: '90', amountPrimary: '-900' }),
            tx('gia', 'VWRL', 'SELL', '2025-06-01', { quantity: '4', priceUnit: '100', amountPrimary: '400' }),
            tx('gia', 'VWRL', 'SELL', '2025-11-01', { quantity: '6', priceUnit: '100', amountPrimary: '600' }),
            dividend('VWRL', '2025-06-10', '100'), dividend('VWRL', '2025-12-10', '60'), dividend('VOD', '2025-06-10', '30'), staking('2025-06-15', 1_500),
        ];
        const arrived = reportOf(rows, { residence: { status: 'arrived', date: '2025-09-01' } });
        expect(lines(arrived, 'securities').map(({ date, kind, result, noteKey }) => [date, kind, result, noteKey])).toEqual([['2025-06-01', 'exempt', 0, 'ukNotResident'], ['2025-11-01', 'disposal', 60, undefined]]);
        expect(arrived.forms.find(({ formId }) => formId === 'SA108')?.boxes.find(({ boxId }) => boxId === '23')?.amount).toBe(1);
        const figure = (result: ReturnType<typeof reportOf>, key: string) => result.sections.find(s => s.id === 'income')?.figures.find(f => f.key === key)?.amount;
        expect(figure(arrived, 'foreignDividends')).toBe(60);
        expect(figure(arrived, 'ukDividends')).toBe(30);
        expect(figure(arrived, 'miscIncome')).toBeUndefined();
        const left = reportOf(rows, { residence: { status: 'left', date: '2025-09-01' } });
        expect(figure(left, 'foreignDividends')).toBe(100);
        const abroad = reportOf(rows, { residence: { status: 'abroad' } });
        expect(lines(abroad, 'securities').every(({ kind }) => kind === 'exempt')).toBe(true);
        expect(abroad.headline).toMatchObject({ gains: 0, estimatedTax: 0 });
        expect(abroad.forms.map(({ formId }) => formId)).toEqual(['SA100']);
    });

    it('marks the gains made abroad, which a new resident may leave out', () => {
        const result = reportOf([
            tx('gia', 'VWRL', 'BUY', '2025-04-20', { quantity: '1', priceUnit: '90', amountPrimary: '-90' }), tx('gia', 'VWRL', 'SELL', '2025-10-01', { quantity: '1', priceUnit: '100', amountPrimary: '100' }),
            tx('gia', 'VOD', 'BUY', '2025-04-20', { quantity: '1', priceUnit: '90', amountPrimary: '-90' }), tx('gia', 'VOD', 'SELL', '2025-10-01', { quantity: '1', priceUnit: '100', amountPrimary: '100' }),
        ]);
        expect(Object.fromEntries(lines(result, 'securities').map(({ symbol, foreign }) => [symbol, foreign]))).toEqual({ VWRL: true, VOD: undefined });
    });
});
