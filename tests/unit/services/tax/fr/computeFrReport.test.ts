/**
 * The French report from a whole journal (TGLA-355), income 2025: one share bought in two brokerage accounts,
 * a dividend, bitcoin sold for euros, a gold coin. Every expected figure is worked out by hand from the 2025 rules
 * (PFU 12.8 %, social levies 18.6 % on gains and 17.2 % on income, metals 11 % + 0.5 % CRDS, gains regime 19 % + 18.6 %).
 */
import { describe, expect, it } from 'vitest';
import type { Account, Institute, Instrument, UnifiedTransaction, WrapperType } from '../../../../../src/types/types.backend';
import { carriedLossesAtStart, computeFrReport, lossCarryforwardDetail } from '../../../../../src/services/tax/jurisdictions/fr/compute';
import { summarizeEarnedIncome, UNKNOWN_EARNED_INCOME } from '../../../../../src/services/tax/engine/earnedIncome';

const STAMP = '2024-01-01T00:00:00Z';

const account = (id: string, wrapperType: WrapperType, instituteId = 'broker'): Account => ({
    id, ownerId: 'u', instituteId, name: id, type: 'investment', defaultCurrency: 'EUR', isActive: true, wrapperType, createdAt: STAMP, updatedAt: STAMP,
} as Account);

const instrument = (id: string, type: Instrument['type'], extra: Partial<Instrument> = {}): Instrument => ({
    id, ownerId: 'u', name: id, type, marketIdentifier: { symbol: id }, isMarketReady: true, denominationCurrency: 'EUR', createdAt: STAMP, updatedAt: STAMP, ...extra,
} as Instrument);

let seq = 0;
const tx = (accountId: string, instrumentId: string, type: UnifiedTransaction['type'], date: string, fields: Partial<UnifiedTransaction>): UnifiedTransaction => ({
    id: `t${++seq}`, ownerId: 'u', accountId, instrumentId, batchId: 'b', rowHash: `h${seq}`, sourceOrigin: 'MANUAL', isSynthetic: false, isFiscal: true,
    sourceMode: 'history', transactionDate: `${date}T12:00:00Z`, type, rawType: type, assetSymbol: instrumentId, createdAt: STAMP, updatedAt: STAMP, version: 1,
    ...fields,
} as UnifiedTransaction);

const institutes: Institute[] = [
    { id: 'broker', ownerId: 'u', name: 'Courtier', type: 'broker', isCustom: true, country: 'FR', createdAt: STAMP, updatedAt: STAMP },
    { id: 'exchange', ownerId: 'u', name: 'Exchange', type: 'exchange', isCustom: true, country: 'US', createdAt: STAMP, updatedAt: STAMP },
] as Institute[];
const accounts = [account('cto1', 'CTO'), account('cto2', 'CTO'), account('crypto', 'OTHER', 'exchange'), account('home', 'OTHER')];
const instruments = [
    instrument('AAPL', 'stock', { marketIdentifier: { symbol: 'AAPL', isin: 'US0378331005' } }),
    instrument('BTC', 'crypto'),
    instrument('NAPOLEON', 'precious_metal', { details: { kind: 'precious_metal', metal: 'gold', form: 'coin', fineness: 900, fineWeightGrams: 5.806, hasInvoice: true } }),
];

