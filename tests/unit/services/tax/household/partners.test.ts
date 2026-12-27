/** Several partners over the years, and what belongs to a single year (Epic E59 — TGLA-388). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyHouseholdYear, holderShare, isPartnerId, jointIdOf, partnerIdOf, type HouseholdYear } from '../../../../../src/services/tax/household/household';
import { householdService } from '../../../../../src/services/tax/household/householdService';

vi.mock('../../../../../src/services/db', async importOriginal => ({ ...(await importOriginal<object>()), delay: () => Promise.resolve(), isRealUserVaultActive: () => true }));

beforeEach(() => localStorage.clear());

const first = { id: 'partner', relation: 'partner' as const, name: 'Alix' };
const second = { id: 'partner-2', relation: 'partner' as const, name: 'Noa' };
const child = { id: 'kid', relation: 'child' as const, name: 'Lou' };
const year = (patch: Partial<HouseholdYear>): HouseholdYear => ({ ...emptyHouseholdYear(), ...patch });

describe('partners over the years', () => {
    it('keeps the identifier of the only partner known so far, and gives the next one theirs', () => {
        expect(partnerIdOf(year({ status: 'married' }))).toBe('partner');
        expect(partnerIdOf(year({ status: 'married', partnerId: 'partner-2' }))).toBe('partner-2');
        expect(['partner', 'partner-2', 'kid', 'self', 'joint'].map(isPartnerId)).toEqual([true, true, false, false, false]);
    });

    it('splits an account in both names with the partner it is shared with, and nobody else', () => {
        expect([jointIdOf('partner'), jointIdOf('partner-2')]).toEqual(['joint', 'joint:partner-2']);
        expect(holderShare('joint', ['self', 'partner-2'])).toBe(1 / 2);
        expect(holderShare('joint:partner-2', ['self', 'partner-2'])).toBe(1);
        expect(holderShare('joint:partner-2', ['partner'])).toBe(0);
        // A return can take a joint account whole: the survivor's, after a death
        expect(holderShare('joint', ['self', 'joint'])).toBe(1);
    });

    it('lets each year name its partner, without touching the earlier years', async () => {
        await householdService.save('FR', '2023', { members: [first], year: year({ status: 'married' }) });
        await householdService.save('FR', '2024', { members: [first], year: year({ status: 'divorced', separationDate: '2024-04-02' }) });
        expect((await householdService.save('FR', '2025', { members: [first, second], year: year({ status: 'married', partnerId: 'partner-2' }) })).success).toBe(true);
        expect(partnerIdOf(householdService.yearOf('FR', '2023')!)).toBe('partner');
        expect(partnerIdOf(householdService.yearOf('FR', '2025')!)).toBe('partner-2');
        expect(householdService.holders()).toEqual([{ id: 'self', name: '' }, { id: 'partner', name: 'Alix' }, { id: 'partner-2', name: 'Noa' }, { id: 'joint', name: 'Alix' }, { id: 'joint:partner-2', name: 'Noa' }]);
    });

    it('refuses a partner nobody knows, and a child under a partner identifier', async () => {
        expect(await householdService.save('FR', '2025', { members: [first], year: year({ status: 'married', partnerId: 'partner-9' }) })).toEqual({ success: false, error: 'invalid_member' });
        expect(await householdService.save('FR', '2025', { members: [{ ...child, id: 'partner-3' }], year: year({}) })).toEqual({ success: false, error: 'invalid_member' });
        expect(await householdService.save('FR', '2025', { members: [{ ...child, id: 'joint:partner' }], year: year({}) })).toEqual({ success: false, error: 'invalid_member' });
    });

    it('carries over what is still true, not the event of the year before', async () => {
        const dependants = [{ memberId: 'kid', care: 'other_parent' as const, supportPaid: 2_400, childOf: 'both' as const }];
        await householdService.save('FR', '2024', { members: [first, child], year: year({ status: 'divorced', separationDate: '2024-04-02', dependants }) });
        const next = householdService.yearOf('FR', '2025')!;
        expect(next).toEqual({ status: 'divorced', filing: 'own', dependants: [{ memberId: 'kid', care: 'other_parent', childOf: 'both' }], carriedFrom: '2024' });
        await householdService.save('FR', '2024', { members: [first], year: year({ status: 'widowed', deathDate: '2024-04-02', lastUnion: 'civil_partnership', partnerId: 'partner', partnerDisabled: true }) });
        expect(householdService.yearOf('FR', '2025')).toEqual({ status: 'widowed', filing: 'own', dependants: [], carriedFrom: '2024' });
    });

    it('keeps a couple who live together without a union from one year to the next', async () => {
        await householdService.save('FR', '2024', { members: [first], year: year({ status: 'single', cohabiting: true, partnerStatus: 'divorced', partnerStudying: true }) });
        expect(householdService.yearOf('FR', '2025')).toMatchObject({ status: 'single', cohabiting: true, partnerStatus: 'divorced', partnerStudying: true });
    });

    it.each([
        ['a separation outside the year', year({ status: 'divorced', separationDate: '2023-12-31' })],
        ['a death outside the year', year({ status: 'widowed', deathDate: '2026-01-01' })],
        ['a day that does not exist', year({ status: 'widowed', deathDate: '2025-02-30' })],
    ])('refuses %s', async (_name, input) => {
        expect(await householdService.save('FR', '2025', { members: [first], year: input })).toEqual({ success: false, error: 'invalid_date' });
    });

    it('drops what contradicts the situation chosen in the end', async () => {
        await householdService.save('FR', '2025', { members: [first], year: year({ status: 'single', unionDate: '2025-03-01', separateReturns: true, separationDate: '2025-04-01', deathDate: '2025-05-01', lastUnion: 'married', partnerDisabled: true }) });
        expect(householdService.yearOf('FR', '2025')).toEqual({ status: 'single', filing: 'own', dependants: [] });
        await householdService.save('FR', '2025', { members: [first], year: year({ status: 'married', cohabiting: true, livesAlone: true, raisedChildAlone: true, unionDate: '2025-03-01' }) });
        expect(householdService.yearOf('FR', '2025')).toEqual({ status: 'married', unionDate: '2025-03-01', filing: 'own', dependants: [] });
    });
});
