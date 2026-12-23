/** Dated statements of a synced account (TGLA-368): one entry per change, kept for good, found by day. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { holdingStatements, HOLDING_STATEMENTS_KEY } from '../../../../src/services/connectors/holdingStatements';
import { accountCoverage } from '../../../../src/services/connectors/historyCoverage';
import { connectionService } from '../../../../src/services/connectors/connectionService';
import { isServerPersistedKey } from '../../../../src/services/storage/storageKeys';
import type { NormalizedHolding, SafeConnection } from '../../../../src/types/connections';

const btc = (quantity: string): NormalizedHolding => ({ externalAccountId: 'x', symbol: 'BTC', instrumentType: 'crypto', quantity, currency: 'EUR' });
const record = (day: string, holdings: NormalizedHolding[], connectionId = 'conn-1'): void =>
    holdingStatements.record('acc-1', { connectionId, day, holdings, drift: [] });

describe('holdingStatements', () => {
    beforeEach(() => localStorage.clear());

    it('extends the last statement while nothing changes, adds one at each change', () => {
        record('2026-01-01', [btc('1')]);
        record('2026-01-02', [btc('1.0')]);
        record('2026-01-09', [btc('1')]);
        record('2026-01-10', [btc('2')]);
        const list = holdingStatements.of('acc-1');
        expect(list.map(item => [item.from, item.to, item.lines[0].quantity])).toEqual([['2026-01-01', '2026-01-09', '1'], ['2026-01-10', '2026-01-10', '2']]);
        expect(holdingStatements.on('acc-1', '2026-01-05').map(item => item.lines[0].quantity)).toEqual(['1']);
        expect(holdingStatements.on('acc-1', '2025-12-31')).toEqual([]);
    });

    it('a second sync the same day replaces the first one, empty lines are left out', () => {
        record('2026-01-01', [btc('1')]);
        record('2026-01-01', [btc('1.5'), { externalAccountId: 'x', symbol: 'ETH', quantity: '0', currency: 'EUR' }]);
        expect(holdingStatements.of('acc-1')).toEqual([{ connectionId: 'conn-1', from: '2026-01-01', to: '2026-01-01', lines: [{ asset: 'BTC', symbol: 'BTC', quantity: '1.5' }], drift: [] }]);
    });

    it('several wallets read into one account each keep their own statement', () => {
        for (const day of ['2026-01-01', '2026-01-02', '2026-01-03']) {
            record(day, [btc('1')], 'conn-1');
            record(day, [btc('5')], 'conn-2');
        }
        record('2026-01-04', [btc('6')], 'conn-2');
        const spans = (items: ReturnType<typeof holdingStatements.of>): string[][] => items.map(item => [item.connectionId, item.from, item.to, item.lines[0].quantity]);
        expect(spans(holdingStatements.of('acc-1'))).toEqual([
            ['conn-1', '2026-01-01', '2026-01-03', '1'],
            ['conn-2', '2026-01-01', '2026-01-03', '5'],
            ['conn-2', '2026-01-04', '2026-01-04', '6'],
        ]);
        expect(spans(holdingStatements.on('acc-1', '2026-01-02')).map(item => item[3])).toEqual(['1', '5']);
        expect(spans(holdingStatements.latest('acc-1')).map(item => item[3])).toEqual(['1', '6']);
    });

    it('forgets the statements of a removed connection only, and is saved on the local server', () => {
        record('2026-01-01', [btc('1')]);
        record('2026-02-01', [btc('3')], 'conn-2');
        holdingStatements.forgetConnection('conn-1');
        expect(holdingStatements.of('acc-1').map(item => item.connectionId)).toEqual(['conn-2']);
        holdingStatements.forgetConnection('conn-2');
        expect(holdingStatements.of('acc-1')).toEqual([]);
        expect(isServerPersistedKey(HOLDING_STATEMENTS_KEY)).toBe(true);
    });
});

describe('accountCoverage with several connections', () => {
    beforeEach(() => localStorage.clear());
    afterEach(() => vi.restoreAllMocks());

    const drift = (asset: string) => [{ asset, providerQuantity: '2', journalQuantity: '1' }];
    const connected = (...ids: string[]): void => {
        vi.spyOn(connectionService, 'exportMetadata').mockReturnValue(ids.map(id => ({ id }) as SafeConnection));
    };

    it('looks at the last statement of every wallet, not only the one read last', () => {
        connected('conn-1', 'conn-2');
        holdingStatements.record('acc-1', { connectionId: 'conn-1', day: '2026-01-02', holdings: [btc('1')], drift: drift('SOL') });
        holdingStatements.record('acc-1', { connectionId: 'conn-2', day: '2026-01-01', holdings: [{ ...btc('4'), symbol: 'ETH' }], drift: [] });
        expect(accountCoverage('acc-1')).toMatchObject({ gaps: ['BTC', 'ETH', 'SOL'], statementsTo: '2026-01-02' });
    });

    it('drops the differences noted for a removed connection once another one reads the account', () => {
        holdingStatements.record('acc-1', { connectionId: 'conn-old', day: '2026-01-01', holdings: [btc('1')], drift: drift('SOL') });
        connected();
        expect(accountCoverage('acc-1').gaps).toEqual(['BTC', 'SOL']);
        connected('conn-new');
        holdingStatements.record('acc-1', { connectionId: 'conn-new', day: '2026-01-01', holdings: [btc('1')], drift: [] });
        expect(accountCoverage('acc-1').gaps).toEqual(['BTC']);
    });
});
