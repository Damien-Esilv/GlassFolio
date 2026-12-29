/**
 * Every key a report carries reads as a sentence, in English and in French, and every `{{variable}}` of that sentence is
 * given (Epic E55 — TGLA-354). The journal below holds every situation cryptoassets can be in.
 */
import { describe, expect, it } from 'vitest';
import type { Account, Institute, Instrument, UnifiedTransaction } from '../../../../src/types/types.backend';
import type { TaxReport } from '../../../../src/services/tax/engine/report';
import { computeFrReport } from '../../../../src/services/tax/jurisdictions/fr/compute';
import { boxLabel } from '../../../../src/services/tax/jurisdictions/uk/pages';
import { computeUkReport } from '../../../../src/services/tax/jurisdictions/uk/compute';
import { summarizeEarnedIncome } from '../../../../src/services/tax/engine/earnedIncome';
import { getRegistryEntry, listRegistryTaxYears } from '../../../../src/services/tax/registry/loadRegistry';
import enTax from '../../../../locales/en/tax.json';
import frTax from '../../../../locales/fr/tax.json';
import enTransactions from '../../../../locales/en/transactions.json';
import frTransactions from '../../../../locales/fr/transactions.json';

const textAt = (texts: unknown, path: string): string | undefined => {
    const found = path.split('.').reduce<unknown>((node, part) => (typeof node === 'object' && node !== null ? (node as Record<string, unknown>)[part] : undefined), texts);
    return typeof found === 'string' ? found : undefined;
};