const transactions: UnifiedTransaction[] = [
    tx('cto1', 'AAPL', 'BUY', '2024-03-01', { quantity: '10', priceUnit: '100', amountPrimary: '-1000' }),
    tx('cto2', 'AAPL', 'BUY', '2024-09-01', { quantity: '10', priceUnit: '200', amountPrimary: '-2000' }),
    tx('cto1', 'AAPL', 'SELL', '2025-05-01', { quantity: '10', priceUnit: '250', amountPrimary: '2500' }),
    tx('cto1', 'AAPL', 'INCOME', '2025-06-01', { subType: 'DIVIDEND', amountPrimary: '200' }),
    tx('crypto', 'BTC', 'BUY', '2025-01-10', { quantity: '1', priceUnit: '20000', amountPrimary: '-20000' }),
    tx('crypto', 'BTC', 'SELL', '2025-06-01', { quantity: '0.5', priceUnit: '60000', amountPrimary: '30000' }),
    tx('home', 'NAPOLEON', 'BUY', '2020-03-01', { quantity: '1', priceUnit: '1000', amountPrimary: '-1000' }),
    tx('home', 'NAPOLEON', 'SELL', '2025-07-01', { quantity: '1', priceUnit: '1500', amountPrimary: '1500' }),
];

const profile = { fiscalShares: 1, otherTaxableIncome: 40000, hasOpted2OP: false, lossCarryforwards: { '2014': 500, '2022': 300 } };
const cryptoPriceAt = (symbol: string, day: string): number | undefined => (symbol === 'BTC' && day === '2025-06-01' ? 60000 : undefined);
const report = computeFrReport({ transactions, accounts, institutes, instruments, cryptoPriceAt }, { taxYear: '2025', profile });
const section = (id: string) => report.sections.find(s => s.id === id);
const figure = (sectionId: string, key: string) => section(sectionId)?.figures.find(f => f.key === key)?.amount;
const box = (formId: string, boxId: string) => report.forms.find(f => f.formId === formId)?.boxes.find(b => b.boxId === boxId)?.amount;

describe('computeFrReport (2025)', () => {
    it('uses one weighted average price per share across every brokerage account', () => {
        const [line] = section('securities')!.lines;
        // 20 shares for €3,000: €150 each. 10 sold for €2,500: €2,500 − €1,500 = €1,000 (€1,500 if cto1 stood alone)
        expect(line).toMatchObject({ symbol: 'AAPL', proceeds: 2500, cost: 1500, result: 1000 });
        // The 2014 loss expired after 2024; the 2022 one (€300) is used first
        expect(figure('securities', 'lossesBroughtForward')).toBe(300);
        expect(figure('securities', 'lossesUsed')).toBe(300);
        expect(box('2042', '3VG')).toBe(700);
        expect(report.carryforwards).toEqual([]);
    });

    it('values the crypto portfolio at the market price of the cession day', () => {
        const [line] = section('crypto')!.lines;
        // Portfolio: 1 BTC at €60,000. €30,000 − €20,000 × 30,000 / 60,000 = €20,000, every price known
        expect(line).toMatchObject({ symbol: 'BTC', proceeds: 30000, result: 20000, confidence: 'determined', missing: [] });
        const [row] = report.forms.find(f => f.formId === '2086')!.rows!;
        const value = (id: string) => row.boxes.find(b => b.boxId === id)?.amount;
        expect(value('212')).toBe(60000);
        expect(value('213')).toBe(30000);
        expect(value('223')).toBe(20000);
        expect(value('224')).toBe(20000);
    });

    it('falls back to the last price seen, and says so, when the market price is unknown', () => {
        const ether = tx('crypto', 'ETH', 'BUY', '2025-01-10', { quantity: '10', priceUnit: '3000', amountPrimary: '-30000' });
        const estimated = computeFrReport(
            { transactions: [...transactions, ether], accounts, institutes, instruments: [...instruments, instrument('ETH', 'crypto')] },
            { taxYear: '2025', profile },
        );
        const [line] = estimated.sections.find(s => s.id === 'crypto')!.lines;
        // 1 BTC at its sale price, 10 ETH at what they cost: €30,000 − €50,000 × 30,000 / 90,000
        expect(line).toMatchObject({ result: 13333.33, confidence: 'estimated', missing: ['portfolio_valuation_approximated'] });
        expect(estimated.anomalies).toContainEqual({ key: 'cryptoPortfolioApproximated', severity: 'warning', transactionIds: line.transactionIds });
        expect(estimated.missingPrices).toEqual([{ symbol: 'ETH', day: '2025-06-01' }]);
    });

    it('taxes the gold coin under the cheaper regime and keeps it out of the securities result', () => {
        expect(section('securities')!.lines.map(line => line.symbol)).toEqual(['AAPL']);
        const [line] = section('movables')!.lines;
        // Flat: €1,500 × 11.5 % = €172.50. Gains: €500 less 15 % (5 full years, 5 % from the third) = €425 × 37.6 % = €159.80
        expect(line).toMatchObject({ symbol: 'NAPOLEON', proceeds: 1500, cost: 1000, tax: 159.8, noteKey: 'frMovable_gains' });
        expect(report.forms.find(f => f.formId === '2092')?.rows).toHaveLength(1);
    });

    it('adds up the tax of the year and lists the account abroad', () => {
        // PFU: (€700 + €200) × 12.8 % + €700 × 18.6 % + €200 × 17.2 % = €279.80; crypto €20,000 × 31.4 % = €6,280; coin €159.80
        expect(report.summary.figures.find(f => f.key === 'frPfuTotal')?.amount).toBe(279.8);
        expect(report.headline.estimatedTax).toBe(6719.6);
        expect(report.forms.find(f => f.formId === '3916')?.rows?.map(row => row.title)).toEqual(['Exchange · crypto']);
        // The income return has a box to tick when an account is held abroad
        expect(report.forms[0].boxes.at(-1)).toMatchObject({ boxId: '8UU', labelKey: 'tax:report.boxes.2042.8UU', kind: 'text', textKey: 'tax:report.foreign.tick' });
        expect(report.anomalies).toContainEqual({ key: 'foreignAccountIncomplete', severity: 'info', transactionIds: [], params: { names: 'Exchange · crypto' } });
        expect(report.period).toEqual({ start: '2025-01-01', end: '2025-12-31' });
    });
});

