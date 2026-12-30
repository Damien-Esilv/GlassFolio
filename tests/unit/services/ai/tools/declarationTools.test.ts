/**
 * Declaration tools (Epic E58 — TGLA-385): the assistant and MCP clients prepare the same return as the page, with the
 * same words and figures, and nothing changes without the user's approval.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Account, FiscalProfile, UnifiedTransaction } from '../../../../../src/types/types.backend';

const stored = vi.hoisted(() => ({ user: null as { id: string; preferences: { fiscalProfile?: unknown } } | null }));
vi.mock('../../../../../src/services/repositories', async importOriginal => {
    const actual = await importOriginal<typeof import('../../../../../src/services/repositories')>();
    return { ...actual, userRepository: { ...actual.userRepository, getUser: async () => stored.user } };
});
vi.mock('../../../../../src/services/db', async original => ({ ...(await original<object>()), delay: () => Promise.resolve(), isRealUserVaultActive: () => true }));
vi.mock('../../../../../src/services/tax/collect/historicalRates', () => ({ loadTaxRates: async () => ({ lookup: () => ({ rate: 1, estimated: false }), fetchMissing: async () => false, keep: () => undefined }) }));

import '../../../../../src/services/tax/taxI18n';
import enTax from '../../../../../locales/en/tax.json';
import { aiToolRegistry } from '../../../../../src/services/ai/aiToolRegistry';
import { registerAllStandardTools } from '../../../../../src/services/ai/tools';
import { db } from '../../../../../src/services/db';
import { appStorage } from '../../../../../src/services/storage/appStorage';
import { householdService } from '../../../../../src/services/tax/household/householdService';
import { taxReportService } from '../../../../../src/services/tax/taxReportService';
import { cardOf } from './approvalCard';

const FR = { jurisdiction: 'FR', byJurisdiction: { FR: { fiscalShares: 1, hasOpted2OP: false } } } as FiscalProfile;
const UK = { jurisdiction: 'UK', byJurisdiction: { UK: { otherTaxableIncome: 0, capitalLossesBroughtForward: 0 } } } as FiscalProfile;
const interest = (amount: number): UnifiedTransaction => ({
    id: 't1', ownerId: 'u', accountId: 'mine', batchId: 'b', rowHash: 't1', sourceOrigin: 'CSV', isSynthetic: false, isFiscal: true, sourceMode: 'history', transactionDate: '2025-04-10T00:00:00Z',
    type: 'INCOME', subType: 'INTEREST', rawType: 'INTEREST', rawLabel: '', amountPrimary: String(amount), assetSymbol: 'EUR', metadata: {}, createdAt: '', updatedAt: '', version: 1,
} as unknown as UnifiedTransaction);

interface Progress {
    state: string;
    steps: Array<{ step: string; title: string; status: string }>;
    duty: { status: string; title: string };
    household: { known: boolean; shares: number | null; people: Array<{ id: string; relation: string; name: string }> } & Record<string, unknown>;
    amounts: Array<Record<string, unknown> & { concept: string }>;
    emptyBoxes?: Array<{ concept: string; box: string; label: string }>;
    rentals: Array<Record<string, unknown> & { id: string }>;
    businesses: Array<Record<string, unknown> & { id: string }>;
    documents: Array<{ kind: string; title: string; received: boolean }>;
    pointsToCheck: Array<{ explanation: string }>;
}

const run = async <T = Record<string, unknown>>(name: string, params: Record<string, unknown> = {}, language: 'en' | 'fr' = 'en'): Promise<T> =>
    await aiToolRegistry.getTool(name)!.execute(params, { language }) as T;
const progress = (params: Record<string, unknown> = {}): Promise<Progress> => run<Progress>('get_declaration_progress', { taxYear: '2025', ...params });
const amountOf = async (concept: string) => (await progress()).amounts.find(item => item.concept === concept);
const salary = (amount: number, fields: Record<string, unknown> = {}) =>
    run('set_earned_income', { taxYear: '2025', mode: 'replace', lines: [{ kind: 'salary', label: 'ACME', amount, ...fields }] });

const CHANGING = ['set_household', 'set_account_holder', 'set_rental_year', 'set_business_year', 'set_declaration_amount', 'confirm_declaration_item'];
const TOOLS = ['get_declaration_progress', 'get_best_declaration', ...CHANGING];

describe('declaration AI tools', () => {
    let accounts: Account[];
    beforeEach(() => {
        aiToolRegistry.clear();
        registerAllStandardTools();
        for (const key of ['glassfolio_tax_declarations', 'glassfolio_household', 'glassfolio_earned_income', 'glassfolio_rental_income', 'glassfolio_business_income', 'glassfolio_tax_documents']) appStorage.removeItem(key);
        stored.user = { id: 'u', preferences: { fiscalProfile: FR } };
        taxReportService.clearCache();
        accounts = [{ id: 'mine', ownerId: 'u', instituteId: 'bank', name: 'Savings', type: 'savings', defaultCurrency: 'EUR', wrapperType: 'CTO' } as Account];
        vi.spyOn(db, 'getUnifiedTransactions').mockReturnValue([interest(2_000)]);
        vi.spyOn(db, 'getAccounts').mockImplementation(() => accounts);
        vi.spyOn(db, 'saveAccounts').mockImplementation(next => { accounts = next; });
        vi.spyOn(db, 'getInstitutes').mockReturnValue([{ id: 'bank', name: 'Banque', type: 'bank', country: 'FR' }] as never);
        vi.spyOn(db, 'getInstruments').mockReturnValue([]);
    });
    afterEach(() => { vi.restoreAllMocks(); });

    it('changes nothing without approval', () => {
        for (const name of CHANGING) expect(aiToolRegistry.getTool(name)?.requiresConfirmation, name).toBe(true);
        for (const name of ['get_declaration_progress', 'get_best_declaration']) expect(aiToolRegistry.getTool(name)?.requiresConfirmation, name).toBeFalsy();
    });

    it('asks for the country first, and refuses a year it does not have', async () => {
        // Whose account it is does not depend on a year or a country
        const yearly = TOOLS.filter(name => name !== 'set_account_holder');
        for (const name of yearly) expect(await run(name, { taxYear: '1999' }), name).toMatchObject({ success: false, error: 'unknown_tax_year' });
        stored.user = { id: 'u', preferences: {} };
        for (const name of yearly) expect(await run(name, { taxYear: '2025' }), name).toEqual({ success: false, error: 'profile_missing' });
    });

    it('says how far the return is, in the words of the page', async () => {
        await salary(30_000);
        const result = await progress();
        expect(result).toMatchObject({ success: true, jurisdiction: 'FR', taxYear: '2025', currency: 'EUR', state: 'none', household: { known: false } });
        expect(result.steps.map(({ step, status }) => [step, status])).toEqual(['household', 'documents', 'income', 'charges', 'checks', 'best'].map(step => [step, 'todo']));
        expect(result.duty.title).toBe(enTax.prepare.duty[result.duty.status as 'unknown'].title);
        expect(result.amounts.find(({ concept }) => concept === 'other_investment_income')).toMatchObject({ box: '2TR', amount: 2_000, source: 'app' });
        expect(result.pointsToCheck.length).toBeGreaterThan(0);
        expect(JSON.stringify(result)).not.toMatch(/\{\{|tax:|prepare\./);
        expect(result).not.toHaveProperty('emptyBoxes');
    });

    it('answers in French to a French reader', async () => {
        const result = await run<Progress>('get_declaration_progress', { taxYear: '2025' }, 'fr');
        expect(result.steps[0].title).toBe('Foyer');
    });

    it('gives the boxes that can still be filled, on request', async () => {
        const { emptyBoxes } = await progress({ search: 'donation' });
        expect(emptyBoxes!.map(({ box }) => box)).toContain('7UF');
        expect(emptyBoxes!.every(({ label }) => /donation/i.test(label))).toBe(true);
    });

    it('fills the household of a student, and keeps what is not mentioned', async () => {
        expect(await run('set_household', { taxYear: '2025', birthDate: '2004-03-12', studying: true })).toMatchObject({ success: true, shares: 1 });
        expect(await run('set_household', { taxYear: '2025', livesAlone: true, parents: { taxableIncome: 60_000, shares: 2.5, couple: true } })).toMatchObject({ success: true });
        expect(householdService.yearOf('FR', '2025')).toEqual({
            status: 'single', filing: 'own', dependants: [], birthDate: '2004-03-12', studying: true, livesAlone: true, parents: { taxableIncome: 60_000, shares: 2.5, couple: true },
        });
        await salary(9_000, { nature: 'student_job' });
        expect(await amountOf('salaries')).toMatchObject({ amount: 3_595 });
    });

    it('adds a partner and children, then updates one without losing the others', async () => {
        const first = await run<{ people: Array<{ id: string; name: string }> }>('set_household', {
            taxYear: '2025', status: 'married', partner: { name: 'Alex', birthDate: '1990-05-01' },
            people: [{ relation: 'child', name: 'Lou', birthDate: '2015-02-03', care: 'full' }, { relation: 'child', name: 'Sam', birthDate: '2018-02-03', care: 'full' }],
        });
        expect(first).toMatchObject({ success: true, shares: 3 });
        const lou = first.people.find(({ name }) => name === 'Lou')!.id;
        expect(await run('set_household', { taxYear: '2025', people: [{ id: lou, care: 'shared' }] })).toMatchObject({ success: true, shares: 2.75 });
        expect((await progress()).household.people.map(({ id, name }) => [id === 'partner', name])).toEqual([[true, 'Alex'], [false, 'Lou'], [false, 'Sam']]);
        // Out of this year's return, still known
        expect(await run('set_household', { taxYear: '2025', notDependants: [lou] })).toMatchObject({ success: true, shares: 2.5 });
        expect(householdService.members().map(({ name }) => name)).toEqual(['Alex', 'Lou', 'Sam']);
    });

    it('refuses a household that makes no sense, and changes nothing', async () => {
        expect(await run('set_household', { taxYear: '2025', birthDate: '2004-02-31' })).toEqual({ success: false, error: 'invalid_date' });
        expect(await run('set_household', { taxYear: '2025', people: [{ id: 'nobody', care: 'full' }] })).toEqual({ success: false, error: 'unknown_person' });
        expect(await run('set_household', { taxYear: '2025', people: [{ relation: 'child', name: 'Old', birthDate: '1980-01-01', care: 'attached' }] })).toMatchObject({ success: false, error: 'care_not_allowed', allowed: ['supported'] });
        expect(await run('set_household', { taxYear: '2025', birthDate: '1980-01-01', filing: 'attached' })).toEqual({ success: false, error: 'attachment_not_allowed' });
        expect(householdService.yearOf('FR', '2025')).toBeNull();
    });

    it('gives an account to someone of the household only', async () => {
        expect(await run('set_account_holder', { accountId: 'mine', holderId: 'partner' })).toEqual({ success: false, error: 'unknown_person', known: ['self'] });
        await run('set_household', { taxYear: '2025', status: 'married', partner: { name: 'Alex' } });
        expect(await run('set_account_holder', { accountId: 'mine', holderId: 'joint' })).toEqual({ success: true });
        expect(accounts[0].holderId).toBe('joint');
        expect(await run('set_account_holder', { accountId: 'other', holderId: 'joint' })).toEqual({ success: false, error: 'not_found' });
        await run('set_account_holder', { accountId: 'mine', holderId: 'self' });
        expect(accounts[0].holderId || 'self').toBe('self');
    });

    it('records the rents of a property, then corrects one figure', async () => {
        await salary(30_000);
        const saved = await run<{ id: string }>('set_rental_year', { taxYear: '2025', name: 'Studio', kind: 'unfurnished', amounts: { rents: 6_000, propertyTax: 700 } });
        expect(saved).toMatchObject({ success: true, name: 'Studio' });
        expect(await amountOf('micro_property_income')).toMatchObject({ box: '4BE', amount: 6_000, correctWith: 'set_rental_year' });
        await run('set_rental_year', { taxYear: '2025', id: saved.id, amounts: { rents: 6_600 } });
        const { rentals } = await progress();
        expect(rentals).toEqual([expect.objectContaining({ id: saved.id, name: 'Studio', kind: 'unfurnished', holderId: 'self', amounts: { rents: 6_600, propertyTax: 700 } })]);
        expect(await run('set_rental_year', { taxYear: '2025', id: 'nope', amounts: { rents: 1 } })).toEqual({ success: false, error: 'not_found' });
        expect(await run('set_rental_year', { taxYear: '2025', name: 'X', kind: 'lodger', amounts: { rents: 1 } })).toMatchObject({ success: false, error: 'invalid_kind', supported: expect.arrayContaining(['unfurnished']) });
        expect(await run('set_rental_year', { taxYear: '2025', name: 'X', kind: 'unfurnished', holderId: 'partner', amounts: { rents: 1 } })).toMatchObject({ success: false, error: 'unknown_person' });
    });

    it('records a micro-business, then corrects one figure and one answer (TGLA-413)', async () => {
        await salary(30_000);
        const saved = await run<{ id: string }>('set_business_year', { taxYear: '2025', name: 'Design', kind: 'micro', amounts: { liberal: 12_000 }, flags: ['flatTax'] });
        expect(saved).toMatchObject({ success: true, name: 'Design', taxYear: '2025', flags: ['flatTax'] });
        expect(await amountOf('flat_tax_liberal_receipts')).toMatchObject({ box: '5TE', amount: 12_000, correctWith: 'set_business_year' });
        await run('set_business_year', { taxYear: '2025', id: saved.id, amounts: { liberal: 13_000 } });
        await run('set_business_year', { taxYear: '2025', id: saved.id, flags: [] });
        const { businesses } = await progress();
        expect(businesses).toEqual([{ id: saved.id, name: 'Design', kind: 'micro', holderId: 'self', amounts: { liberal: 13_000 }, flags: [] }]);
        expect(await amountOf('micro_liberal_receipts')).toMatchObject({ box: '5HQ', amount: 13_000 });
        expect(await run('set_declaration_amount', { taxYear: '2025', concept: 'micro_liberal_receipts', amount: 1 })).toEqual({ success: false, error: 'computed_from_businesses' });
    });

    it('refuses a business the country does not know', async () => {
        expect(await run('set_business_year', { taxYear: '2025', id: 'nope', amounts: { liberal: 1 } })).toEqual({ success: false, error: 'not_found' });
        expect(await run('set_business_year', { taxYear: '2025', name: 'X', kind: 'trade', amounts: { turnover: 1 } })).toMatchObject({ success: false, error: 'invalid_kind', supported: expect.arrayContaining(['micro']) });
        expect(await run('set_business_year', { taxYear: '2025', name: 'X', kind: 'micro', amounts: { turnover: 1 } })).toMatchObject({ success: false, error: 'invalid_amount', supported: ['sales', 'services', 'liberal'] });
        expect(await run('set_business_year', { taxYear: '2025', name: 'X', kind: 'micro', amounts: {}, flags: ['accruals'] })).toMatchObject({ success: false, error: 'invalid_flag', supported: expect.arrayContaining(['flatTax']) });
        expect(await run('set_business_year', { taxYear: '2025', name: 'X', kind: 'micro', amounts: {}, holderId: 'partner' })).toMatchObject({ success: false, error: 'unknown_person' });
        expect(await run('set_business_year', { taxYear: '2025', name: 'X', kind: 'micro', amounts: {}, startDate: '2024-06-01' })).toMatchObject({ success: false, error: 'invalid_date' });
    });

    it('fills what only one country asks: a student loan, a residence, a veteran (TGLA-412, TGLA-415, TGLA-421)', async () => {
        await run('set_household', { taxYear: '2025', birthDate: '1945-02-01', veteran: true });
        expect(householdService.yearOf('FR', '2025')).toMatchObject({ veteran: true });
        expect((await progress()).household.shares).toBe(1.5);
        stored.user = { id: 'u', preferences: { fiscalProfile: UK } };
        await run('set_household', { taxYear: '2025-26', blind: true, studentLoan: { plan: 'plan2' }, residence: { status: 'arrived', date: '2025-09-01', newcomer: true } });
        await run('set_household', { taxYear: '2025-26', studentLoan: { postgraduate: true } });
        expect(householdService.yearOf('UK', '2025-26')).toMatchObject({ blind: true, studentLoan: { plan: 'plan2', postgraduate: true }, residence: { status: 'arrived', date: '2025-09-01', newcomer: true } });
        await run('set_household', { taxYear: '2025-26', blind: false, studentLoan: { plan: '', postgraduate: false }, residence: { status: '', newcomer: false } });
        const cleared = householdService.yearOf('UK', '2025-26');
        for (const fact of ['blind', 'studentLoan', 'residence']) expect(cleared, fact).not.toHaveProperty(fact);
        expect(await run('set_household', { taxYear: '2025-26', studentLoan: { plan: 'plan9' } })).toMatchObject({ success: false, error: 'invalid_plan', supported: expect.arrayContaining(['plan2']) });
    });

    it('types an amount in a box, and goes back to the app figure', async () => {
        await salary(30_000);
        expect(await run('set_declaration_amount', { taxYear: '2025', concept: 'other_investment_income', amount: 2_050 })).toMatchObject({ success: true, box: '2TR', amount: 2_050, source: 'manual' });
        expect(await amountOf('other_investment_income')).toMatchObject({ amount: 2_050, source: 'manual', appSays: 2_000 });
        expect(await run('set_declaration_amount', { taxYear: '2025', concept: 'other_investment_income', useAppFigure: true })).toMatchObject({ success: true, amount: 2_000, source: 'app' });
        expect(await run('set_declaration_amount', { taxYear: '2025', concept: 'donations', amount: -1 })).toEqual({ success: false, error: 'invalid_amount' });
        expect(await run('set_declaration_amount', { taxYear: '2025', concept: 'donations' })).toEqual({ success: false, error: 'invalid_amount' });
        expect(await run('set_declaration_amount', { taxYear: '2025', concept: 'nothing', amount: 1 })).toEqual({ success: false, error: 'unknown_box' });
        await run('set_rental_year', { taxYear: '2025', name: 'Studio', kind: 'unfurnished', amounts: { rents: 6_000 } });
        expect(await run('set_declaration_amount', { taxYear: '2025', concept: 'micro_property_income', amount: 1 })).toEqual({ success: false, error: 'computed_from_rentals' });
    });

    it('gives the cheapest way to file, what each option costs, and the tax line by line', async () => {
        await salary(9_000);
        const best = await run<{ choices: Array<{ choice: string; title: string; chosen: string; cheapest?: string; options: Array<{ option: string; label: string; total?: number }> }>; tax: { total: number; calculation: unknown[]; balance: number }; waysToPayLess: Array<{ title: string; how: string[] }>; disclaimer: string }>('get_best_declaration', { taxYear: '2025' });
        expect(best).toMatchObject({ success: true, complete: true });
        const investments = best.choices.find(({ choice }) => choice === 'investments')!;
        expect(investments).toMatchObject({ title: enTax.prepare.choices.investments.title, chosen: 'scale', cheapest: 'scale' });
        const [flat, scale] = ['flat', 'scale'].map(option => investments.options.find(item => item.option === option)!.total!);
        expect(scale).toBeLessThan(flat);
        expect(best.tax.total).toBe(scale);
        expect(best.tax.calculation.length).toBeGreaterThan(0);
        expect(JSON.stringify(best)).not.toMatch(/\{\{|tax:|prepare\./);
        expect(best.disclaimer).toBe(enTax.prepare.disclaimer);
    });

    it('does not announce a tax while the income of the year is unknown', async () => {
        const best = await run('get_best_declaration', { taxYear: '2025' });
        expect(best).toMatchObject({ success: true, complete: false });
        expect(best).not.toHaveProperty('tax');
    });

    it('confirms a step, and opens it again when the figures change', async () => {
        await salary(30_000);
        expect(await run('confirm_declaration_item', { taxYear: '2025', step: 'income' })).toMatchObject({ success: true, state: 'started', confirmed: 1 });
        await salary(31_000);
        expect((await progress()).steps.find(({ step }) => step === 'income')?.status).toBe('changed');
        expect(await run('confirm_declaration_item', { taxYear: '2025', step: 'income', confirmed: false })).toMatchObject({ success: true, confirmed: 0 });
        expect(await run('confirm_declaration_item', { taxYear: '2025', step: 'summary' })).toMatchObject({ success: false, error: 'unknown_step' });
    });

    it('takes an option of a choice, and goes back to the cheapest', async () => {
        await salary(9_000);
        const chosen = async () => (await run<{ choices: Array<{ choice: string; chosen: string }> }>('get_best_declaration', { taxYear: '2025' })).choices.find(({ choice }) => choice === 'investments')?.chosen;
        expect(await run('confirm_declaration_item', { taxYear: '2025', choice: 'investments', option: 'flat' })).toMatchObject({ success: true });
        expect(await chosen()).toBe('flat');
        await run('confirm_declaration_item', { taxYear: '2025', choice: 'investments', option: 'cheapest' });
        expect(await chosen()).toBe('scale');
        expect(await run('confirm_declaration_item', { taxYear: '2025', choice: 'investments', option: 'free' })).toMatchObject({ success: false, error: 'unknown_option', supported: expect.arrayContaining(['flat', 'scale', 'cheapest']) });
        expect(await run('confirm_declaration_item', { taxYear: '2025', choice: 'moon', option: 'flat' })).toMatchObject({ success: false, error: 'unknown_choice' });
        expect(await run('confirm_declaration_item', { taxYear: '2025' })).toEqual({ success: false, error: 'nothing_to_confirm' });
    });

    it('works for a British taxpayer', async () => {
        stored.user = { id: 'u', preferences: { fiscalProfile: UK } };
        await run('set_earned_income', { taxYear: '2025-26', mode: 'replace', lines: [{ kind: 'salary', label: 'ACME', amount: 40_000, taxWithheld: 5_486 }] });
        const result = await run<Progress>('get_declaration_progress', { taxYear: '2025-26' });
        expect(result).toMatchObject({ success: true, jurisdiction: 'UK', currency: 'GBP', household: { shares: null } });
        expect(await run('get_best_declaration', { taxYear: '2025-26' })).toMatchObject({ success: true, complete: true, currency: 'GBP' });
    });
});

describe('earned income of a household', () => {
    beforeEach(() => {
        aiToolRegistry.clear();
        registerAllStandardTools();
        for (const key of ['glassfolio_household', 'glassfolio_earned_income']) appStorage.removeItem(key);
        stored.user = { id: 'u', preferences: { fiscalProfile: FR } };
    });

    it('keeps the nature of a line and whose it is', async () => {
        expect(await salary(20_000, { memberId: 'partner' })).toEqual({ success: false, error: 'unknown_person' });
        await run('set_household', { taxYear: '2025', status: 'married', partner: { name: 'Alex' } });
        await run('set_earned_income', { taxYear: '2025', mode: 'replace', lines: [
            { kind: 'salary', label: 'ACME', amount: 9_000, nature: 'student_job' }, { kind: 'salary', label: 'Globex', amount: 20_000, memberId: 'partner' },
        ] });
        await run('set_earned_income', { taxYear: '2025', mode: 'add', lines: [], actualExpenses: 3_000, memberId: 'partner' });
        const { lines, actualExpensesByPerson } = await run<{ lines: Array<Record<string, unknown>>; actualExpensesByPerson: unknown }>('list_earned_income', { taxYear: '2025' });
        expect(lines).toEqual([expect.objectContaining({ label: 'Globex', memberId: 'partner' }), expect.objectContaining({ label: 'ACME', nature: 'student_job' })]);
        expect(actualExpensesByPerson).toEqual({ partner: 3_000 });
        expect(await salary(1, { nature: 'royalty' })).toEqual({ success: false, error: 'invalid_kind' });
    });
});

describe('what the user reads before approving', () => {
    beforeEach(async () => {
        aiToolRegistry.clear();
        registerAllStandardTools();
        for (const key of ['glassfolio_household', 'glassfolio_rental_income', 'glassfolio_business_income']) appStorage.removeItem(key);
        stored.user = { id: 'u', preferences: { fiscalProfile: FR } };
        vi.spyOn(db, 'getAccounts').mockReturnValue([{ id: 'mine', name: 'Livret' } as Account]);
        await run('set_household', { taxYear: '2025', status: 'married', partner: { name: 'Alex' }, people: [{ relation: 'child', name: 'Lou', birthDate: '2015-02-03', care: 'full' }] });
    });
    afterEach(() => { vi.restoreAllMocks(); });
    const read = (name: string, params: Record<string, unknown>, language: 'en' | 'fr' = 'fr'): string[] =>
        cardOf(name, params, language).map(({ label, values }) => `${label} : ${values.join(' | ')}`);

    it('names people, boxes, accounts and options instead of their ids', async () => {
        const lou = householdService.members().find(({ name }) => name === 'Lou')!.id;
        expect(read('set_household', { taxYear: '2025', status: 'married', people: [{ id: lou, care: 'shared' }], notDependants: [lou] })).toEqual([
            'Année fiscale : 2025', 'Situation : Marié(e)', 'Enfants et personnes à charge : Personne: Lou · Prise en charge: Garde alternée', 'Ne sont plus sur la déclaration : Lou',
        ]);
        expect(read('set_account_holder', { accountId: 'mine', holderId: 'partner' })).toEqual(['Compte : Livret', 'À qui est-il ? : Alex']);
        expect(read('set_declaration_amount', { taxYear: '2025', concept: 'donations', amount: 200 })).toEqual(['Année fiscale : 2025', expect.stringMatching(/^Case : 7UF · Dons/), 'Montant : 200']);
        expect(read('confirm_declaration_item', { choice: 'investments', option: 'scale' })).toEqual(['Choix : Titres, dividendes et intérêts', 'Option : Barème progressif (cocher 2OP)']);
        expect(read('confirm_declaration_item', { step: 'income', confirmed: false })).toEqual(['Étape : Revenus', 'Validé : Non']);
    });

    it('reads rents and income in words too', () => {
        expect(read('set_rental_year', { name: 'Studio', kind: 'unfurnished', amounts: { rents: 6000, propertyTax: 700 } })).toEqual([
            'Nom : Studio', 'Type : Location vide', 'Montants : Loyers encaissés: 6000 · Taxe foncière, sans les ordures ménagères: 700',
        ]);
        expect(read('set_earned_income', { taxYear: '2025', mode: 'add', lines: [{ kind: 'salary', label: 'ACME', amount: 9000, nature: 'student_job', memberId: 'partner' }] })[2])
            .toBe('Lignes : Type: Salaire · Libellé: ACME · Montant: 9000 · Nature: Job étudiant · Personne: Alex');
    });

    it('reads a business and the new facts of the household in words', () => {
        expect(read('set_business_year', { name: 'Design', kind: 'micro', amounts: { liberal: 12000 }, flags: ['flatTax'], startDate: '2025-03-01' })).toEqual([
            'Nom : Design', "Type : Micro-entreprise (auto-entrepreneur)", 'Montants : Activité libérale (BNC): 12000', "Réponses : J'ai choisi le versement libératoire", 'Date de début : 2025-03-01',
        ]);
        expect(read('set_household', { studentLoan: { plan: 'plan2' }, residence: { status: 'arrived', date: '2025-09-01' } })).toEqual([
            'Prêt étudiant : Plan: Plan 2 : Angleterre de 2012 à 2023, ou pays de Galles depuis 2012', "Où vous viviez : Situation: Je suis arrivé au Royaume-Uni · Date: 2025-09-01",
        ]);
    });

    it('hides nothing it does not know', () => {
        expect(read('set_household', { surprise: { deep: 'value' }, partner: { name: 'Alex' } })).toEqual(['surprise : deep: value', 'Votre conjoint : Nom: Alex']);
        expect(read('set_declaration_amount', { concept: 'unheard_of', amount: 1 })[0]).toBe('Case : unheard_of');
        expect(read('set_account_holder', { accountId: 'ghost', holderId: 'nobody' })).toEqual(['Compte : ghost', 'À qui est-il ? : nobody']);
    });

    it('has words in both languages for every parameter', () => {
        const keysOf = (schema: { properties?: Record<string, unknown>; items?: unknown }): string[] => [
            ...Object.entries(schema.properties ?? {}).flatMap(([key, value]) => [key, ...keysOf(value as object)]), ...(schema.items ? keysOf(schema.items as object) : []),
        ];
        for (const name of [...CHANGING, 'set_earned_income']) {
            const tool = aiToolRegistry.getTool(name)!;
            for (const language of ['en', 'fr'] as const) {
                const params = Object.fromEntries([...new Set(keysOf(tool.parameters as object))].map(key => [key, 'x']));
                expect(cardOf(name, params, language).filter(({ label }) => label in params), `${name} ${language}`).toEqual([]);
            }
        }
    });
});