/** What a page or a PDF would show wrong: keys without a text, variables nobody gives */
function textGaps(report: TaxReport): string[] {
    const gaps = new Set<string>();
    const check = (key: string, params: Record<string, unknown> = {}): void => {
        const [namespace, path] = key.includes(':') ? key.split(':') : ['tax', key];
        for (const [language, texts] of [['en', { tax: enTax, transactions: enTransactions }], ['fr', { tax: frTax, transactions: frTransactions }]] as const) {
            const text = textAt(texts, `${namespace}.${path}`);
            if (text === undefined) gaps.add(`${language} ${path}`);
            for (const [, name] of text?.matchAll(/\{\{(\w+)/g) ?? []) if (!(name in params)) gaps.add(`${language} ${path} {{${name}}}`);
        }
    };
    const checkStep = (step: { key: string; params?: Record<string, unknown> }): void =>
        check(step.key.startsWith('fr.') ? `declaration.explanations.${step.key.slice(3)}` : `report.steps.${step.key}`, step.params);
    for (const { key, params } of report.anomalies) {
        check(`report.anomalies.${key}.title`);
        check(`report.anomalies.${key}.text`, { ...params, count: 1 });
    }
    for (const section of report.sections) {
        section.figures.forEach(figure => check(`report.figures.${figure.key}`, figure.params));
        section.notes.forEach(note => check(`report.notes.${note.key}`, note.params));
        for (const line of section.lines) {
            line.steps.forEach(checkStep);
            line.missing.forEach(key => check(`report.missing.${key}`));
            if (line.noteKey) check(`report.lineNotes.${line.noteKey}`);
        }
    }
    for (const form of report.forms) {
        check(`report.forms.${form.formId}`);
        form.notes?.forEach(note => check(`report.notes.${note.key}`, note.params));
        for (const box of [...form.boxes, ...(form.rows ?? []).flatMap(row => row.boxes)]) {
            check(box.labelKey);
            if (box.textKey) check(box.textKey, box.textParams);
        }
    }
    report.summary.figures.forEach(figure => check(`report.figures.${figure.key}`, figure.params));
    report.summary.steps.forEach(checkStep);
    return [...gaps].sort();
}

let seq = 0;
const row = (symbol: string, type: UnifiedTransaction['type'], date: string, fields: Partial<UnifiedTransaction> = {}): UnifiedTransaction => ({
    id: `t${++seq}`, ownerId: 'u', accountId: 'crypto', instrumentId: symbol, batchId: 'b', rowHash: '', sourceOrigin: 'FILE', isSynthetic: false, isFiscal: true, sourceMode: 'history',
    transactionDate: `${date}T12:00:00Z`, type, rawType: type, rawLabel: '', amountPrimary: '0', assetSymbol: symbol, createdAt: '', updatedAt: '', version: 1, ...fields,
} as UnifiedTransaction);
const chain = (symbol: string, type: UnifiedTransaction['type'], date: string, quantity: number, origin: Record<string, unknown> = {}, fields: Partial<UnifiedTransaction> = {}) =>
    row(symbol, type, date, { sourceOrigin: 'API', quantity: String(quantity), metadata: { chain: 'ethereum', txHash: `0x${seq}`, ...origin }, ...fields });
const trade = (symbol: string, type: 'BUY' | 'SELL', date: string, quantity: number, price: number) =>
    row(symbol, type, date, { quantity: String(quantity), priceUnit: String(price), amountPrimary: String(quantity * price) });

const transactions: UnifiedTransaction[] = [
    trade('ETH', 'BUY', '2025-04-10', 10, 1000),
    // Bought and sold without an amount, a day with a price and a day without
    row('ETH', 'BUY', '2025-04-11', { quantity: '1' }), row('ETH', 'SELL', '2025-04-12', { quantity: '1' }), row('GHOST', 'SELL', '2025-06-02', { quantity: '1' }),
    // Arrived without an explanation: a day with a price and a day without
    chain('SOL', 'DEPOSIT', '2025-05-01', 10), chain('GHOST', 'DEPOSIT', '2025-05-02', 10),
    // Exchanges: whole, by half, without a direction, that nobody prices
    chain('ETH', 'SWAP', '2025-06-01', -1, { swapId: 'a' }), chain('SOL', 'SWAP', '2025-06-01', 20, { swapId: 'a' }), chain('ETH', 'SWAP', '2025-06-03', -1, { swapId: 'b' }),
    row('SOL', 'SWAP', '2025-06-04', { quantity: '1' }), chain('GHOST', 'SWAP', '2025-06-05', -1, { swapId: 'c' }), chain('SPOOK', 'SWAP', '2025-06-05', 1, { swapId: 'c' }),
    // Fees with and without a price
    chain('ETH', 'EXPENSE', '2025-06-06', 0.01, {}, { subType: 'NETWORK_FEE' }), chain('GHOST', 'EXPENSE', '2025-06-07', 0.01, {}, { subType: 'NETWORK_FEE' }),
    // Rewards
    chain('SOL', 'INCOME', '2025-06-08', 1, {}, { subType: 'STAKING_REWARD' }), chain('SPOOK', 'INCOME', '2025-06-09', 1, {}, { subType: 'AIRDROP' }), chain('ETH', 'INCOME', '2025-06-10', 0.1, {}, { subType: 'MINING_REWARD' }),
    // Placed in a contract, sent away, and what a balance shows
    chain('ETH', 'WITHDRAW', '2025-06-11', 1, { placement: true }), chain('ETH', 'WITHDRAW', '2025-06-12', 1),
    row('SOL', 'BALANCE_ADJUSTMENT', '2025-06-13', { quantity: '1', isFiscal: false, isSynthetic: true, metadata: { reconciliationType: 'decrease' } }),
    trade('SOL', 'SELL', '2025-07-01', 5, 150), trade('ETH', 'SELL', '2025-07-02', 100, 2000),
    // Shares: sold beyond what was held, received without a cost
    row('ACME', 'DEPOSIT', '2025-05-01', { quantity: '1', accountId: 'shares' }), row('ACME', 'SELL', '2025-08-01', { quantity: '5', priceUnit: '10', amountPrimary: '50', accountId: 'shares' }),
    row('ACME', 'INCOME', '2025-08-02', { amountPrimary: '12', subType: 'DIVIDEND', originalCurrency: 'JPY', accountId: 'shares' }),
];
/** An account of each kind the form knows, abroad, with and without what the form asks */
const abroad = (id: string, type: Institute['type'], country: string, held: Partial<Account>, details: Partial<Institute> = {}) => ({
    institute: { id, name: id, type, country, ...details } as Institute,
    account: { id: `${id}-account`, name: id, instituteId: id, type: 'investment', defaultCurrency: 'EUR', isActive: true, ...held } as Account,
});
const held = [
    abroad('IBKR', 'broker', 'IE', { openedAt: '2020-01-01', closedAt: '2025-05-01', numberEnding: '1234' }, { legalName: 'IBKR Ireland', address: 'Dublin' }),
    abroad('N26', 'bank', 'DE', { type: 'checking' }), abroad('Trading 212', 'broker', 'OTHER', { type: 'savings' }),
    abroad('Binance', 'exchange', 'MT', { type: 'crypto_spot' }), abroad('Bitget', 'exchange', 'SC', { type: 'crypto_spot' }), abroad('Lux Vie', 'broker', 'LU', { wrapperType: 'ASSURANCE_VIE' }),
    abroad('Ledger', 'wallet', 'FR', { type: 'crypto_spot' }),
];
const input = {
    transactions,
    accounts: [
        { id: 'crypto', instituteId: 'i', wrapperType: 'CTO', defaultCurrency: 'EUR' }, { id: 'shares', instituteId: 'i', wrapperType: 'CTO', defaultCurrency: 'EUR' },
        ...held.map(({ account }) => account),
    ] as Account[],
    institutes: held.map(({ institute }) => institute),
    instruments: ['ETH', 'SOL', 'GHOST', 'SPOOK', 'ACME'].map(symbol => ({ id: symbol, name: symbol, type: symbol === 'ACME' ? 'stock' : 'crypto', marketIdentifier: { symbol } }) as Instrument),
    rateLookup: (currency: string) => (currency === 'JPY' ? undefined : { rate: 1, estimated: false }),
    cryptoPriceAt: (symbol: string) => ({ ETH: 2000, SOL: 100 } as Record<string, number>)[symbol],
};
/** Group and name of a box in `report.boxes`: a number may hold dots, a group never does */
const ukBoxName = (box: Parameters<typeof boxLabel>[0]): string[] => {
    const path = boxLabel(box).replace('tax:report.boxes.', '');
    return [path.slice(0, path.indexOf('.')), path.slice(path.indexOf('.') + 1)];
};
const keysOf = (report: TaxReport): string[] => report.anomalies.map(anomaly => anomaly.key).sort();

describe('texts of a report', () => {
    it('France: every key has its sentence, with what it names', () => {
        const report = computeFrReport(input, { taxYear: '2025', profile: { fiscalShares: 1, otherTaxableIncome: 30000, hasOpted2OP: false } });
        expect(textGaps(report)).toEqual([]);
        expect(keysOf(report)).toEqual([
            'acquisitionCostUnknown', 'cryptoCostAssumed', 'cryptoCostUnknown', 'cryptoHistoryIncomplete', 'cryptoPortfolioIncomplete', 'cryptoPriceMissing', 'cryptoSalePriceAssumed',
            'disposalExceedsHoldings', 'foreignAccountIncomplete', 'fxRateMissing', 'withdrawalUnmatched',
        ]);
    });

    it('United Kingdom: every key has its sentence, with what it names', () => {
        const report = computeUkReport(input, { taxYear: '2025-26', profile: { otherTaxableIncome: 30000, capitalLossesBroughtForward: 0 }, nation: 'england' });
        expect(textGaps(report)).toEqual([]);
        expect(keysOf(report)).toEqual([
            'acquisitionCostUnknown', 'cryptoCostAssumed', 'cryptoCostUnknown', 'cryptoHistoryIncomplete', 'cryptoPriceMissing', 'cryptoSalePriceAssumed', 'disposalExceedsHoldings', 'fxRateMissing',
            'ukNetworkFeesUnpriced', 'ukPlacementNeutral', 'ukWithdrawalUnmatched',
        ]);
    });
});

describe('texts of the forms', () => {
    it('names every box of the registry, in both languages', () => {
        const gaps = (['FR', 'UK'] as const).flatMap(country => listRegistryTaxYears(country).flatMap(year => getRegistryEntry(country, year)!.forms.flatMap(({ formId, boxId, concept }) =>
            [enTax, frTax].flatMap(texts => {
                const boxes = texts.report.boxes as Record<string, Record<string, string>>;
                // The name the British return itself shows: some pages share theirs
                const name = country === 'UK' ? ukBoxName({ formId, boxId, concept }) : [formId, boxId in (boxes[formId] ?? {}) ? boxId : concept];
                return boxes[name[0]]?.[name[1]] ? [] : [name.join(' ')];
            }))));
        expect([...new Set(gaps)]).toEqual([]);
    });

    it('explains a household of students, box by box', () => {
        const lines = [
            { kind: 'salary' as const, nature: 'student_job' as const, amount: 9000, source: 'manual' as const },
            { kind: 'salary' as const, nature: 'apprenticeship' as const, amount: 20000, source: 'manual' as const },
            { kind: 'salary' as const, nature: 'internship' as const, amount: 4000, source: 'manual' as const },
            { kind: 'salary' as const, amount: 20000, source: 'manual' as const, memberId: 'partner' },
            { kind: 'pension' as const, nature: 'support' as const, amount: 3000, source: 'manual' as const, memberId: 'child' },
        ];
        const report = computeFrReport({ transactions: [], accounts: [], institutes: [], instruments: [] }, {
            taxYear: '2025', profile: { fiscalShares: 2, otherTaxableIncome: 0, hasOpted2OP: false }, earnedIncome: summarizeEarnedIncome(lines, { partner: 4000 }),
        });
        expect(textGaps(report)).toEqual([]);
        expect(report.anomalies.map(({ key }) => key)).toEqual(expect.arrayContaining(['studentAgeUnknown', 'trainingLimitShared']));
        const boxes = report.forms.find(form => form.formId === '2042')!.boxes;
        expect(boxes.map(box => [box.boxId, box.amount])).toEqual([['1AJ', 5973], ['1BJ', 20000], ['1BK', 4000], ['1CO', 3000]]);
    });
});