describe('lossCarryforwardDetail', () => {
    it('uses the oldest losses first and keeps what is left with its last year', () => {
        expect(lossCarryforwardDetail({ '2016': 400, '2020': 1000 }, '2025', 10, 600)).toEqual({
            available: 1400,
            remaining: [{ fromYear: '2020', amount: 800, expiresAfter: '2030' }],
        });
    });

    it('drops a loss in its last year and adds the loss of the year', () => {
        expect(lossCarryforwardDetail({ '2015': 100 }, '2025', 10, -250)).toEqual({
            available: 100,
            remaining: [{ fromYear: '2025', amount: 250, expiresAfter: '2035' }],
        });
    });
});

describe('carriedLossesAtStart (losses carried into the year)', () => {
    it('reads the whole chain from the journal when nothing was entered', () => {
        // 2022: −1,000. 2023: +300 uses 300 of it. 2024: −200. At the start of 2025: 700 from 2022, 200 from 2024
        expect(carriedLossesAtStart(undefined, undefined, { '2022': -1000, '2023': 300, '2024': -200 }, '2025', 10)).toEqual({ '2022': 700, '2024': 200 });
    });

    it('starts from the notice entered, and reads only the years after it from the journal', () => {
        // Notice for income 2023: 500 left from 2021. The journal's 2022 loss is already in it; 2024 gains use 200
        expect(carriedLossesAtStart({ '2021': 500 }, '2023', { '2022': -9999, '2024': 200 }, '2025', 10)).toEqual({ '2021': 300 });
    });

    it('takes amounts entered without a notice year as valid for the year just before', () => {
        expect(carriedLossesAtStart({ '2020': 400 }, undefined, { '2024': 1000 }, '2025', 10)).toEqual({ '2020': 400 });
    });

    it('uses the oldest usable losses first, then drops those past the limit', () => {
        // 2020's gain of 400 uses the 2014 loss first (still within its 10 years); its last 100 is gone by 2025
        expect(carriedLossesAtStart(undefined, undefined, { '2014': -500, '2016': -300, '2018': -200, '2020': 400 }, '2025', 10)).toEqual({ '2016': 300, '2018': 200 });
    });
});

