import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allocateToReturn, emptyHouseholdYear, holderShare } from '../../../../../src/services/tax/household/household';
import { HOUSEHOLD_STORAGE_KEY, householdService } from '../../../../../src/services/tax/household/householdService';
import type { Account, UnifiedTransaction } from '../../../../../src/types/types.backend';

vi.mock('../../../../../src/services/db', async importOriginal => ({ ...(await importOriginal<object>()), delay: () => Promise.resolve(), isRealUserVaultActive: () => true }));

beforeEach(() => localStorage.clear());

const partner = { id: 'partner', relation: 'partner' as const, name: 'Alix', birthDate: '1999-02-03' };

describe('householdService', () => {
    it('is empty until something is saved', () => {
        expect(householdService.members()).toEqual([]);
        expect(householdService.yearOf('FR', '2025')).toBeNull();
        expect(householdService.holders()).toEqual([]);
    });

    it('keeps a situation per year and offers the last one for the next year, without what belongs to one year', async () => {
        const saved = await householdService.save('FR', '2024', { members: [partner], year: { ...emptyHouseholdYear(), status: 'married', unionDate: '2024-06-01', separateReturns: true } });
        expect(saved.success).toBe(true);
        expect(householdService.yearOf('FR', '2024')).toMatchObject({ status: 'married', unionDate: '2024-06-01', separateReturns: true });
        const next = householdService.yearOf('FR', '2025')!;
        expect(next).toMatchObject({ status: 'married', carriedFrom: '2024' });
        expect(next.unionDate).toBeUndefined();
        expect(next.separateReturns).toBeUndefined();
        // Never the situation of a later year, nor that of another country
        expect(householdService.yearOf('FR', '2023')).toBeNull();
        expect(householdService.yearOf('UK', '2024-25')).toBeNull();
        expect(localStorage.getItem(HOUSEHOLD_STORAGE_KEY)).toContain('Alix');
    });

    it.each([
        ['a birth date in the future', { members: [{ ...partner, birthDate: '2999-01-01' }], year: emptyHouseholdYear() }, 'invalid_date'],
        ['two partners', { members: [partner, { ...partner, id: 'other' }], year: emptyHouseholdYear() }, 'invalid_member'],
        ['a dependant nobody knows', { members: [], year: { ...emptyHouseholdYear(), dependants: [{ memberId: 'ghost', care: 'full' as const }] } }, 'invalid_member'],
        ['a union outside the year', { members: [partner], year: { ...emptyHouseholdYear(), status: 'married' as const, unionDate: '2023-01-01' } }, 'invalid_date'],
        ['a negative amount', { members: [], year: { ...emptyHouseholdYear(), parents: { taxableIncome: -1, shares: 2, couple: true } } }, 'invalid_amount'],
    ])('refuses %s', async (_name, input, error) => {
        expect(await householdService.save('FR', '2024', input)).toEqual({ success: false, error });
    });

    it('lists who can hold an account once there is someone else', async () => {
        await householdService.save('FR', '2024', { members: [partner], year: { ...emptyHouseholdYear(), status: 'married' } });
        expect(householdService.holders()).toEqual([{ id: 'self', name: '' }, { id: 'partner', name: 'Alix' }, { id: 'joint', name: '' }]);
    });
});

describe('who declares what an account earned', () => {
    it('gives each return its share', () => {
        expect(holderShare(undefined, ['self'])).toBe(1);
        expect(holderShare('partner', ['self'])).toBe(0);
        expect(holderShare('partner', ['self', 'partner'])).toBe(1);
        expect(holderShare('joint', ['self'])).toBe(1 / 2);
        expect(holderShare('joint', ['self', 'partner'])).toBe(1);
    });

    it('halves the operations of a joint account and leaves out the other holder', () => {
        const accounts = [{ id: 'mine' }, { id: 'ours', holderId: 'joint' }, { id: 'theirs', holderId: 'partner' }] as Account[];
        const row = (id: string, accountId: string): UnifiedTransaction => ({ id, accountId, amountPrimary: '100', quantity: '4', priceUnit: '25', feeAmount: '2', taxAmount: '10' }) as unknown as UnifiedTransaction;
        const rows = [row('1', 'mine'), row('2', 'ours'), row('3', 'theirs')];
        const split = allocateToReturn({ transactions: rows, accounts }, ['self']);
        expect(split.accounts.map(account => account.id)).toEqual(['mine', 'ours']);
        expect(split.transactions).toEqual([rows[0], { ...rows[1], amountPrimary: '50', quantity: '2', feeAmount: '1', taxAmount: '5' }]);
        // Everything in one return: the very same rows, untouched
        expect(allocateToReturn({ transactions: rows, accounts }, ['self', 'partner']).transactions).toBe(rows);
    });
});
