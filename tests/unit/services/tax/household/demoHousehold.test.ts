/** The household of the demo account (Epic E58 — TGLA-386): the couple and two children behind its three shares. */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const vault = vi.hoisted(() => ({ real: false }));
vi.mock('../../../../../src/services/db', async original => ({ ...(await original<object>()), delay: () => Promise.resolve(), isRealUserVaultActive: () => vault.real }));

import { appStorage } from '../../../../../src/services/storage/appStorage';
import { HOUSEHOLD_STORAGE_KEY, householdService } from '../../../../../src/services/tax/household/householdService';
import { PARTNER_ID } from '../../../../../src/services/tax/household/household';
import { loadDemoData } from '../../../../../src/services/demoData';

const lastYear = String(new Date().getUTCFullYear() - 1);

describe('demo household', () => {
    beforeAll(loadDemoData);

    beforeEach(() => { appStorage.removeItem(HOUSEHOLD_STORAGE_KEY); vault.real = false; });

    it('is a couple with two children, in France and in the United Kingdom, from the first year shown', () => {
        expect(householdService.members().map(member => member.relation)).toEqual(['partner', 'child', 'child']);
        for (const [country, year] of [['FR', String(Number(lastYear) - 1)], ['FR', lastYear], ['UK', `${lastYear}-${String(Number(lastYear) + 1).slice(2)}`]] as const) {
            expect(householdService.yearOf(country, year)).toMatchObject({ status: 'married', filing: 'own' });
        }
        expect(householdService.yearOf('FR', lastYear)?.dependants).toHaveLength(2);
    });

    it('never shows in a real vault, and gives way to what the user saves', async () => {
        vault.real = true;
        expect(householdService.members()).toEqual([]);
        expect(householdService.yearOf('FR', lastYear)).toBeNull();
        vault.real = false;
        await householdService.save('FR', lastYear, { members: [], year: { status: 'single', filing: 'own', dependants: [] } });
        expect(householdService.members()).toEqual([]);
        expect(householdService.yearOf('FR', lastYear)?.status).toBe('single');
    });

    it('has the partner among the holders of an account', () => {
        expect(householdService.holders().map(holder => holder.id)).toContain(PARTNER_ID);
    });
});
