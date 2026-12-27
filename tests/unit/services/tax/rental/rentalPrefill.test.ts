/**
 * First figures of a rental sheet (Epic E57 — TGLA-398): the rents of the tenant named on the property, the interest of
 * the loans linked to it and what it cost, on a real vault. Never made up: what the app does not know stays empty.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../../src/services/db', async importOriginal => {
    const actual = await importOriginal<typeof import('../../../../../src/services/db')>();
    return { ...actual, delay: () => Promise.resolve() };
});
vi.mock('../../../../../src/services/currencyService', () => ({
    currencyService: { getExchangeRates: async (codes: string[]) => Object.fromEntries(codes.map(code => [code, 1])), convertAmount: (amount: number) => amount },
}));

import { db } from '../../../../../src/services/db';
import { liabilityService } from '../../../../../src/services/liabilities/liabilityService';
import { LocalAuthProvider } from '../../../../../src/services/security/authService';
import { vaultService } from '../../../../../src/services/security/vaultService';
import { prefillRental, rentalStarts } from '../../../../../src/services/tax/rental/rentalPrefill';
import { rentalYearService, RENTAL_YEARS_STORAGE_KEY } from '../../../../../src/services/tax/rental/rentalYearService';
import { loanCostsOf } from '../../../../../src/services/tax/rental/rentalYear';
import { appStorage } from '../../../../../src/services/storage/appStorage';
import type { RealEstateDetails } from '../../../../../src/types';
import type { UnifiedTransaction } from '../../../../../src/types/types.backend';

const row = (id: string, day: string, amount: string, label: string, over: Partial<UnifiedTransaction> = {}): UnifiedTransaction => ({
    id, ownerId: 'u', accountId: 'bank', instrumentId: 'eur', batchId: 'b', rowHash: `h-${id}`,
    sourceOrigin: 'FILE', isSynthetic: false, isFiscal: false, sourceMode: 'history',
    transactionDate: `${day}T10:00:00.000Z`, type: amount.startsWith('-') ? 'WITHDRAW' : 'DEPOSIT', rawType: 'x', label, rawLabel: label,
    amountPrimary: amount, assetSymbol: 'EUR', priceUnit: '1', quantity: amount.replace('-', ''),
    createdAt: day, updatedAt: day, version: 1, ...over,
});
const bought = (instrumentId: string, day: string, price: string, quantity = '1'): UnifiedTransaction =>
    row(`buy-${instrumentId}`, day, `-${price}`, 'Purchase', { accountId: 'homes', instrumentId, type: 'BUY', isFiscal: true, priceUnit: price, quantity });
const instrument = (id: string, details: Omit<RealEstateDetails, 'kind'>) =>
    ({ id, name: `Bien ${id}`, type: 'real_estate', marketIdentifier: { symbol: id.toUpperCase() }, denominationCurrency: 'EUR', details: { kind: 'real_estate', ...details } }) as never;
const held = (instrumentId: string, quantity = 1) => ({ id: `p-${instrumentId}`, instrumentId, symbol: instrumentId, instrument: instrumentId, quantity, marketValue: 80_000, currency: 'EUR' }) as never;
const tenancy = { monthlyRent: 480, monthlyCharges: 40, dueDay: 5, leaseStart: '2024-01-01', bankLabel: 'LEA MARTIN' };

beforeEach(async () => {
    localStorage.clear();
    await vaultService.resetVault();
    await new LocalAuthProvider().signUp('prefill@example.test', 'Prefill-Test-Key-2026!#xx', 'Prefill');
    appStorage.setItem(RENTAL_YEARS_STORAGE_KEY, JSON.stringify({ version: 1, items: [] }));
    db.saveInstitutes([{ id: 'inst', ownerId: 'u', name: 'Bank', type: 'bank' } as never]);
    db.saveAccounts([
        { id: 'bank', ownerId: 'u', instituteId: 'inst', name: 'Current', type: 'checking', defaultCurrency: 'EUR', isActive: true } as never,
        { id: 'homes', ownerId: 'u', instituteId: 'inst', name: 'Property', type: 'other', defaultCurrency: 'EUR', isActive: true } as never,
    ]);
    db.saveLiabilities([]);
    db.saveInstruments([
        instrument('bare', { nature: 'apartment', use: 'long_let', letting: 'unfurnished', tenancy: { ...tenancy, bankLabel: 'PAUL ROUX' } }),
        instrument('studio', { nature: 'apartment', use: 'long_let', letting: 'furnished', tenancy, notaryFees: 6_500 }),
        instrument('home', { nature: 'house', use: 'main_residence' }),
        instrument('parts', { nature: 'scpi', scpi: { managementCompany: 'PARC GESTION' } }),
    ]);
    db.savePositions([held('bare'), held('studio'), held('home'), held('parts', 10)]);
    db.saveUnifiedTransactions([
        bought('bare', '2023-06-01', '120000'), bought('studio', '2023-06-01', '80000'), bought('home', '2020-06-01', '200000'), bought('parts', '2023-06-01', '200', '10'),
        row('dec24', '2024-12-05', '520', 'VIR LEA MARTIN LOYER'),
        row('jan', '2025-01-05', '520', 'VIR LEA MARTIN LOYER'),
        row('feb', '2025-02-05', '520', 'VIR LEA MARTIN LOYER'),
        row('back', '2025-02-20', '-100', 'VIR LEA MARTIN DEPOT'),
        row('roux', '2025-03-05', '520', 'VIR M PAUL ROUX'),
        row('roux2', '2025-04-05', '520', 'VIR M PAUL ROUX'),
        row('shop', '2025-02-06', '-20', 'CARTE MONOPRIX'),
        row('scpi', '2025-04-10', '45', 'PARC GESTION DIVIDENDE'),
    ]);
});

describe('first figures of a rental sheet', () => {
    it('leave out what the tenant pays for charges when the home is let bare', async () => {
        const start = await prefillRental('FR', '2025', 'bare');
        expect(start).toMatchObject({ kind: 'unfurnished', name: 'Bien bare', amounts: { rents: 960 }, origins: { rents: 'cashflow' }, operationIds: ['roux', 'roux2'] });
        expect(start?.amounts).not.toHaveProperty('propertyPrice');
    });

    it('keep them for a furnished one, whose price comes with its notary fees', async () => {
        expect(await prefillRental('FR', '2025', 'studio')).toMatchObject({ kind: 'longTerm', amounts: { rents: 1_040, propertyPrice: 86_500 }, origins: { rents: 'cashflow', propertyPrice: 'portfolio' } });
    });

    it('take the interest and insurance of the loans linked to it', async () => {
        await liabilityService.create({ name: 'Loan', kind: 'amortizing', currency: 'EUR', principal: 60_000, annualRate: 0.03, startDate: '2024-06-01', durationMonths: 240, share: 1, linkedInstrumentId: 'studio' });
        const [loan] = db.getLiabilities();
        const { interest } = loanCostsOf(loan, { start: '2025-01-01', end: '2025-12-31' });
        expect(interest).toBeGreaterThan(0);
        expect((await prefillRental('FR', '2025', 'studio'))?.amounts.loanInterest).toBe(interest);
        expect((await prefillRental('FR', '2025', 'bare'))?.amounts.loanInterest).toBeUndefined();
    });

    it('do not take a rent already on another sheet of the year', async () => {
        await rentalYearService.save({ jurisdiction: 'FR', taxYear: '2025', name: 'Other', kind: 'unfurnished', amounts: { rents: 520 }, operationIds: ['jan'] });
        expect(await prefillRental('FR', '2025', 'studio')).toMatchObject({ amounts: { rents: 520 }, operationIds: ['feb'] });
    });

    it('leave the rents to the user when one agent pays for two homes', async () => {
        db.saveInstruments(['bare', 'studio'].map(id => instrument(id, { nature: 'apartment', use: 'long_let', letting: 'furnished', tenancy })));
        expect(await prefillRental('FR', '2025', 'studio')).toMatchObject({ amounts: { propertyPrice: 80_000 }, operationIds: [] });
    });

    it('leave the income of SCPI parts to the statement of the company', async () => {
        expect(await prefillRental('FR', '2025', 'parts')).toMatchObject({ kind: 'scpi', amounts: {}, operationIds: [] });
    });

    it('follow the tax year of the country, and exist only for what is let there', async () => {
        const start = await prefillRental('UK', '2024-25', 'studio');
        // A sterling return: rents in euros are not added up as pounds
        expect(start).toMatchObject({ kind: 'let', amounts: {} });
        expect(await prefillRental('UK', '2024-25', 'parts')).toBeNull();
        expect(await prefillRental('FR', '2025', 'home')).toBeNull();
        expect(await prefillRental('FR', '2025', 'nothing')).toBeNull();
    });
});

describe('homes a simulator can start from', () => {
    it('are the sheets of the year, then the let properties without one', async () => {
        await rentalYearService.save({ jurisdiction: 'FR', taxYear: '2025', name: 'Studio', kind: 'longTerm', instrumentId: 'studio', amounts: { rents: 6_240 } });
        const starts = await rentalStarts('FR', '2025');
        expect(starts.map(({ name, recorded, amounts }) => [name, recorded, amounts.rents])).toEqual([['Studio', true, 6_240], ['Bien bare', false, 960], ['Bien parts', false, undefined]]);
    });

    it('leave out a property that was sold', async () => {
        db.savePositions([held('bare', 0), held('studio'), held('parts', 10)]);
        expect((await rentalStarts('FR', '2025')).map(({ instrumentId }) => instrumentId)).toEqual(['studio', 'parts']);
    });
});