describe('computeFrReport: a loss of an earlier year in the journal', () => {
    it('is set against the gains of the year without being entered', () => {
        const journal = [
            tx('cto1', 'AAPL', 'BUY', '2023-02-01', { quantity: '10', priceUnit: '100', amountPrimary: '-1000' }),
            tx('cto1', 'AAPL', 'SELL', '2024-02-01', { quantity: '5', priceUnit: '60', amountPrimary: '300' }),
            tx('cto1', 'AAPL', 'SELL', '2025-02-01', { quantity: '5', priceUnit: '180', amountPrimary: '900' }),
        ];
        const result = computeFrReport({ transactions: journal, accounts, institutes, instruments }, { taxYear: '2025', profile: { fiscalShares: 1, otherTaxableIncome: 0, hasOpted2OP: false } });
        const securities = result.sections.find(s => s.id === 'securities')!;
        // 2024: 300 − 500 = −200 carried. 2025: 900 − 500 = +400, of which 200 is wiped by the 2024 loss
        expect(securities.figures.find(f => f.key === 'lossesBroughtForward')?.amount).toBe(200);
        expect(securities.figures.find(f => f.key === 'lossesUsed')?.amount).toBe(200);
        expect(result.forms.find(f => f.formId === '2042')?.boxes.find(b => b.boxId === '3VG')?.amount).toBe(200);
    });
});

