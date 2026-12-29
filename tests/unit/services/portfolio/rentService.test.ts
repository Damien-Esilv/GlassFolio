/**
 * Let properties with their bank account, their loan and their costs, on a real vault (Epic E57). A rent that did not
 * come is asked about, never guessed; the answer is kept and the property keeps its use until the user changes it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../src/services/db', async importOriginal => {
    const actual = await importOriginal<typeof import('../../../../src/services/db')>();
    return { ...actual, delay: () => Promise.resolve() };
});
vi.mock('../../../../src/services/currencyService', () => ({
    currencyService: { getExchangeRates: async (codes: string[]) => Object.fromEntries(codes.map(code => [code, 1])), convertAmount: (amount: number) => amount },
}));

import { db } from '../../../../src/services/db';
import { appStorage } from '../../../../src/services/storage/appStorage';
import { cashflowService } from '../../../../src/services/cashflow/cashflowService';
import { liabilityService } from '../../../../src/services/liabilities/liabilityService';
import { realEstateDetailsOf } from '../../../../src/services/portfolio/realEstate';
import { RENT_DECISIONS_KEY, rentService } from '../../../../src/services/portfolio/rentService';
import { rentAlertCandidates } from '../../../../src/services/portfolio/rentAlerts';
import { rentalYearService } from '../../../../src/services/tax/rental/rentalYearService';
import { vaultService } from '../../../../src/services/security/vaultService';
import { LocalAuthProvider } from '../../../../src/services/security/authService';
import type { RealEstateDetails } from '../../../../src/types';
import type { UnifiedTransaction } from '../../../../src/types/types.backend';

const TODAY = '2026-04-20';

const bankRow = (id: string, day: string, amount: string, label: string): UnifiedTransaction => ({
    id, ownerId: 'u', accountId: 'acc-checking', instrumentId: 'instr-eur', batchId: 'b', rowHash: `h-${id}`,
    sourceOrigin: 'FILE', isSynthetic: false, isFiscal: false, sourceMode: 'history',
    transactionDate: `${day}T10:00:00.000Z`, type: amount.startsWith('-') ? 'WITHDRAW' : 'DEPOSIT', rawType: 'x', label, rawLabel: label,
    amountPrimary: amount, assetSymbol: 'EUR', priceUnit: '1', quantity: amount.replace('-', ''),
    createdAt: day, updatedAt: day, version: 1,
});
const buy = (instrumentId: string, day: string): UnifiedTransaction => ({ ...bankRow(`buy-${instrumentId}`, day, '-1000', 'Purchase'), accountId: 'acc-home', instrumentId, type: 'BUY', isFiscal: true });

const property = (id: string, details: Omit<RealEstateDetails, 'kind'>) =>
    ({ id, name: id, type: 'real_estate', marketIdentifier: { symbol: id.toUpperCase() }, denominationCurrency: 'EUR', details: { kind: 'real_estate', ...details } }) as never;
const held = (instrumentId: string, quantity = 1) => ({ id: `p-${instrumentId}`, instrumentId, symbol: instrumentId, instrument: instrumentId, quantity, marketValue: 80_000, currency: 'EUR' }) as never;

const lease = { monthlyRent: 480, monthlyCharges: 40, dueDay: 5, leaseStart: '2026-01-01' };
const rents = [bankRow('jan', '2026-01-05', '520', 'VIR LEA MARTIN LOYER'), bankRow('feb', '2026-02-05', '520', 'VIR LEA MARTIN LOYER')];
const later = bankRow('shop', '2026-04-18', '-20', 'CARTE MONOPRIX');
const earlier = bankRow('old', '2025-12-01', '-20', 'CARTE MONOPRIX');

beforeEach(async () => {
    localStorage.clear();
    await vaultService.resetVault();
    await new LocalAuthProvider().signUp('rents@example.test', 'Rents-Test-Key-2026!#xx', 'Rents');
    db.saveInstitutes([{ id: 'inst', ownerId: 'u', name: 'Bank', type: 'bank' } as never]);
    db.saveAccounts([
        { id: 'acc-checking', ownerId: 'u', instituteId: 'inst', name: 'Current', type: 'checking', defaultCurrency: 'EUR', isActive: true } as never,
        { id: 'acc-home', ownerId: 'u', instituteId: 'inst', name: 'Property', type: 'other', defaultCurrency: 'EUR', isActive: true } as never,
    ]);
    db.saveInstruments([property('studio', { nature: 'apartment', use: 'long_let', letting: 'furnished', tenancy: lease }), property('home', { nature: 'house', use: 'main_residence' })]);
    db.savePositions([held('studio'), held('home')]);
    db.saveUnifiedTransactions([earlier, ...rents, later]);
});

const statuses = async (): Promise<Record<string, string>> => {
    const [studio] = await rentService.list(TODAY);
    return Object.fromEntries(studio.months.map(({ month, status }) => [month, status]));
};

describe('let properties', () => {
    it('come with the rents the bank shows; a home lived in is not one', async () => {
        const list = await rentService.list(TODAY);
        expect(list.map(({ instrumentId }) => instrumentId)).toEqual(['studio']);
        expect(list[0].income).toMatchObject({ monthly: 520, origin: 'bank', monthsReceived: 2 });
        expect(await statuses()).toEqual({ '2026-01': 'received', '2026-02': 'received', '2026-03': 'missing', '2026-04': 'missing' });
    });

    it('weigh the rent against the loan linked to them and their yearly costs', async () => {
        await liabilityService.create({ name: 'Studio loan', kind: 'amortizing', currency: 'EUR', principal: 60_000, annualRate: 0, startDate: '2025-06-01', durationMonths: 240, share: 1 });
        const [loan] = db.getLiabilities();
        expect((await rentService.list(TODAY))[0].balance).toMatchObject({ loanPayment: 0, selfFinancing: null });
        expect(await liabilityService.linkToAsset(loan.id, 'studio')).toMatchObject({ success: true });
        await rentalYearService.save({ jurisdiction: 'FR', taxYear: '2025', name: 'Studio', kind: 'longTerm', instrumentId: 'studio', amounts: { rents: 6_240, insurance: 120, condominium: 360, propertyTax: 480, repairs: 5_000 } });
        const [studio] = await rentService.list(TODAY);
        expect(studio.loans).toEqual([expect.objectContaining({ id: loan.id, name: 'Studio loan', monthlyPayment: 250 })]);
        // 120 + 360 + 480 over twelve months: works are not a cost of every month
        expect(studio.balance).toEqual({ rent: 520, loanPayment: 250, costs: 80, effort: -190, selfFinancing: 208, paysForItself: true });
        expect(await liabilityService.linkToAsset(loan.id, null)).toMatchObject({ success: true });
        expect(db.getLiabilities()[0].linkedInstrumentId).toBeUndefined();
    });

    it('forget the answers when the account data go back to zero', async () => {
        await rentService.decide('studio', '2026-03', 'late');
        expect(appStorage.getItem(RENT_DECISIONS_KEY)).toContain('late');
        db.resetAccountDataToZero();
        expect(appStorage.getItem(RENT_DECISIONS_KEY)).toBeNull();
    });

    it('of a property sold are no longer shown', async () => {
        db.savePositions([held('studio', 0)]);
        expect(await rentService.list(TODAY)).toEqual([]);
    });

    it('by the night bring what the bank shows, on average', async () => {
        db.saveInstruments([property('sea', { nature: 'apartment', use: 'short_let', tenancy: { nightlyRate: 75, occupancyPercent: 60 } })]);
        db.savePositions([held('sea')]);
        db.saveUnifiedTransactions([earlier, later]);
        expect((await rentService.list(TODAY))[0].income).toMatchObject({ monthly: 1368.75, origin: 'estimate' });
        db.saveUnifiedTransactions([bankRow('a1', '2026-02-10', '600', 'AIRBNB PAYMENTS'), bankRow('a2', '2026-04-10', '300', 'AIRBNB PAYMENTS')]);
        expect((await rentService.list(TODAY))[0]).toMatchObject({ months: [], income: { monthly: 300, origin: 'bank', receivedTotal: 900 } });
    });
});

describe('the tenant named on the property', () => {
    it('makes the transfers rents in the cash flow, whatever their label', async () => {
        db.saveInstruments([property('studio', { nature: 'apartment', use: 'long_let', tenancy: { ...lease, bankLabel: 'Léa Martin' } })]);
        db.saveUnifiedTransactions([earlier, bankRow('jan', '2026-01-05', '520', 'VIR LEA MARTIN'), bankRow('zoe', '2026-02-05', '520', 'VIR AZALEA MARTINEZ'), later]);
        const operations = await cashflowService.listOperations({ currency: 'EUR' });
        expect(operations.find(({ id }) => id === 'jan')).toMatchObject({ categoryId: 'rental_income', categorySource: 'property' });
        expect(operations.find(({ id }) => id === 'zoe')?.categoryId).toBe('other_income');
        expect(await statuses()).toMatchObject({ '2026-01': 'received', '2026-02': 'missing' });
    });
});

describe('SCPI parts', () => {
    const scpi = { managementCompany: 'Corum', subscriptionPrice: 200, distributionRatePercent: 6 };

    it('bring in their distribution rate until the bank shows the payments', async () => {
        db.saveInstruments([property('parts', { nature: 'scpi', scpi })]);
        db.savePositions([held('parts', 50)]);
        db.saveUnifiedTransactions([buy('parts', '2025-01-10'), earlier, later]);
        expect((await rentService.list(TODAY))[0]).toMatchObject({ nature: 'scpi', share: 50, months: [], income: { monthly: 50, origin: 'estimate' }, paidOut: true });
        db.saveUnifiedTransactions([buy('parts', '2025-01-10'), bankRow('q1', '2026-01-20', '150', 'VIR CORUM ORIGIN'), bankRow('q2', '2026-04-19', '150', 'VIR CORUM ORIGIN')]);
        expect((await rentService.list(TODAY))[0].income).toMatchObject({ monthly: 75, origin: 'bank' });
    });

    it('are never taken for the rent of a flat', async () => {
        db.saveInstruments([property('studio', { nature: 'apartment', use: 'long_let', tenancy: lease }), property('parts', { nature: 'scpi', scpi })]);
        db.savePositions([held('studio'), held('parts', 50)]);
        db.saveUnifiedTransactions([bankRow('scpi', '2026-01-05', '150', 'VIR SCPI CORUM ORIGIN'), later]);
        const studio = (await rentService.list(TODAY)).find(({ instrumentId }) => instrumentId === 'studio');
        expect(studio?.months[0]).toMatchObject({ month: '2026-01', received: 0 });
    });
});

describe('a rent that did not come', () => {
    it('keeps the answer of the user, who can take it back', async () => {
        expect(await rentService.decide('studio', '2026-03', 'late')).toBe(true);
        expect(await statuses()).toMatchObject({ '2026-03': 'late', '2026-04': 'missing' });
        expect(appStorage.getItem(RENT_DECISIONS_KEY)).toContain('late');
        expect(await rentService.decide('studio', '2026-03', null)).toBe(true);
        expect(await statuses()).toMatchObject({ '2026-03': 'missing' });
        expect(await rentService.decide('nowhere', '2026-03', 'late')).toBe(false);
        expect(await rentService.decide('studio', 'March', 'late')).toBe(false);
    });

    it('never makes the property vacant by itself', async () => {
        await rentService.decide('studio', '2026-03', 'tenant_left');
        expect(await statuses()).toEqual({ '2026-01': 'received', '2026-02': 'received', '2026-03': 'tenant_left' });
        expect(realEstateDetailsOf(db.getInstruments()[0])?.use).toBe('long_let');
    });

    it('lets the user mark the property as empty, and keeps its other facts', async () => {
        db.saveInstruments([property('studio', { nature: 'apartment', use: 'long_let', letting: 'furnished', commune: 'Lyon', surfaceM2: 24, tenancy: lease })]);
        expect(await rentService.markVacant('studio')).toBe(true);
        expect(realEstateDetailsOf(db.getInstruments()[0])).toMatchObject({ nature: 'apartment', use: 'vacant', letting: 'furnished', commune: 'Lyon', surfaceM2: 24, tenancy: lease });
        expect(await rentService.list(TODAY)).toEqual([]);
        expect(await rentService.markVacant('nowhere')).toBe(false);
    });

    it('is forgotten with a new lease', async () => {
        await rentService.decide('studio', '2026-03', 'tenant_left');
        db.saveInstruments([property('studio', { nature: 'apartment', use: 'long_let', tenancy: { ...lease, leaseStart: '2026-04-01' } })]);
        expect(await statuses()).toEqual({ '2026-04': 'missing' });
    });

    it('is told once, for the last month only', async () => {
        const alerts = await rentAlertCandidates(`${TODAY}T10:00:00Z`);
        expect(alerts).toEqual([expect.objectContaining({ dedupKey: 'rent-missing-studio-2026-04', category: 'cashflow', actionUrl: '/cashflow/rents', params: expect.objectContaining({ property: 'studio' }) })]);
        await rentService.decide('studio', '2026-04', 'ignored');
        expect(await rentAlertCandidates(`${TODAY}T10:00:00Z`)).toEqual([expect.objectContaining({ dedupKey: 'rent-missing-studio-2026-03' })]);
    });

    it('is not told while no rent was ever recognised', async () => {
        db.saveUnifiedTransactions([earlier, later]);
        expect(await rentAlertCandidates(`${TODAY}T10:00:00Z`)).toEqual([]);
    });
});
