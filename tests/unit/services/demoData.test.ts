/**
 * The data of the demo account (TGLA-443): a real account never downloads it, and the demo has it before its first screen.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEMO_ACCOUNT_EMAIL, DEMO_ACCOUNT_PASSWORD } from '../../../src/services/security/demoAccount';

const downloaded = vi.fn();

/** A tab that has just opened: nothing of the demo is there. */
async function newTab(download: (original: () => Promise<object>) => Promise<object> = original => original()) {
    vi.resetModules();
    downloaded.mockClear();
    vi.doMock('../../../src/services/mockData.all', importOriginal => {
        downloaded();
        return download(() => importOriginal<object>());
    });
    const [{ db }, { LocalAuthProvider }, { vaultService }, { householdService }] = await Promise.all([
        import('../../../src/services/db'),
        import('../../../src/services/security/authService'),
        import('../../../src/services/security/vaultService'),
        import('../../../src/services/tax/household/householdService'),
    ]);
    return { db, auth: new LocalAuthProvider(), vaultService, householdService };
}

describe('demo data', () => {
    afterEach(() => vi.doUnmock('../../../src/services/mockData.all'));

    it('is there as soon as the demo is open', async () => {
        const { db, auth, householdService } = await newTab();
        expect(db.getPositions()).toEqual([]);
        await auth.signIn(DEMO_ACCOUNT_EMAIL, DEMO_ACCOUNT_PASSWORD);
        expect(downloaded).toHaveBeenCalledOnce();
        const read = [db.getPositions(), db.getUnifiedTransactions(), db.getAccounts(), db.getInstruments(), db.getGoals(), db.getLiabilities(), db.getValuationPoints(), householdService.members()];
        expect(read.filter(list => list.length === 0)).toEqual([]);
        expect(db.getAchievements().filter(({ unlocked }) => unlocked).length).toBeGreaterThan(2);
    });

    it('is never downloaded for an account', async () => {
        const { db, auth, householdService } = await newTab();
        await auth.setupLocalVault('Camille', 'Correct-Horse-42-Battery!');
        const read = [db.getPositions(), db.getTransactions(), db.getUnifiedTransactions(), db.getAccounts(), db.getInstruments(), db.getGoals(), db.getAlerts(), db.getAlertRules(), db.getLiabilities(), householdService.members()];
        expect(read.filter(list => list.length > 0)).toEqual([]);
        // The badges to win and the known file formats are for everyone
        expect(db.getAchievements().every(({ unlocked, currentLevel }) => !unlocked && currentLevel === 0)).toBe(true);
        expect(db.getAchievements().length).toBeGreaterThan(5);
        expect(db.getMappingTemplates().length).toBeGreaterThan(2);
        expect(downloaded).not.toHaveBeenCalled();
    });

    it('changes nothing on the device when it cannot be downloaded', async () => {
        const { auth, vaultService } = await newTab(() => Promise.reject(new Error('offline')));
        await expect(auth.signIn(DEMO_ACCOUNT_EMAIL, DEMO_ACCOUNT_PASSWORD)).rejects.toThrow();
        expect(vaultService.isInitialized()).toBe(false);
    });
});