describe('assets the report used to get wrong (TGLA-355 / 356)', () => {
    const year = (extraTx: UnifiedTransaction[], extra: { instruments?: Instrument[]; institutes?: Institute[]; accounts?: Account[] } = {}) => computeFrReport({
        transactions: extraTx,
        accounts: extra.accounts ?? accounts,
        institutes: extra.institutes ?? institutes,
        instruments: [...instruments, ...(extra.instruments ?? [])],
    }, { taxYear: '2025', profile });

    it('exempts the sale of a private car (CGI, art. 150 UA, II-1°)', () => {
        const car = instrument('CAR', 'vehicle', { details: { kind: 'vehicle', make: 'Peugeot', model: '308', year: 2019 } });
        const result = year([
            tx('home', 'CAR', 'BUY', '2019-05-01', { quantity: '1', priceUnit: '20000', amountPrimary: '-20000' }),
            tx('home', 'CAR', 'SELL', '2025-04-01', { quantity: '1', priceUnit: '12000', amountPrimary: '12000' }),
        ], { instruments: [car] });
        const [line] = result.sections.find(s => s.id === 'movables')!.lines;
        expect(line).toMatchObject({ kind: 'exempt', tax: 0, legalRef: 'CGI, art. 150 UA, II-1°', noteKey: 'frMovable_privateCar' });
        expect(result.forms.some(f => f.formId === '2091' || f.formId === '2092')).toBe(false);
    });

    it('flags a precious object sold without saying what it is, instead of skipping it', () => {
        const unknown = instrument('BOX', 'collectible');
        const result = year([
            tx('home', 'BOX', 'BUY', '2020-01-01', { quantity: '1', priceUnit: '3000', amountPrimary: '-3000' }),
            tx('home', 'BOX', 'SELL', '2025-03-01', { quantity: '1', priceUnit: '8000', amountPrimary: '8000' }),
        ], { instruments: [unknown] });
        expect(result.anomalies.find(a => a.key === 'movableDetailsMissing')?.transactionIds).toHaveLength(1);
    });

    it('flags an asset of unknown nature instead of treating it silently as a share', () => {
        const other = instrument('THING', 'other');
        const result = year([
            tx('cto1', 'THING', 'BUY', '2024-01-01', { quantity: '1', priceUnit: '100', amountPrimary: '-100' }),
            tx('cto1', 'THING', 'SELL', '2025-02-01', { quantity: '1', priceUnit: '150', amountPrimary: '150' }),
        ], { instruments: [other] });
        expect(result.anomalies.find(a => a.key === 'taxClassUnknown')?.transactionIds).toHaveLength(1);
    });

    it('asks for the country of a bank holding an account, instead of leaving it out of the 3916', () => {
        const nowhere = { id: 'neo', ownerId: 'u', name: 'Néobanque', type: 'bank', isCustom: true, createdAt: STAMP, updatedAt: STAMP } as Institute;
        const wallet = { id: 'cold', ownerId: 'u', name: 'Ledger', type: 'wallet', isCustom: true, createdAt: STAMP, updatedAt: STAMP } as Institute;
        const result = year([], {
            institutes: [...institutes, nowhere, wallet],
            accounts: [...accounts, account('neo-acc', 'OTHER', 'neo'), account('cold-acc', 'OTHER', 'cold')],
        });
        const anomaly = result.anomalies.find(a => a.key === 'institutionCountryMissing');
        // A self-custody wallet is not an account held abroad: only the bank is listed
        expect(anomaly?.params).toEqual({ count: 1, names: 'Néobanque' });
    });

    it('ticks the box of the income return even when nothing else goes on it, and only for accounts abroad', () => {
        const returnBoxes = (country: string, wrapperType: WrapperType = 'CTO') => year([], {
            institutes: [{ ...institutes[0], country }],
            accounts: [{ ...account('acc', wrapperType), openedAt: '2020-01-01' }],
        }).forms.flatMap(form => form.boxes.map(box => `${form.formId} ${box.boxId}`));
        expect(returnBoxes('IE')).toEqual(['2042 8UU']);
        expect(returnBoxes('LU', 'ASSURANCE_VIE')).toEqual(['2042 8TT']);
        expect(returnBoxes('FR')).toEqual([]);
    });

    it('counts what a crowdfunding loan pays as interest, not as a dividend', () => {
        const loan = instrument('LOAN', 'other', { details: { kind: 'private_equity', vehicle: 'crowdfunding_loan', platform: 'Plateforme' } as Instrument['details'] });
        const result = year([tx('cto1', 'LOAN', 'INCOME', '2025-05-01', { subType: 'DIVIDEND', amountPrimary: '120' })], { instruments: [loan] });
        const figures = result.sections.find(s => s.id === 'income')!.figures;
        expect(figures.find(f => f.key === 'interest')?.amount).toBe(120);
        expect(figures.find(f => f.key === 'dividends')).toBeUndefined();
        expect(result.forms.find(f => f.formId === '2042')?.boxes.find(b => b.boxId === '2TR')?.amount).toBe(120);
    });
});

