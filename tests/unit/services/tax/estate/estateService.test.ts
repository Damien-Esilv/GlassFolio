/** The estates kept in the vault: the household's, which follows its accounts, and those of relatives (Epic E60 — TGLA-432). */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const portfolio = vi.hoisted(() => ({ positions: vi.fn(), loans: vi.fn() }));
const vault = vi.hoisted(() => ({ real: true }));
vi.mock('../../../../../src/services/portfolioService', () => ({ portfolioService: { getPositions: portfolio.positions } }));
vi.mock('../../../../../src/services/liabilities/liabilityService', () => ({ liabilityService: { list: portfolio.loans } }));
vi.mock('../../../../../src/services/db', async original => ({ ...(await original<object>()), delay: () => Promise.resolve(), isRealUserVaultActive: () => vault.real }));

import { db } from '../../../../../src/services/db';
import { appStorage } from '../../../../../src/services/storage/appStorage';
import { currencyService } from '../../../../../src/services/currencyService';
import { localDay } from '../../../../../src/services/portfolio/valuationHistory';
import { ESTATE_STORAGE_KEY, estateDay, estateService, HOUSEHOLD_CASE, type EstateCase } from '../../../../../src/services/tax/estate/estateService';
import type { EstateFile } from '../../../../../src/services/tax/estate/estate';
import { emptyHouseholdYear, PARTNER_ID } from '../../../../../src/services/tax/household/household';
import { HOUSEHOLD_STORAGE_KEY } from '../../../../../src/services/tax/household/householdService';
import { WINDFALLS_STORAGE_KEY } from '../../../../../src/services/tax/windfall/windfallService';
import type { Account, UnifiedTransaction } from '../../../../../src/types/types.backend';
import { loadDemoData } from '../../../../../src/services/demoData';

const FR = { jurisdiction: 'FR' } as const;
const year = String(new Date().getFullYear());
const account = (id: string, over: Partial<Account> = {}): Account => ({ id, instituteId: 'bank', name: id, type: 'investment', defaultCurrency: 'EUR', wrapperType: 'CTO', ...over } as Account);
const position = (accountId: string, marketValue: number, currency = 'EUR'): object => ({ id: `p-${accountId}`, symbol: accountId, instrument: accountId, accountId, marketValue, unrealizedPL: 0, currency, type: 'Stock' });
const paid = (accountId: string, day: string, amount: string): UnifiedTransaction => ({ id: `${accountId}-${day}`, accountId, type: 'DEPOSIT', assetSymbol: 'EUR', amountPrimary: amount, transactionDate: `${day}T00:00:00.000Z` } as UnifiedTransaction);

const household = async (): Promise<EstateCase> => (await estateService.list(FR))[0];
const save = async (item: EstateCase, change: Partial<EstateFile>): Promise<unknown> => estateService.save({ ...item, file: { ...item.file, ...change } });
const monique = async (over: object = {}): Promise<EstateCase> => {
    const added = await estateService.add(FR, { name: ' Monique ', tie: 'parent', ...over });
    if (!added.success) throw new Error(added.error);
    return added.saved;
};

