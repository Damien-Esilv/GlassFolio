/** The badges and the statistics follow the journal of the account, the one its pages show. */
import { beforeEach, describe, expect, it } from 'vitest';
import { achievementService } from '../../../src/services/achievementService';
import { db } from '../../../src/services/db';
import { progressStatsService } from '../../../src/services/progressStatsService';
import { LocalAuthProvider } from '../../../src/services/security/authService';
import { vaultService } from '../../../src/services/security/vaultService';
import { transactionService } from '../../../src/services/transactionService';
import type { Account, Achievement, Position, UnifiedTransaction } from '../../../src/types';

const DAY = 86_400_000;
const NOW = new Date();
/** The 10th of a month, so many months ago */
const monthsAgo = (months: number): string => new Date(Date.UTC(NOW.getFullYear(), NOW.getMonth() - months, 10)).toISOString().slice(0, 10);

const row = (id: string, day: string, over: Partial<UnifiedTransaction> = {}): UnifiedTransaction => ({
    id, ownerId: 'u', accountId: 'broker', instrumentId: '', assetSymbol: 'ACME', batchId: 'b', rowHash: id, type: 'BUY', rawType: 'BUY', label: 'ACME', rawLabel: 'ACME',
    sourceOrigin: 'FILE', sourceMode: 'history', isFiscal: true, isSynthetic: false, version: 1, transactionDate: `${day}T00:00:00Z`,
    createdAt: `${day}T00:00:00Z`, updatedAt: `${day}T00:00:00Z`, quantity: '1', priceUnit: '100', amountPrimary: '-100', metadata: {}, ...over,
});
const account = (id: string, type: Account['type']): Account => ({ id, ownerId: 'u', instituteId: 'i', name: id, type, defaultCurrency: 'EUR' } as Account);

const valueOf = (achievements: readonly Achievement[], condition: Achievement['conditionType']): number | undefined =>
    achievements.find(({ conditionType }) => conditionType === condition)?.currentValue;

describe('badges and statistics of a real account', () => {
    beforeEach(async () => {
        localStorage.clear();
        await vaultService.resetVault();
        await new LocalAuthProvider().signUp('badges@example.test', 'Badges-Test-Key-2026!#xx', 'Badges');
        db.saveAccounts([account('broker', 'investment'), account('bank', 'checking')]);
        db.savePositions([{ id: 'p', symbol: 'ACME', instrument: 'ACME', type: 'Stock', quantity: 4, avgCost: 100, lastPrice: 100, marketValue: 400, currency: 'EUR' } as Position]);
        db.saveUnifiedTransactions([
            row('first', monthsAgo(14)), row('second', monthsAgo(3)), row('third', monthsAgo(2)), row('fourth', monthsAgo(1)),
            // The cash flow, not the investments
            row('groceries', monthsAgo(1), { accountId: 'bank', assetSymbol: '', type: 'EXPENSE', rawType: 'EXPENSE', label: 'Groceries', rawLabel: 'Groceries', quantity: undefined, priceUnit: undefined, amountPrimary: '-40' }),
        ]);
    });

    it('counts the operations that the operations page shows, the months invested in a row and how long an asset is held', async () => {
        const shown = await transactionService.getTransactions();
        expect(shown.map(({ id }) => id)).toEqual(['fourth', 'third', 'second', 'first']);

        const { achievements, unlockedEvents } = await achievementService.getAchievements();
        expect(valueOf(achievements, 'transaction_count')).toBe(4);
        expect(valueOf(achievements, 'dca_streak')).toBe(3);
        expect(valueOf(achievements, 'hodl_duration')).toBeGreaterThanOrEqual(13);
        expect(unlockedEvents.map(({ badgeKey, level }) => `${badgeKey} ${level}`)).toEqual(expect.arrayContaining(['executioner 1', 'dcaDisciplined 1', 'dcaDisciplined 2', 'diamondHands 3']));
        // Each level is won once
        expect((await achievementService.getAchievements()).unlockedEvents).toEqual([]);
    });

    it('gives the statistics of the same operations', async () => {
        const lastWeek = new Date(NOW.getTime() - 7 * DAY).toISOString().slice(0, 10);
        db.saveUnifiedTransactions([...db.getUnifiedTransactions(), row('today', NOW.toISOString().slice(0, 10)), row('last-week', lastWeek)]);
        const { global } = await progressStatsService.getStats(new Date(NOW.getTime() + DAY));
        expect(global.totalTransactions).toBe(6);
        expect(global.currentStreak).toBeGreaterThanOrEqual(2);
        expect(global.trackingSince?.slice(0, 10)).toBe(monthsAgo(14));
    });
});
