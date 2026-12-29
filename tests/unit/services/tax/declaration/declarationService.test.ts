/** Gathering a year to declare, and what the user confirms of it (Epic E58 — TGLA-384). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../../src/services/db', async original => ({ ...(await original<object>()), delay: () => Promise.resolve(), isRealUserVaultActive: () => true }));
vi.mock('../../../../../src/services/tax/collect/historicalRates', () => ({ loadTaxRates: async () => ({ lookup: () => ({ rate: 1, estimated: false }), fetchMissing: async () => false, keep: () => undefined }) }));

import type { Account, FiscalProfile, UnifiedTransaction } from '../../../../../src/types/types.backend';
import { db } from '../../../../../src/services/db';
import { appStorage } from '../../../../../src/services/storage/appStorage';
import { DECLARATIONS_STORAGE_KEY, declarationService } from '../../../../../src/services/tax/declaration/declarationService';
import { householdService } from '../../../../../src/services/tax/household/householdService';
import { earnedIncomeService } from '../../../../../src/services/tax/income/earnedIncomeService';
import { rentalYearService } from '../../../../../src/services/tax/rental/rentalYearService';
import { taxReportService } from '../../../../../src/services/tax/taxReportService';

const FR = { jurisdiction: 'FR', byJurisdiction: { FR: { fiscalShares: 1, hasOpted2OP: false } } } as FiscalProfile;
const UK = { jurisdiction: 'UK', byJurisdiction: { UK: { otherTaxableIncome: 0, capitalLossesBroughtForward: 0 } } } as FiscalProfile;
const interest = (id: string, accountId: string, amount: number): UnifiedTransaction => ({
    id, ownerId: 'u', accountId, batchId: 'b', rowHash: id, sourceOrigin: 'CSV', isSynthetic: false, isFiscal: true, sourceMode: 'history', transactionDate: '2025-04-10T00:00:00Z',
    type: 'INCOME', subType: 'INTEREST', rawType: 'INTEREST', rawLabel: '', amountPrimary: String(amount), assetSymbol: 'EUR', metadata: {}, createdAt: '', updatedAt: '', version: 1,
} as unknown as UnifiedTransaction);
const salary = (jurisdiction: 'FR' | 'UK', taxYear: string, amount: number, memberId?: string) =>
    earnedIncomeService.addLine({ jurisdiction, taxYear, kind: 'salary', label: 'Job', amount, source: 'manual', ...(memberId ? { memberId } : {}) });

beforeEach(() => {
    for (const key of [DECLARATIONS_STORAGE_KEY, 'glassfolio_household', 'glassfolio_earned_income', 'glassfolio_rental_income', 'glassfolio_tax_documents']) appStorage.removeItem(key);
    taxReportService.clearCache();
    vi.spyOn(db, 'getUnifiedTransactions').mockReturnValue([interest('t1', 'mine', 100), interest('t2', 'theirs', 40), interest('t3', 'ours', 60)]);
    vi.spyOn(db, 'getAccounts').mockReturnValue([{ id: 'mine' }, { id: 'theirs', holderId: 'partner' }, { id: 'ours', holderId: 'joint' }]
        .map(account => ({ ownerId: 'u', instituteId: 'bank', name: account.id, type: 'savings', defaultCurrency: 'EUR', wrapperType: 'CTO', ...account } as unknown as Account)));
    vi.spyOn(db, 'getInstitutes').mockReturnValue([{ id: 'bank', name: 'Banque', type: 'bank', country: 'FR' }] as never);
    vi.spyOn(db, 'getInstruments').mockReturnValue([]);
});
afterEach(() => vi.restoreAllMocks());

const married = { members: [{ id: 'partner', relation: 'partner' as const, name: 'Alex' }], year: { status: 'married' as const, filing: 'own' as const, birthDate: '1990-01-01', dependants: [] } };
const amountOf = (prepared: Awaited<ReturnType<typeof declarationService.load>>, concept: string) => prepared.declaration.amounts.find(item => item.concept === concept)?.amount;

describe('declarationService', () => {
    it('gathers the accounts and income of everyone on the return', async () => {
        await householdService.save('FR', '2025', married);
        await salary('FR', '2025', 30_000);
        await salary('FR', '2025', 20_000, 'partner');
        const prepared = await declarationService.load('2025', FR);
        expect(amountOf(prepared, 'other_investment_income')).toBe(200);
        expect(amountOf(prepared, 'salaries_spouse')).toBe(20_000);
        expect(prepared.declaration.shares).toBe(2);
    });

    it('compares one return with two the year of the union, each with its own accounts', async () => {
        await householdService.save('FR', '2025', { ...married, year: { ...married.year, unionDate: '2025-06-14' } });
        await salary('FR', '2025', 60_000);
        const { declaration } = await declarationService.load('2025', FR);
        expect(declaration.choices.find(({ id }) => id === 'union')).toMatchObject({ chosen: 'joint', best: 'joint' });
    });

    describe('a year with two returns (TGLA-388)', () => {
        const cohabiting = { ...married, year: { ...married.year, status: 'single' as const, cohabiting: true } };
        const statuses = (prepared: Awaited<ReturnType<typeof declarationService.load>>) => prepared.returns.map(({ id, state }) => [id, state]);

        it("prepares the partner's one with their own accounts and income, in the first column", async () => {
            await householdService.save('FR', '2025', cohabiting);
            await salary('FR', '2025', 30_000);
            await salary('FR', '2025', 20_000, 'partner');
            await rentalYearService.save({ jurisdiction: 'FR', taxYear: '2025', name: 'Flat', kind: 'longTerm', holderId: 'joint', amounts: { rents: 8_000 } });
            const mine = await declarationService.load('2025', FR);
            const theirs = await declarationService.load('2025', FR, 'partner');
            expect([mine.returnId, theirs.returnId]).toEqual(['own', 'partner']);
            expect(mine.returns.map(({ id, name }) => [id, name])).toEqual([['own', ''], ['partner', 'Alex']]);
            expect([amountOf(mine, 'other_investment_income'), amountOf(theirs, 'other_investment_income')]).toEqual([130, 70]);
            expect([amountOf(mine, 'salaries'), amountOf(theirs, 'salaries')]).toEqual([30_000, 20_000]);
            expect([amountOf(mine, 'furnished_long_term_receipts'), amountOf(theirs, 'furnished_long_term_receipts')]).toEqual([4_000, 4_000]);
        });

        it('keeps the answers and the progress of each one apart', async () => {
            await householdService.save('FR', '2025', cohabiting);
            await declarationService.setAmount('FR', '2025', 'donations', 200);
            await declarationService.setAmount('FR', '2025', 'donations', 50, 'partner');
            await declarationService.confirm('2025', FR, 'income', true, 'partner');
            const mine = await declarationService.load('2025', FR);
            const theirs = await declarationService.load('2025', FR, 'partner');
            expect([amountOf(mine, 'donations'), amountOf(theirs, 'donations')]).toEqual([200, 50]);
            expect(statuses(mine)).toEqual([['own', 'none'], ['partner', 'started']]);
        });

        it('falls back to the first one when the year has no such return any more', async () => {
            await householdService.save('FR', '2025', married);
            const prepared = await declarationService.load('2025', FR, 'partner');
            expect(prepared.returnId).toBe('own');
            expect(prepared.returns).toHaveLength(1);
        });

        it('splits the year of a death between its two returns, by date or by days', async () => {
            await householdService.save('FR', '2025', { ...married, year: { ...married.year, status: 'widowed', deathDate: '2025-04-10', lastUnion: 'married' } });
            vi.spyOn(db, 'getUnifiedTransactions').mockReturnValue([
                interest('t1', 'mine', 100), { ...interest('t2', 'mine', 45), transactionDate: '2025-06-01T00:00:00Z' }, { ...interest('t3', 'ours', 10), transactionDate: '2025-06-01T00:00:00Z' },
            ]);
            await salary('FR', '2025', 36_500);
            await salary('FR', '2025', 9_000, 'partner');
            await earnedIncomeService.addLine({ jurisdiction: 'FR', taxYear: '2025', kind: 'pension', label: 'Fund', amount: 5_000, source: 'manual', periodStart: '2025-05-01', periodEnd: '2025-12-31' });
            const before = await declarationService.load('2025', FR);
            const after = await declarationService.load('2025', FR, 'after');
            expect(before.returns.map(({ id }) => id)).toEqual(['before', 'after']);
            // 100 days, then 265; what the person who died received stays whole
            expect([amountOf(before, 'salaries'), amountOf(before, 'salaries_spouse'), amountOf(before, 'pensions')]).toEqual([10_000, 9_000, undefined]);
            expect([amountOf(after, 'salaries'), amountOf(after, 'pensions')]).toEqual([26_500, 5_000]);
            expect([amountOf(before, 'other_investment_income'), amountOf(after, 'other_investment_income')]).toEqual([100, 55]);
            expect(before.report.period).toEqual({ start: '2025-01-01', end: '2025-04-10' });
            expect(before.declaration.checks.map(({ key }) => key)).toContain('splitByDays');
        });

        it('counts who takes the children on both returns', async () => {
            const kid = { id: 'lou', relation: 'child' as const, name: 'Lou', birthDate: '2015-01-01' };
            await householdService.save('FR', '2025', { members: [...cohabiting.members, kid], year: { ...cohabiting.year, dependants: [{ memberId: 'lou', care: 'full', childOf: 'both' }] } });
            await salary('FR', '2025', 20_000);
            await salary('FR', '2025', 60_000, 'partner');
            const { declaration } = await declarationService.load('2025', FR);
            expect(declaration.choices.find(({ id }) => id === 'children')).toMatchObject({ chosen: 'self', best: 'partner' });
        });
    });

    it('gives a British adult their own accounts, and half of what is shared', async () => {
        await householdService.save('UK', '2025-26', { ...married, year: { ...married.year } });
        await salary('UK', '2025-26', 20_000);
        await salary('UK', '2025-26', 11_500, 'partner');
        await rentalYearService.save({ jurisdiction: 'UK', taxYear: '2025-26', name: 'Flat', kind: 'let', holderId: 'joint', amounts: { rents: 8_000 } });
        const prepared = await declarationService.load('2025-26', UK);
        // Interest paid by a French bank to a British resident is foreign interest
        expect(amountOf(prepared, 'foreign_interest_small')).toBe(130);
        expect(amountOf(prepared, 'property_income')).toBe(4_000);
        expect(prepared.declaration.choices.map(({ id }) => id)).toEqual(['marriageAllowance', 'letting']);
    });

    it('keeps what the user types, and forgets it on demand', async () => {
        await salary('FR', '2025', 30_000);
        expect(await declarationService.setAmount('FR', '2025', 'donations', 200)).toBe(true);
        expect(amountOf(await declarationService.load('2025', FR), 'donations')).toBe(200);
        expect(await declarationService.setAmount('FR', '2025', 'donations', -3)).toBe(false);
        expect(await declarationService.setAmount('FR', '2025', 'anything', 3)).toBe(false);
        await declarationService.setAmount('FR', '2025', 'donations', null);
        expect(amountOf(await declarationService.load('2025', FR), 'donations')).toBeUndefined();
    });

    it('keeps an option, and goes back to the cheapest', async () => {
        // Enough interest for its tax to be collected: nothing is asked for a small amount
        vi.spyOn(db, 'getUnifiedTransactions').mockReturnValue([interest('t1', 'mine', 2_000)]);
        await salary('FR', '2025', 9_000);
        const chosen = async () => (await declarationService.load('2025', FR)).declaration.choices.find(({ id }) => id === 'investments')?.chosen;
        expect(await chosen()).toBe('scale');
        await declarationService.choose('2025', FR, 'investments', 'flat');
        expect(await chosen()).toBe('flat');
        await declarationService.choose('2025', FR, 'investments', null);
        expect(await chosen()).toBe('scale');
    });

    it('confirms a step, and opens it again when its figures change', async () => {
        await salary('FR', '2025', 30_000);
        const statusOf = async (id: string) => (await declarationService.load('2025', FR)).progress.steps.find(step => step.id === id)?.status;
        expect((await declarationService.load('2025', FR)).progress).toMatchObject({ state: 'none', confirmed: 0 });
        await declarationService.confirm('2025', FR, 'income');
        await declarationService.confirm('2025', FR, 'charges');
        expect(await statusOf('income')).toBe('confirmed');
        await salary('FR', '2025', 500);
        expect(await statusOf('income')).toBe('changed');
        expect(await statusOf('charges')).toBe('confirmed');
        expect((await declarationService.load('2025', FR)).progress).toMatchObject({ state: 'started', confirmed: 1 });
        await declarationService.confirm('2025', FR, 'charges', false);
        expect(await statusOf('charges')).toBe('todo');
    });

    it('does not send back to the documents for what a later step adds, only for a document that is now awaited (TGLA-386)', async () => {
        const statusOf = async (id: string) => (await declarationService.load('2025', FR)).progress.steps.find(step => step.id === id)?.status;
        await declarationService.confirm('2025', FR, 'documents');
        await salary('FR', '2025', 30_000);
        expect(await statusOf('documents')).toBe('confirmed');
        await rentalYearService.save({ jurisdiction: 'FR', taxYear: '2025', name: 'Flat', kind: 'unfurnished', amounts: { insurance: 100 } });
        expect(await statusOf('documents')).toBe('changed');
    });

    it('stays ready when another option is picked at the step made for it', async () => {
        await salary('FR', '2025', 30_000);
        await rentalYearService.save({ jurisdiction: 'FR', taxYear: '2025', name: 'Flat', kind: 'unfurnished', amounts: { rents: 6_000, propertyTax: 4_000 } });
        const { declaration } = await declarationService.load('2025', FR);
        const rental = declaration.choices.find(({ id }) => id === 'unfurnished');
        expect(rental).toBeDefined();
        for (const step of ['household', 'documents', 'income', 'charges', 'checks'] as const) await declarationService.confirm('2025', FR, step);
        await declarationService.choose('2025', FR, rental!.id, rental!.options.find(({ value }) => value !== rental!.chosen)!.value);
        const { progress } = await declarationService.confirm('2025', FR, 'best');
        expect(progress.steps.filter(({ status }) => status !== 'confirmed')).toEqual([]);
        expect(progress.state).toBe('ready');
    });

    it('is ready once every step is confirmed, and says since when', async () => {
        await salary('FR', '2025', 30_000);
        let { progress } = await declarationService.load('2025', FR);
        for (const { id } of progress.steps) progress = (await declarationService.confirm('2025', FR, id)).progress;
        expect(progress.state).toBe('ready');
        expect(progress.completedAt).toMatch(/^\d{4}-\d{2}-\d{2}/);
        await declarationService.setAmount('FR', '2025', 'donations', 50);
        ({ progress } = await declarationService.load('2025', FR));
        expect(progress.state).toBe('started');
        expect(progress.completedAt).toBeUndefined();
    });

    it('survives a damaged store', async () => {
        appStorage.setItem(DECLARATIONS_STORAGE_KEY, '{"items":[{"id":"x","jurisdiction":"FR","taxYear":"2025"}]}');
        expect((await declarationService.load('2025', FR)).answers).toEqual({ amounts: {}, keepApp: [], choices: {} });
    });
});