describe('estateService', () => {
    beforeAll(loadDemoData);

    beforeEach(() => {
        vault.real = true;
        for (const key of [ESTATE_STORAGE_KEY, WINDFALLS_STORAGE_KEY]) appStorage.removeItem(key);
        appStorage.setItem(HOUSEHOLD_STORAGE_KEY, JSON.stringify({
            version: 1, members: [{ id: PARTNER_ID, relation: 'partner', name: 'Alex' }], years: { [`FR:${year}`]: { ...emptyHouseholdYear(), status: 'married', birthDate: '1980-02-03' } },
        }));
        vi.spyOn(db, 'getAccounts').mockReturnValue([account('cto'), account('av', { wrapperType: 'ASSURANCE_VIE' })]);
        vi.spyOn(db, 'getInstitutes').mockReturnValue([{ id: 'bank', name: 'Bank' }] as never);
        vi.spyOn(db, 'getInstruments').mockReturnValue([]);
        vi.spyOn(db, 'getUnifiedTransactions').mockReturnValue([paid('av', '2020-01-10', '700'), paid('cto', '2020-01-10', '99')]);
        vi.spyOn(currencyService, 'getExchangeRates').mockResolvedValue({ EUR: 1, USD: 0.5 });
        portfolio.positions.mockResolvedValue([position('cto', 1_000), position('av', 800, 'USD')]);
        portfolio.loans.mockResolvedValue([{ liability: { id: 'loan', name: 'Loan', currency: 'USD' }, remainingShare: 300 }]);
    });
    afterEach(() => { vi.restoreAllMocks(); });

    it("starts from the household's accounts, loans and people", async () => {
        const { id, file, known } = await household();
        expect(id).toBe(HOUSEHOLD_CASE);
        expect(file).toEqual(known);
        expect(file).toMatchObject({
            jurisdiction: 'FR', union: 'married', regime: 'community', main: { birthDate: '1980-02-03' }, partner: { name: 'Alex' },
            assets: [{ id: 'cto', label: 'Bank · cto', value: 1_000 }],
            contracts: [{ id: 'av', kind: 'life_insurance', value: 400, contributions: 700 }],
            debts: [{ id: 'loan', label: 'Loan', amount: 150 }],
        });
    });

    it('knows what the accounts have gained, in the currency of the country', async () => {
        portfolio.positions.mockResolvedValue([{ ...position('cto', 1_000, 'USD'), unrealizedPL: 300 }]);
        expect((await household()).file.assets).toMatchObject([{ id: 'cto', kind: 'investments', value: 500, gain: 150 }]);
    });

    it('keeps a correction, and follows the accounts for the rest', async () => {
        const item = await household();
        expect(await save(item, { regime: 'separation', assets: [{ ...item.file.assets[0], owner: 'main' }, { id: 'car', kind: 'other', label: ' Car ', value: 4_000.004 }] })).toMatchObject({ success: true });
        portfolio.positions.mockResolvedValue([position('cto', 1_500), position('av', 800, 'USD')]);
        const later = await household();
        expect(later.file).toMatchObject({ regime: 'separation', assets: [{ id: 'cto', value: 1_500, owner: 'main' }, { id: 'car', label: 'Car', value: 4_000 }] });
        expect(later.known.assets).toHaveLength(1);
        // An account that shows nothing today does not lose what was said of it
        portfolio.positions.mockResolvedValue([]);
        await save(await household(), { regime: 'separation' });
        portfolio.positions.mockResolvedValue([position('cto', 1_500)]);
        expect((await household()).file.assets[0]).toMatchObject({ id: 'cto', owner: 'main' });
        expect(await estateService.remove(HOUSEHOLD_CASE, 'FR')).toBe(true);
        expect((await household()).file.regime).toBe('community');
    });

    it('adds a relative, with the gifts already received from them', async () => {
        const gift = { jurisdiction: 'FR', kind: 'cash_gift', tie: 'parent', date: '2024-05-06', amount: 9_000, updatedAt: '' };
        appStorage.setItem(WINDFALLS_STORAGE_KEY, JSON.stringify({ version: 1, items: [{ ...gift, id: 'w1', taxYear: '2024', from: 'monique' }, { ...gift, id: 'w2', taxYear: '2024', from: 'Paul' }, { ...gift, id: 'w3', taxYear: '2024', from: 'Monique', kind: 'gambling' }] }));
        const added = await monique({ birthDate: '1950-01-01' });
        expect(added.file.main).toEqual({ name: 'Monique', birthDate: '1950-01-01' });
        expect(added.file.people).toEqual([{ id: added.self, name: '', relation: 'child', birthDate: '1980-02-03' }]);
        expect(added.file.gifts).toMatchObject([{ personId: added.self, date: '2024-05-06', amount: 9_000 }]);
        expect((await estateService.list(FR)).map(({ id, self }) => [id, self])).toEqual([[HOUSEHOLD_CASE, undefined], [added.id, added.self]]);
        // Another country has its own files
        expect(await estateService.list({ jurisdiction: 'UK', subdivisionId: 'scotland' })).toMatchObject([{ id: HOUSEHOLD_CASE, file: { region: 'scotland' } }]);
        await save(added, { assets: [{ id: 'house', kind: 'home', label: '', value: 200_000 }] });
        expect((await estateService.list(FR))[1]).toMatchObject({ id: added.id, self: added.self, file: { main: { name: 'Monique' }, assets: [{ id: 'house', value: 200_000 }] } });
        expect(await estateService.remove(added.id, 'FR')).toBe(true);
        expect(await estateService.list(FR)).toHaveLength(1);
    });

    it('lists relatives by name, whichever was changed last', async () => {
        await monique();
        await estateService.add(FR, { name: 'Alain', tie: 'uncle_aunt' });
        expect((await estateService.list(FR)).map(({ file }) => file.main.name)).toEqual([undefined, 'Alain', 'Monique']);
    });

    it('keeps the day of the death, past or to come; today when nothing is said', async () => {
        const item = await monique();
        const today = localDay();
        expect(estateDay(item.file)).toBe(today);
        for (const day of ['2025-11-03', '2041-01-01']) {
            await save(item, { day });
            expect(estateDay((await estateService.list(FR))[1].file)).toBe(day);
        }
        expect(await save(item, { day: '2025-02-31' })).toEqual({ success: false, error: 'invalid_date' });
    });

    it('marries under the regime the law gives, and forgets what no longer holds', async () => {
        const item = await monique();
        expect(await save(item, { union: 'married', partner: { name: 'Paul' } })).toMatchObject({ success: true, saved: { file: { regime: 'community', partner: { name: 'Paul' } } } });
        const alone = await save(item, { union: 'widowed', partner: { name: 'Paul' }, regime: 'community' });
        expect(alone).toMatchObject({ success: true });
        expect((alone as { saved: EstateCase }).saved.file).not.toHaveProperty('partner');
    });

    it('refuses what cannot be, and says where', async () => {
        const item = await monique();
        const asset = { id: 'a', kind: 'savings', label: '', value: 1 } as const;
        const refused = async (change: Partial<EstateFile>): Promise<unknown> => save(item, change);
        expect(await refused({ assets: [asset, { ...asset, id: 'b', value: -1 }] })).toEqual({ success: false, error: 'invalid_amount', at: 'b' });
        expect(await refused({ assets: [{ ...asset, value: Number.NaN }] })).toMatchObject({ error: 'invalid_amount' });
        expect(await refused({ assets: [{ ...asset, kind: 'investments', gain: -5 }] })).toEqual({ success: false, error: 'invalid_amount', at: 'a' });
        expect(await refused({ assets: [{ ...asset, kind: 'yacht' as 'savings' }] })).toEqual({ success: false, error: 'invalid_choice', at: 'a' });
        expect(await refused({ gifts: [{ id: 'g', personId: item.self ?? '', date: '2025-02-31', amount: 5 }] })).toEqual({ success: false, error: 'invalid_date', at: 'g' });
        expect(await refused({ main: { name: 'Monique', birthDate: '2999-01-01' } })).toEqual({ success: false, error: 'invalid_date' });
        expect(await refused({ regime: 'nothing' as 'community' })).toEqual({ success: false, error: 'invalid_choice' });
        expect(await refused({ region: 'texas' })).toEqual({ success: false, error: 'invalid_choice' });
        expect(await refused({ main: {} })).toEqual({ success: false, error: 'missing_name' });
        expect(await refused({ assets: Array.from({ length: 201 }, (_, index) => ({ ...asset, id: String(index) })) })).toEqual({ success: false, error: 'too_many' });
        expect(await estateService.add(FR, { name: ' ', tie: 'parent' })).toEqual({ success: false, error: 'missing_name' });
        expect((await estateService.list(FR))[1].file).toEqual(item.file);
    });

    it('keeps what was said of a thing: what it has gained, and the commitment signed on it', async () => {
        const assets = [{ id: 'a', kind: 'crypto', label: '', value: 10, gain: 4.004 }, { id: 'b', kind: 'business', label: '', value: 10, committed: true }, { id: 'c', kind: 'woodland', label: '', value: 10 }] as const;
        expect(await save(await monique(), { assets })).toMatchObject({ success: true });
        expect((await estateService.list(FR))[1].file.assets).toEqual([{ ...assets[0], gain: 4 }, assets[1], assets[2]]);
    });

    it('leaves out a file that was damaged, and never breaks on it', async () => {
        const items = [{ id: 'x', jurisdiction: 'FR' }, { id: 'y', jurisdiction: 'FR', changes: { facts: { main: { name: 'Zoe' } }, lines: {}, added: { assets: [{ id: 'a', kind: 'savings', label: '', value: 'a lot' }] } } }, { id: HOUSEHOLD_CASE, jurisdiction: 'FR', changes: { facts: { union: 7 }, lines: {}, added: {} } }];
        appStorage.setItem(ESTATE_STORAGE_KEY, JSON.stringify({ version: 1, items }));
        const cases = await estateService.list(FR);
        expect(cases.map(({ id }) => id)).toEqual([HOUSEHOLD_CASE]);
        expect(cases[0].file).toEqual(cases[0].known);
    });

    it('shows an invented relative in the demo, in both countries, and never in a real vault', async () => {
        expect(await estateService.list(FR)).toHaveLength(1);
        vault.real = false;
        for (const jurisdiction of ['FR', 'UK'] as const) {
            const [, relative] = await estateService.list({ jurisdiction });
            expect(relative.file.people.map(({ id }) => id)).toContain(relative.self);
            expect(relative.file.assets.length).toBeGreaterThan(0);
        }
    });
});