describe('coins read on a blockchain (TGLA-355 / 359)', () => {
    const chain = (instrumentId: string, type: UnifiedTransaction['type'], date: string, quantity: string, fields: Partial<UnifiedTransaction> = {}): UnifiedTransaction =>
        tx('crypto', instrumentId, type, date, { sourceOrigin: 'API', quantity, amountPrimary: '0', metadata: { chain: 'ethereum', txHash: `0x${seq}` }, ...fields });
    const coins = [...instruments, instrument('ETH', 'crypto'), instrument('SOL', 'crypto')];
    const compute = (rows: UnifiedTransaction[], priceAt: typeof cryptoPriceAt = () => undefined) =>
        computeFrReport({ transactions: rows, accounts, institutes, instruments: coins, cryptoPriceAt: priceAt }, { taxYear: '2025', profile });

    it('fills in the 2086 with the whole acquisition price and the part earlier cessions used', () => {
        const buy = tx('crypto', 'BTC', 'BUY', '2025-01-10', { quantity: '2', priceUnit: '20000', amountPrimary: '-40000' });
        const sales = ['2025-05-01', '2025-06-01'].map(day => tx('crypto', 'BTC', 'SELL', day, { quantity: '1', priceUnit: '60000', amountPrimary: '60000' }));
        const rows = compute([buy, ...sales]).forms.find(form => form.formId === '2086')!.rows!;
        const values = rows.map(row => Object.fromEntries(row.boxes.map(box => [box.boxId, box.amount])));
        expect(values).toEqual([
            expect.objectContaining({ 212: 120000, 220: 40000, 221: 0, 223: 40000, 224: 40000 }),
            expect.objectContaining({ 212: 60000, 220: 40000, 221: 20000, 223: 20000, 224: 40000 }),
        ]);
    });

    it('names once the coins whose cost is unknown, points to their deposits and asks for their price', () => {
        const deposits = [chain('ETH', 'DEPOSIT', '2024-05-01', '2'), chain('SOL', 'DEPOSIT', '2024-06-01', '10')];
        const result = compute([
            ...deposits,
            tx('crypto', 'ETH', 'SELL', '2025-02-01', { quantity: '1', priceUnit: '3000', amountPrimary: '3000' }),
            tx('crypto', 'ETH', 'SELL', '2025-03-01', { quantity: '1', priceUnit: '2000', amountPrimary: '2000' }),
        ], (symbol, day) => (symbol === 'SOL' && day >= '2025' ? 150 : undefined));
        expect(result.anomalies.filter(anomaly => anomaly.key === 'cryptoCostUnknown')).toEqual([
            { key: 'cryptoCostUnknown', severity: 'blocking', transactionIds: deposits.map(row => row.id), params: { symbols: 'ETH, SOL' } },
        ]);
        expect(result.missingPrices).toEqual([{ symbol: 'ETH', day: '2024-05-01' }, { symbol: 'SOL', day: '2024-06-01' }]);
    });

    it('points to the transfers nobody matched, not to the sales they weaken', () => {
        const sent = chain('BTC', 'WITHDRAW', '2025-03-01', '0.1');
        const result = compute([
            tx('crypto', 'BTC', 'BUY', '2025-01-10', { quantity: '1', priceUnit: '20000', amountPrimary: '-20000' }), sent,
            tx('crypto', 'BTC', 'SELL', '2025-06-01', { quantity: '0.5', priceUnit: '60000', amountPrimary: '30000' }),
        ]);
        expect(result.anomalies.find(anomaly => anomaly.key === 'withdrawalUnmatched')?.transactionIds).toEqual([sent.id]);
        expect(result.missingPrices).toBeUndefined();
    });

    it('lists the rewards of the year once per coin, for information, out of the totals', () => {
        const rows = [
            chain('SOL', 'INCOME', '2025-02-01', '1', { subType: 'STAKING_REWARD' }), chain('SOL', 'INCOME', '2025-03-01', '1', { subType: 'STAKING_REWARD' }),
            chain('BTC', 'INCOME', '2025-04-01', '0.01', { subType: 'MINING_REWARD' }),
        ];
        const result = compute(rows, symbol => (symbol === 'SOL' ? 100 : undefined));
        expect(result.sections.find(s => s.id === 'income')!.lines).toEqual([
            expect.objectContaining({ symbol: 'SOL', transactionIds: [rows[0].id, rows[1].id], quantity: 2, result: 200, confidence: 'complex', noteKey: 'frStaking', missing: [] }),
            expect.objectContaining({ symbol: 'BTC', result: 0, confidence: 'complex', noteKey: 'frMining', missing: ['reward_price_missing'] }),
        ]);
        expect(result.headline).toMatchObject({ taxableIncome: 0, estimatedTax: 0 });
        // Information only: nothing to fix
        expect(result.anomalies.filter(anomaly => anomaly.key !== 'foreignAccountIncomplete')).toEqual([]);
        expect(result.missingPrices).toBeUndefined();
    });
});

