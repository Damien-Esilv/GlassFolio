/**
 * AI tools of Epic E59 (TGLA-394): every family situation, money received once, and the tax rates. The assistant and MCP
 * clients do what the pages do, in their words, and nothing changes without the user's approval.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FiscalProfile } from '../../../../../src/types/types.backend';

const stored = vi.hoisted(() => ({ user: null as { id: string; preferences: { fiscalProfile?: unknown } } | null }));
vi.mock('../../../../../src/services/repositories', async importOriginal => {
    const actual = await importOriginal<typeof import('../../../../../src/services/repositories')>();
    return { ...actual, userRepository: { ...actual.userRepository, getUser: async () => stored.user } };
});
vi.mock('../../../../../src/services/db', async original => ({ ...(await original<object>()), delay: () => Promise.resolve(), isRealUserVaultActive: () => true }));
vi.mock('../../../../../src/services/tax/collect/historicalRates', () => ({ loadTaxRates: async () => ({ lookup: () => ({ rate: 1, estimated: false }), fetchMissing: async () => false, keep: () => undefined }) }));

import '../../../../../src/services/tax/taxI18n';
import { aiToolRegistry } from '../../../../../src/services/ai/aiToolRegistry';
import { registerAllStandardTools } from '../../../../../src/services/ai/tools';
import { db } from '../../../../../src/services/db';
import { householdService } from '../../../../../src/services/tax/household/householdService';
import { resolveRegistryEntry } from '../../../../../src/services/tax/registry/loadRegistry';
import { writeRates, type RateChange } from '../../../../../src/services/tax/registry/rateCorrections';
import { taxRateService } from '../../../../../src/services/tax/registry/taxRateService';
import { taxReportService } from '../../../../../src/services/tax/taxReportService';
import { windfallService } from '../../../../../src/services/tax/windfall/windfallService';
import { cardOf } from './approvalCard';

const FR = { jurisdiction: 'FR', byJurisdiction: { FR: { fiscalShares: 1, hasOpted2OP: false } } } as FiscalProfile;
const run = async <T = Record<string, unknown>>(name: string, params: Record<string, unknown> = {}, language: 'en' | 'fr' = 'en'): Promise<T> =>
    await aiToolRegistry.getTool(name)!.execute(params, { language }) as T;
const read = (name: string, params: Record<string, unknown>, language: 'en' | 'fr' = 'fr'): string[] =>
    cardOf(name, params, language).map(({ label, values }) => `${label} : ${values.join(' | ')}`);
const household = (params: Record<string, unknown>) => run('set_household', { taxYear: '2025', ...params });
const yearOf = () => householdService.yearOf('FR', '2025');

beforeEach(() => {
    localStorage.clear();
    aiToolRegistry.clear();
    registerAllStandardTools();
    stored.user = { id: 'u', preferences: { fiscalProfile: FR } };
    taxReportService.clearCache();
    for (const method of ['getUnifiedTransactions', 'getAccounts', 'getInstitutes', 'getInstruments'] as const) vi.spyOn(db, method).mockReturnValue([]);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('every family situation', () => {
    it('describes a couple living together, whose returns are two', async () => {
        const saved = await household({ status: 'single', cohabiting: true, partner: { name: 'Alex', birthDate: '2003-05-01', studying: true }, people: [{ name: 'Lou', birthDate: '2024-02-03', care: 'full', childOf: 'both', claimedBy: 'partner' }] });
        expect(saved).toMatchObject({ success: true, returns: ['own', 'partner'] });
        expect(yearOf()).toMatchObject({ cohabiting: true, partnerStudying: true, dependants: [{ care: 'full', childOf: 'both', claimedBy: 'partner' }] });
        await run('set_earned_income', { taxYear: '2025', mode: 'replace', lines: [{ kind: 'salary', label: 'ACME', amount: 30_000 }, { kind: 'salary', label: 'Globex', amount: 20_000, memberId: 'partner' }] });
        const mine = await run<{ returnId: string; returns: unknown[]; amounts: Array<{ concept: string; amount: number }> }>('get_declaration_progress', { taxYear: '2025' });
        const theirs = await run<typeof mine>('get_declaration_progress', { taxYear: '2025', returnId: 'partner' });
        expect(mine.returns).toEqual([expect.objectContaining({ returnId: 'own' }), expect.objectContaining({ returnId: 'partner', name: 'Alex' })]);
        expect([mine, theirs].map(({ returnId, amounts }) => [returnId, amounts.find(({ concept }) => concept === 'salaries')?.amount])).toEqual([['own', 30_000], ['partner', 20_000]]);
    });

    it('fills, compares and confirms the return that is named', async () => {
        await household({ cohabiting: true, partner: { name: 'Alex' } });
        await run('set_earned_income', { taxYear: '2025', mode: 'replace', lines: [{ kind: 'salary', label: 'Globex', amount: 20_000, memberId: 'partner' }] });
        expect(await run('set_declaration_amount', { taxYear: '2025', returnId: 'partner', concept: 'donations', amount: 100 })).toMatchObject({ success: true, amount: 100 });
        const amounts = async (returnId: string) => (await run<{ amounts: Array<{ concept: string }> }>('get_declaration_progress', { taxYear: '2025', returnId })).amounts.map(({ concept }) => concept);
        expect(await amounts('partner')).toContain('donations');
        expect(await amounts('own')).not.toContain('donations');
        expect(await run('confirm_declaration_item', { taxYear: '2025', returnId: 'partner', step: 'income' })).toMatchObject({ success: true, confirmed: 1 });
        expect(await run('get_declaration_progress', { taxYear: '2025' })).toMatchObject({ confirmed: 0 });
        expect(await run('get_best_declaration', { taxYear: '2025', returnId: 'partner' })).toMatchObject({ success: true, returnId: 'partner', complete: true });
        expect(await run('get_best_declaration', { taxYear: '2025', returnId: 'after' })).toEqual({ success: false, error: 'unknown_return', supported: ['own', 'partner'] });
    });

    it('says which child each parent counts in a shared option', async () => {
        const child = (name: string, birthDate: string) => ({ name, birthDate, care: 'full', childOf: 'both' });
        await household({ cohabiting: true, partner: { name: 'Alex' }, people: [child('Lou', '2015-01-01'), child('Sam', '2017-01-01')] });
        await run('set_earned_income', { taxYear: '2025', mode: 'replace', lines: [{ kind: 'salary', label: 'A', amount: 60_000 }, { kind: 'salary', label: 'B', amount: 60_000, memberId: 'partner' }] });
        const { choices } = await run<{ choices: Array<{ choice: string; options: Array<{ option: string; childrenCountedOn?: string[] }> }> }>('get_best_declaration', { taxYear: '2025' });
        const split = choices.find(({ choice }) => choice === 'children')!.options.find(({ option }) => option === 'split')!;
        expect(split.childrenCountedOn).toHaveLength(2);
        expect(split.childrenCountedOn!.join()).toMatch(/Lou.*Sam/);
    });

    it('keeps the date of a separation, and of a death', async () => {
        await household({ status: 'married', partner: { name: 'Alex' } });
        expect(await household({ status: 'divorced', separationDate: '2025-06-14' })).toMatchObject({ success: true });
        expect(yearOf()).toMatchObject({ status: 'divorced', separationDate: '2025-06-14' });
        expect(await household({ status: 'widowed', deathDate: '2025-09-02', lastUnion: 'married' })).toMatchObject({ success: true, returns: ['before', 'after'] });
        expect(yearOf()).toMatchObject({ status: 'widowed', deathDate: '2025-09-02', lastUnion: 'married' });
        expect(yearOf()).not.toHaveProperty('separationDate');
    });

    it('starts again with somebody else, without mixing them up with the former partner', async () => {
        await household({ status: 'married', partner: { name: 'Alex' }, people: [{ name: 'Noa', birthDate: '2015-01-01', childOf: 'partner' }, { name: 'Lou', birthDate: '2016-01-01', childOf: 'both' }] });
        expect(await household({ status: 'married', partner: { someoneNew: true, name: 'Camille' } })).toMatchObject({ success: true });
        expect(householdService.members().filter(({ relation }) => relation === 'partner').map(({ name }) => name).sort()).toEqual(['Alex', 'Camille']);
        const { partnerId, dependants } = yearOf()!;
        expect(householdService.members().find(({ id }) => id === partnerId)?.name).toBe('Camille');
        // The former partner's own child leaves; the child of both stays with the user
        const lou = householdService.members().find(({ name }) => name === 'Lou')!.id;
        expect(dependants.map(({ memberId, childOf }) => [memberId, childOf])).toEqual([[lou, undefined]]);
        expect(await household({ partner: { id: 'partner' } })).toMatchObject({ success: true });
        expect(yearOf()?.partnerId ?? 'partner').toBe('partner');
        expect(await household({ partner: { id: lou } })).toEqual({ success: false, error: 'unknown_person' });
    });

    it('lets a student couple be on the parents\' return', async () => {
        expect(await household({ status: 'married', birthDate: '2003-02-01', studying: true, partner: { name: 'Alex', birthDate: '2002-01-01' }, filing: 'attached' })).toMatchObject({ success: true });
        expect(yearOf()).toMatchObject({ filing: 'attached', status: 'married' });
    });

    it('refuses a partner when the situation has none, and a date out of the year', async () => {
        expect(await household({ status: 'single', partner: { name: 'Alex' } })).toEqual({ success: false, error: 'partner_without_couple' });
        expect(await household({ status: 'divorced', separationDate: '2023-01-01' })).toEqual({ success: false, error: 'invalid_date' });
    });

    it('names the new answers in the words of the page', () => {
        expect(read('set_household', { cohabiting: true, partnerStatus: 'divorced', people: [{ name: 'Lou', childOf: 'both', claimedBy: 'shared' }] })).toEqual([
            expect.stringMatching(/ : Oui$/), expect.stringMatching(/ : Divorcé/), expect.stringMatching(/Lou/),
        ]);
        expect(read('set_household', { people: [{ name: 'Lou', childOf: 'both', claimedBy: 'shared' }] })[0]).not.toMatch(/both|shared/);
        expect(read('confirm_declaration_item', { returnId: 'partner', step: 'income' })[0]).not.toMatch(/returnId|partner/);
    });
});

describe('money received once', () => {
    const gift = { date: '2025-03-02', kind: 'cash_gift', amount: 20_000, tie: 'grandparent', from: 'Mamie' };

    it('records a gift and says what to declare, by when', async () => {
        const saved = await run<{ id: string; advice: Record<string, unknown> }>('record_windfall', gift);
        expect(saved).toMatchObject({ success: true, taxYear: '2025', advice: { kind: 'cash_gift', from: 'Mamie', officialUrl: expect.stringMatching(/^https:/) } });
        expect(JSON.stringify(saved)).not.toMatch(/\{\{|tax:|windfall\./);
        const { moneyReceivedOnce } = await run<{ moneyReceivedOnce: Array<{ id: string; amount: number }> }>('get_declaration_progress', { taxYear: '2025' });
        expect(moneyReceivedOnce).toEqual([expect.objectContaining({ id: saved.id, amount: 20_000 })]);
    });

    it('changes one, keeps what is not mentioned, and removes it', async () => {
        const { id } = await run<{ id: string }>('record_windfall', gift);
        expect(await run('record_windfall', { id, amount: 25_000, declared: true })).toMatchObject({ success: true, id, advice: { amount: 25_000, from: 'Mamie', declared: true } });
        expect(await run('record_windfall', { id, remove: true })).toEqual({ success: true, removed: id });
        expect(windfallService.ofYear('FR', '2025')).toEqual([]);
        expect(await run('record_windfall', { id: 'nope', amount: 1 })).toEqual({ success: false, error: 'not_found' });
    });

    it('asks for what decides, and refuses a kind the country does not have', async () => {
        expect(await run('record_windfall', { ...gift, tie: undefined })).toMatchObject({ success: false, error: 'missing_tie', supported: expect.arrayContaining(['parent']) });
        expect(await run('record_windfall', { ...gift, kind: 'treasure' })).toMatchObject({ success: false, error: 'invalid_kind', supported: expect.arrayContaining(['cash_gift', 'gambling']) });
        expect(await run('record_windfall', { ...gift, memberId: 'nobody' })).toMatchObject({ success: false, error: 'unknown_person' });
    });

    it('gives the transfers nothing explains, and sets one aside', async () => {
        vi.spyOn(windfallService, 'unexplained').mockResolvedValue([{ id: 'op-1', date: '2025-05-05', amount: 9_000, label: 'VIREMENT', merchantKey: 'v', categoryId: 'other' }]);
        expect(await run('get_declaration_progress', { taxYear: '2025' })).toMatchObject({ moneyToExplain: [{ operationId: 'op-1', date: '2025-05-05', amount: 9_000, label: 'VIREMENT' }] });
        const ignore = vi.spyOn(windfallService, 'ignore');
        expect(await run('record_windfall', { operationId: 'op-1', date: '2025-05-05', amount: 9_000, nothingToDeclare: true })).toEqual({ success: true, ignored: 'op-1' });
        expect(ignore).toHaveBeenCalledWith('FR', { id: 'op-1', date: '2025-05-05', amount: 9_000 });
    });
});

describe('tax rates', () => {
    const change = (over: Partial<RateChange> = {}): RateChange => ({
        id: 'official:FR:2026:crypto.exemptionThreshold', jurisdiction: 'FR', taxYear: '2026', path: 'crypto.exemptionThreshold', origin: 'official', state: 'proposed', value: 350, previous: 305,
        sourceUrl: 'https://api.fr.openfisca.org/latest/parameter/x', effectiveFrom: '2026-01-01', recordedAt: '2026-12-24T10:00:00.000Z', ...over,
    });
    const threshold = () => resolveRegistryEntry('FR', '2026')!.entry.params.crypto.exemptionThreshold.value;

    it('says when the rates were checked and what changed, with the effect on the tax', async () => {
        writeRates({ items: [change()], checks: { FR: { checkedAt: '2026-12-24T10:00:00.000Z', attemptedAt: '2026-12-24T10:00:00.000Z', reachable: true } } });
        const status = await run('get_tax_rate_status');
        expect(status).toMatchObject({
            success: true, jurisdiction: 'FR', automaticCheck: true, lastCheck: '2026-12-24T10:00:00.000Z', followedAutomatically: expect.any(Number),
            changes: [{ taxYear: '2026', path: 'crypto.exemptionThreshold', name: 'Sales of the year exempt up to', state: 'waiting_for_the_user', before: '€305', now: '€350', source: expect.stringMatching(/^https:/), taxBefore: expect.any(Number), taxAfter: expect.any(Number) }],
        });
        stored.user = { id: 'u', preferences: {} };
        expect(await run('get_tax_rate_status')).toEqual({ success: false, error: 'profile_missing' });
    });

    it('uses an official rate, then goes back', async () => {
        writeRates({ items: [change()] });
        expect(await run('set_tax_rate', { taxYear: '2026', path: 'crypto.exemptionThreshold', action: 'use_official' })).toMatchObject({ success: true, now: '€350' });
        expect(threshold()).toBe(350);
        expect(await run('set_tax_rate', { taxYear: '2026', path: 'crypto.exemptionThreshold', action: 'undo' })).toMatchObject({ success: true, now: '€305' });
        expect(threshold()).toBe(305);
        expect(await run('set_tax_rate', { taxYear: '2026', path: 'pea.depositCap', action: 'undo' })).toEqual({ success: false, error: 'not_found' });
    });

    it('corrects a rate with its source, and refuses anything else', async () => {
        const correct = (over: Record<string, unknown>) => run('set_tax_rate', { taxYear: '2026', path: 'crypto.exemptionThreshold', action: 'correct', value: 400, sourceUrl: 'https://www.legifrance.gouv.fr/x', ...over });
        expect(await correct({ sourceUrl: undefined })).toEqual({ success: false, error: 'invalid_source' });
        expect(await correct({ path: 'crypto.moon' })).toMatchObject({ success: false, error: 'unknown_rate' });
        expect(await correct({ path: 'pfu.incomeTax', value: 12.8 })).toEqual({ success: false, error: 'invalid_value' });
        expect(await correct({})).toMatchObject({ success: true, now: '€400' });
        const brackets = [{ startsAt: 0, rate: 0 }, { startsAt: 12_000, rate: 0.11 }, { startsAt: 30_000, rate: 0.3 }, { startsAt: 84_000, rate: 0.41 }, { startsAt: 181_000, rate: 0.45 }];
        expect(await correct({ path: 'incomeTax.brackets', value: undefined, bands: brackets })).toMatchObject({ success: true });
        expect(resolveRegistryEntry('FR', '2026')!.entry.params.incomeTax.brackets.value[1]).toEqual({ from: 12_000, to: 30_000, rate: 0.11 });
    });

    it('asks the official sources on demand', async () => {
        const check = vi.spyOn(taxRateService, 'check').mockResolvedValue({ state: 'done', applied: 1, proposed: 0, failed: 0 });
        expect(await run('set_tax_rate', { action: 'check_now' })).toEqual({ success: true, checked: { state: 'done', applied: 1, proposed: 0, failed: 0 } });
        expect(check).toHaveBeenCalledWith('FR', { force: true });
    });

    it('is approved by a human, in words', () => {
        for (const name of ['record_windfall', 'set_tax_rate']) expect(aiToolRegistry.getTool(name)?.requiresConfirmation, name).toBe(true);
        expect(aiToolRegistry.getTool('get_tax_rate_status')?.requiresConfirmation).toBeFalsy();
        expect(read('set_tax_rate', { taxYear: '2026', path: 'crypto.exemptionThreshold', action: 'correct', value: 400, sourceUrl: 'https://x.gouv.fr' })).toEqual([
            'Année fiscale : 2026', "Taux : Ventes de l'année exonérées jusqu'à", expect.stringMatching(/ : /), expect.stringMatching(/400/), expect.stringMatching(/https:\/\/x\.gouv\.fr/),
        ]);
        expect(read('record_windfall', { kind: 'cash_gift', tie: 'grandparent', amount: 20000 })).toEqual([expect.stringContaining("Don"), expect.not.stringContaining('grandparent'), 'Montant : 20000']);
    });

    it('has words in both languages for every parameter', () => {
        const keysOf = (schema: { properties?: Record<string, unknown>; items?: unknown }): string[] => [
            ...Object.entries(schema.properties ?? {}).flatMap(([key, value]) => [key, ...keysOf(value as object)]), ...(schema.items ? keysOf(schema.items as object) : []),
        ];
        for (const name of ['record_windfall', 'set_tax_rate']) {
            const tool = aiToolRegistry.getTool(name)!;
            for (const language of ['en', 'fr'] as const) {
                const params = Object.fromEntries([...new Set(keysOf(tool.parameters as object))].map(key => [key, 'x']));
                expect(cardOf(name, params, language).filter(({ label }) => label in params), `${name} ${language}`).toEqual([]);
            }
        }
    });
});