describe('earned income of the year (TGLA-374)', () => {
    const withIncome = (lines: Parameters<typeof summarizeEarnedIncome>[0], actual?: number) => computeFrReport(
        { transactions, accounts, institutes, instruments, cryptoPriceAt },
        { taxYear: '2025', profile, earnedIncome: summarizeEarnedIncome(lines, actual) },
    );
    const step = (result: ReturnType<typeof computeFrReport>, key: string) => result.summary.steps.find(item => item.key === key);
    const summaryFigure = (result: ReturnType<typeof computeFrReport>, key: string) => result.summary.figures.find(item => item.key === key)?.amount;
    const box2042 = (result: ReturnType<typeof computeFrReport>, boxId: string) => result.forms.find(f => f.formId === '2042')?.boxes.find(b => b.boxId === boxId);

    it('takes the flat 10 % off salaries, within its floor and ceiling, and fills box 1AJ', () => {
        const result = withIncome([{ kind: 'salary', amount: 30000, source: 'payslip' }]);
        expect(summaryFigure(result, 'earnedTaxable')).toBe(27000);
        expect(step(result, 'frSalaryDeduction')?.params).toMatchObject({ salaries: 30000, deduction: 3000, minimum: 509, maximum: 14555 });
        expect(box2042(result, '1AJ')).toMatchObject({ amount: 30000, confidence: 'determined' });
        expect(summaryFigure(withIncome([{ kind: 'salary', amount: 3000, source: 'manual' }]), 'earnedTaxable')).toBe(2491);
        expect(summaryFigure(withIncome([{ kind: 'salary', amount: 200000, source: 'manual' }]), 'earnedTaxable')).toBe(185445);
        // Below the floor, the deduction is the income itself: nothing negative
        expect(summaryFigure(withIncome([{ kind: 'salary', amount: 300, source: 'manual' }]), 'earnedTaxable')).toBe(0);
    });

    it('uses the actual costs instead of the flat deduction when entered', () => {
        const result = withIncome([{ kind: 'salary', amount: 30000, source: 'manual' }], 5000);
        expect(summaryFigure(result, 'earnedTaxable')).toBe(25000);
        expect(step(result, 'frSalaryActualCosts')?.params).toEqual({ salaries: 30000, costs: 5000 });
    });

    it('takes the pension allowance off pensions, unemployment benefits share the salary deduction', () => {
        const result = withIncome([{ kind: 'pension', amount: 3000, source: 'manual' }, { kind: 'unemployment', amount: 8000, source: 'manual' }]);
        // Pensions: 10 % = 300, raised to the 454 floor; benefits: 10 % = 800
        expect(summaryFigure(result, 'earnedTaxable')).toBe(2546 + 7200);
        expect(box2042(result, '1AS')?.amount).toBe(3000);
        expect(box2042(result, '1AP')?.amount).toBe(8000);
    });

    it('recommends neither the flat tax nor the scale while the income of the year is unknown', () => {
        const result = computeFrReport({ transactions, accounts, institutes, instruments, cryptoPriceAt }, { taxYear: '2025', profile, earnedIncome: UNKNOWN_EARNED_INCOME });
        expect(result.anomalies.find(a => a.key === 'earnedIncomeMissing')).toMatchObject({ severity: 'warning', params: { year: '2025' } });
        expect(step(result, 'frRecommendation')).toBeUndefined();
        expect(step(result, 'frRecommendationUnavailable')).toBeDefined();
        expect(summaryFigure(result, 'frBaremeTotal')).toBeUndefined();
        expect(summaryFigure(result, 'frPfuTotal')).toBeGreaterThan(0);
        expect(box2042(result, '1AJ')).toBeUndefined();
    });

    it('says when the income is an estimate from the cash flow, and marks its boxes estimated', () => {
        const result = withIncome([{ kind: 'salary', amount: 24000, source: 'cashflow' }]);
        expect(result.anomalies.find(a => a.key === 'earnedIncomeEstimated')?.severity).toBe('info');
        expect(box2042(result, '1AJ')?.confidence).toBe('estimated');
    });
});

