/**
 * Operations of a PEA or a securities account through Woob (TGLA-360), end to end with a fake worker: the first read
 * lays out the last 12 months (purchases, sales, dividends, money paid in), with an opening position that leads to what
 * the bank holds today; the next ones add what is new; the positions of the bank stay the source of truth.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../../src/services/db', async importOriginal => {
    const actual = await importOriginal<typeof import('../../../../src/services/db')>();
    return { ...actual, delay: () => Promise.resolve() };
});

import { db } from '../../../../src/services/db';
import { vaultService } from '../../../../src/services/security/vaultService';
import { LocalAuthProvider } from '../../../../src/services/security/authService';
import { connectionService, syncEngine } from '../../../../src/services/connectors';
import { setListingResolver } from '../../../../src/services/connectors/syncEngine';
import { clearWoobRunCache } from '../../../../src/services/connectors/sources/woob';
import { shiftDay } from '../../../../src/services/connectors/cashHistory';
import { accountCoverage } from '../../../../src/services/connectors/historyCoverage';
import { deleteOperation } from '../../../../src/services/import/operationEditService';
import { instrumentService } from '../../../../src/services/instrumentService';
import { buildLedger, buildRealizedEvents } from '../../../../src/services/portfolio/positionLedger';
import type { UnifiedTransaction } from '../../../../src/types/types.backend';
import type { WoobMovedSecurity, WoobOperation } from '../../../../src/services/connectors/woobClient';

const TODAY = new Date().toISOString().slice(0, 10);
const day = (offset: number): string => shiftDay(TODAY, offset);

const MONDE = { isin: 'FR0011869353', name: 'Amundi PEA Monde (MSCI World) UCITS ETF' };
const AIR = { isin: 'FR0000120073', name: 'AIR LIQUIDE' };

const op = (id: string, offset: number, amount: string | null, raw: string, security?: Partial<WoobMovedSecurity>, extra: Partial<WoobOperation> = {}): WoobOperation => ({
    id, date: day(offset), bookingDate: day(offset), valueDate: null, amount, label: raw, raw, type: 'bank', category: null,
    securities: security ? [{ isin: null, code: null, name: null, quantity: null, unitValue: null, marketValue: null, ...security }] : [], ...extra,
});

const PAID_IN = op('m-in', -200, '1000', 'VERSEMENT');
const BOUGHT = op('m-buy', -100, '-452.45', 'ACHAT COMPTANT', { ...MONDE, quantity: '10', unitValue: '45' });
const COUPON = op('m-coupon', -50, '5', 'ENCAISSEMENT COUPONS', AIR);

const line = (security: { isin: string; name: string }, quantity: string, avgCost: string | null) =>
    ({ kind: 'security', isin: security.isin, code: security.isin, symbol: null, name: security.name, quantity, avgCost, unitValue: avgCost, currency: 'EUR', marketValue: null });
const cash = (quantity: string) => ({ kind: 'cash', name: 'Liquidités', currency: 'EUR', quantity, marketValue: quantity });

interface Bank { holdings: unknown[]; transactions?: WoobOperation[] | null; historyWarnings?: string[]; wrapper?: string }
const pea = (state: Bank) => ({
    id: 'pea-1', label: 'PEA', type: 'investment', wrapper: 'PEA', kind: 'investment', currency: 'EUR', balance: '0', warnings: [], ...state,
});

let state: Bank;
let sent: Array<Record<string, unknown>>;

const connect = () => connectionService.createConnection({
    sourceId: 'woob', label: 'Fortuneo', credentials: { login: '1', password: 'x' }, publicParams: { module: 'fortuneo' }, accountMap: { 'pea-1': 'acc-pea' }, cashHistory: true,
});
const sync = async (id: string, deepHistory = false) => {
    clearWoobRunCache();
    return syncEngine.runSync(id, { deepHistory });
};

const rows = () => db.getUnifiedTransactionsByAccount('acc-pea');
const operations = () => rows().filter(row => !row.isSynthetic).sort((a, b) => a.transactionDate.localeCompare(b.transactionDate));
const openings = () => rows().filter(row => row.metadata?.openingBalance === true);
/** Adjustments that explain nothing: neither an opening nor the money a trade moved. */
const unexplained = () => rows().filter(row => row.isSynthetic && !row.metadata?.openingBalance && !row.metadata?.cashSettlement);
/** What the account held at the end of a day, by ISIN or currency. */
const heldOn = (when: string): Record<string, number> => {
    const instruments = new Map(db.getInstruments().map(item => [item.id, item.marketIdentifier.isin ?? item.marketIdentifier.symbol ?? '']));
    const past = rows().filter(row => row.transactionDate.slice(0, 10) <= when);
    return Object.fromEntries([...buildLedger(past).values()].filter(entry => entry.state.quantity > 1e-9)
        .map(entry => [instruments.get(entry.lastTx.instrumentId) ?? '', Math.round(entry.state.quantity * 100) / 100]));
};
const position = (key: string) => db.getPositions().find(item => item.accountId === 'acc-pea' && (item.isin === key || item.symbol === key));

describe('operations of a PEA read from the bank', () => {
    beforeEach(async () => {
        localStorage.clear();
        clearWoobRunCache();
        setListingResolver(null);
        await vaultService.resetVault();
        await new LocalAuthProvider().signUp('market.history@example.test', 'Market-History-Key-2026!#xx', 'Market');
        db.saveInstitutes([{ id: 'inst', ownerId: 'u', name: 'Fortuneo', type: 'bank' } as never]);
        db.saveAccounts([{ id: 'acc-pea', ownerId: 'u', instituteId: 'inst', name: 'PEA', type: 'investment', wrapperType: 'PEA', defaultCurrency: 'EUR', isActive: true } as never]);
        sent = [];
        state = { holdings: [line(MONDE, '15', '44'), line(AIR, '3', '150'), cash('600')], transactions: [PAID_IN, BOUGHT, COUPON] };
        vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
            sent.push(init?.body ? JSON.parse(init.body as string) : {});
            return new Response(JSON.stringify({ ok: true, result: { accounts: [pea(state)], cached: false } }), { status: 200 });
        }));
    });
    afterEach(() => vi.unstubAllGlobals());

    it('lays out the last 12 months, from an opening position to what the bank holds', async () => {
        const connection = await connect();
        const report = await sync(connection.id, true);
        expect(report).toMatchObject({ status: 'ok', accounts: [{ accountId: 'acc-pea', imported: 3, drift: [] }] });
        expect(operations().map(row => [row.externalId, row.type, row.subType])).toEqual([
            ['m-in', 'DEPOSIT', 'FIAT_DEPOSIT'], ['m-buy', 'BUY', undefined], ['m-coupon', 'INCOME', 'DIVIDEND'],
        ]);
        expect(unexplained()).toEqual([]);

        // The bank says 15 shares at 44 (660): 10 cost 452.45, so the 5 held before cost 207.55
        const before = openings().find(row => row.assetIsin === MONDE.isin);
        expect(before).toMatchObject({ quantity: '5', transactionDate: `${day(-201)}T00:00:00.000Z`, isFiscal: false });
        expect(before?.metadata?.costDelta).toBeCloseTo(207.55, 6);
        expect(position(MONDE.isin)).toMatchObject({ quantity: 15 });
        expect(position(MONDE.isin)?.avgCost).toBeCloseTo(44, 6);

        // The money follows: 47.45 before, 1000 in, 452.45 spent, 5 received
        expect(heldOn(day(-201))).toEqual({ EUR: 47.45, [MONDE.isin]: 5, [AIR.isin]: 3 });
        expect(heldOn(day(-150))).toMatchObject({ EUR: 1047.45, [MONDE.isin]: 5 });
        expect(heldOn(day(-99))).toMatchObject({ EUR: 595, [MONDE.isin]: 15 });
        expect(heldOn(TODAY)).toEqual({ EUR: 600, [MONDE.isin]: 15, [AIR.isin]: 3 });
        expect((await connectionService.getConnection(connection.id))?.cursor['pea-1']).toMatchObject({ lastActivityDate: `${day(-50)}T00:00:00.000Z` });
    });

    it('writes nothing when the bank says the same again', async () => {
        const connection = await connect();
        await sync(connection.id, true);
        const written = JSON.stringify(rows());
        const report = await sync(connection.id);
        expect(sent.at(-1)?.history).toEqual({ since: day(-45) });
        expect(report.accounts[0].imported).toBe(0);
        expect(JSON.stringify(rows())).toBe(written);
        // Reconnected: the 12 months are read again, and are already there
        await sync(connection.id, true);
        expect(JSON.stringify(rows())).toBe(written);
    });

    it('lets an operation listed late take the place of the difference it explains', async () => {
        const connection = await connect();
        await sync(connection.id, true);
        state = { ...state, holdings: [line(MONDE, '17', '44.2'), line(AIR, '3', '150'), cash('508')] };
        await sync(connection.id);
        expect(unexplained().length).toBeGreaterThan(0);
        expect(position(MONDE.isin)?.quantity).toBe(17);

        state = { ...state, transactions: [op('m-late', -1, '-92', 'ACHAT COMPTANT', { ...MONDE, quantity: '2', unitValue: '45' })] };
        const report = await sync(connection.id);
        expect(report.accounts[0].imported).toBe(1);
        expect(unexplained()).toEqual([]);
        expect(heldOn(TODAY)).toEqual({ EUR: 508, [MONDE.isin]: 17, [AIR.isin]: 3 });
        // The older operations are no longer in what the bank shows: they stay
        expect(operations()).toHaveLength(4);
    });

    it('follows an operation the bank cancels or changes, but never one the user changed or deleted', async () => {
        state.transactions = [PAID_IN, op('m-a', -10, '-90', 'ACHAT COMPTANT', { ...MONDE, quantity: '2', unitValue: '45' }), op('m-b', -9, '3', 'DIVIDENDE', AIR), op('m-c', -8, '4', 'DIVIDENDE', AIR)];
        const connection = await connect();
        await sync(connection.id, true);
        const kept = operations().find(row => row.externalId === 'm-c');
        await deleteOperation(operations().find(row => row.externalId === 'm-b')!.id);

        db.saveUnifiedTransactions(db.getUnifiedTransactions().map(row => (row.id === kept?.id ? { ...row, amountPrimary: '4.5', version: 2 } : row)));
        state.transactions = [op('m-b', -9, '3', 'DIVIDENDE', AIR), op('m-d', -7, '1', 'DIVIDENDE', AIR)];
        const report = await sync(connection.id);
        expect(report.accounts[0]).toMatchObject({ removed: 1 });
        expect(operations().map(row => row.externalId)).toEqual(['m-in', 'm-c', 'm-d']);
        expect(operations().find(row => row.externalId === 'm-c')?.amountPrimary).toBe('4.5');
        expect(heldOn(TODAY)).toEqual({ EUR: 600, [MONDE.isin]: 15, [AIR.isin]: 3 });
    });

    it('gives a sale the cost the bank showed before it', async () => {
        // Positions only at first (an older bank module), then the history comes with a sale of everything
        state = { holdings: [line(AIR, '3', '150'), cash('100')], historyWarnings: ['history_unavailable'], transactions: null };
        const connection = await connect();
        const first = await sync(connection.id, true);
        expect(first.accounts[0].historyWarnings).toEqual(['market_history_unavailable']);
        expect(position(AIR.isin)?.quantity).toBe(3);

        state = { holdings: [cash('618')], transactions: [op('m-sell', 0, '518', 'VENTE COMPTANT', { ...AIR, quantity: '3', unitValue: '173' })] };
        await sync(connection.id);
        const [sale] = buildRealizedEvents(rows());
        expect(sale).toMatchObject({ quantity: 3 });
        expect(sale.costRemoved).toBeCloseTo(450, 6);
        expect(position(AIR.isin)?.quantity ?? 0).toBe(0);
        expect(heldOn(TODAY)).toEqual({ EUR: 618 });
    });

    it('leaves what a file already gave, and goes on from its last day', async () => {
        const monde = await instrumentService.findOrCreateInstrument({ symbol: MONDE.isin, isin: MONDE.isin, name: MONDE.name, type: 'etf', denominationCurrency: 'EUR' });
        db.saveUnifiedTransactions([{
            id: 'utx-file', ownerId: 'u', accountId: 'acc-pea', instrumentId: monde.id, batchId: 'batch-file', rowHash: 'file', sourceOrigin: 'FILE', isSynthetic: false,
            isFiscal: true, sourceMode: 'history', transactionDate: `${day(-99)}T09:00:00.000Z`, type: 'BUY', rawType: 'Achat', label: 'Achat', rawLabel: 'Achat', amountPrimary: '-660',
            assetIsin: MONDE.isin, assetSymbol: MONDE.isin, quantity: '15', priceUnit: '44', createdAt: `${day(-99)}T09:00:00.000Z`, updatedAt: `${day(-99)}T09:00:00.000Z`, version: 1,
        }]);
        const connection = await connect();
        await sync(connection.id, true);
        // The purchase of day −100 is in the file already; only what came after its last row is read
        expect(operations().map(row => row.externalId ?? row.id)).toEqual(['utx-file', 'm-coupon']);
        expect(openings()).toEqual([]);
        expect(heldOn(TODAY)).toEqual({ EUR: 600, [MONDE.isin]: 15, [AIR.isin]: 3 });
        await sync(connection.id, true);
        expect(operations()).toHaveLength(2);
    });

    it('fills the time between a file and now, the differences written by earlier syncs giving way', async () => {
        const monde = await instrumentService.findOrCreateInstrument({ symbol: MONDE.isin, isin: MONDE.isin, name: MONDE.name, type: 'etf', denominationCurrency: 'EUR' });
        db.saveUnifiedTransactions([{
            id: 'utx-file', ownerId: 'u', accountId: 'acc-pea', instrumentId: monde.id, batchId: 'batch-file', rowHash: 'file', sourceOrigin: 'FILE', isSynthetic: false,
            isFiscal: true, sourceMode: 'history', transactionDate: `${day(-150)}T09:00:00.000Z`, type: 'BUY', rawType: 'Achat', label: 'Achat', rawLabel: 'Achat', amountPrimary: '-220',
            assetIsin: MONDE.isin, assetSymbol: MONDE.isin, quantity: '5', priceUnit: '44', createdAt: `${day(-150)}T09:00:00.000Z`, updatedAt: `${day(-150)}T09:00:00.000Z`, version: 1,
        }]);
        // The bank gives no history at first: its positions are followed, ten shares more than the file
        state = { ...state, transactions: null, historyWarnings: ['history_failed'] };
        const connection = await connect();
        await sync(connection.id, true);
        expect(unexplained().length).toBeGreaterThan(0);

        state = { ...state, transactions: [PAID_IN, BOUGHT, COUPON], historyWarnings: undefined };
        await sync(connection.id, true);
        expect(operations().map(row => row.externalId ?? row.id)).toEqual(['utx-file', 'm-buy', 'm-coupon']);
        expect(heldOn(TODAY)).toEqual({ EUR: 600, [MONDE.isin]: 15, [AIR.isin]: 3 });
        expect(heldOn(day(-90))[MONDE.isin]).toBe(15);
        expect(unexplained().some(row => row.assetIsin === MONDE.isin && Number(row.quantity) > 0)).toBe(false);
    });

    it('keeps the balance of the bank on an account a file filled first, money paid in included (TGLA-375)', async () => {
        const monde = await instrumentService.findOrCreateInstrument({ symbol: MONDE.isin, isin: MONDE.isin, name: MONDE.name, type: 'etf', denominationCurrency: 'EUR' });
        const euros = await instrumentService.findOrCreateInstrument({ symbol: 'EUR', currencyCode: 'EUR', type: 'cash', denominationCurrency: 'EUR' });
        const fromFile = (id: string, offset: number, fields: Partial<UnifiedTransaction>): UnifiedTransaction => ({
            id, ownerId: 'u', accountId: 'acc-pea', instrumentId: monde.id, batchId: 'batch-file', rowHash: id, sourceOrigin: 'FILE', isSynthetic: false, isFiscal: true, sourceMode: 'history',
            transactionDate: `${day(offset)}T09:00:00.000Z`, type: 'BUY', rawType: 'x', label: 'x', rawLabel: 'x', amountPrimary: '0', createdAt: `${day(offset)}T09:00:00.000Z`, updatedAt: `${day(offset)}T09:00:00.000Z`, version: 1, ...fields,
        } as UnifiedTransaction);
        db.saveUnifiedTransactions([
            fromFile('utx-paid', -160, { type: 'DEPOSIT', instrumentId: euros.id, assetSymbol: 'EUR', amountPrimary: '1300', quantity: '1300', priceUnit: '1' }),
            fromFile('utx-bought', -150, { assetIsin: MONDE.isin, assetSymbol: MONDE.isin, amountPrimary: '-220', quantity: '5', priceUnit: '44' }),
        ]);
        const connection = await connect();
        await sync(connection.id, true);
        expect(operations().map(row => row.externalId ?? row.id)).toEqual(['utx-paid', 'utx-bought', 'm-buy', 'm-coupon']);
        expect(position('EUR')?.quantity).toBeCloseTo(600, 6);
        const written = JSON.stringify(rows());
        await sync(connection.id);
        expect(JSON.stringify(rows())).toBe(written);

        state = { ...state, holdings: [line(MONDE, '17', '44.2'), line(AIR, '3', '150'), cash('508')] };
        await sync(connection.id);
        expect(position('EUR')?.quantity).toBeCloseTo(508, 6);
        state = { ...state, transactions: [op('m-late', -1, '-92', 'ACHAT COMPTANT', { ...MONDE, quantity: '2', unitValue: '45' })] };
        await sync(connection.id);
        expect(position('EUR')?.quantity).toBeCloseTo(508, 6);
        expect(position(MONDE.isin)?.quantity).toBe(17);
    });

    it('after a long absence, reads from the last read on', async () => {
        const connection = await connect();
        await sync(connection.id, true);
        const cursor = (await connectionService.getConnection(connection.id))?.cursor['pea-1'];
        expect(cursor?.operationsTo).toBe(TODAY);
        await connectionService.updateConnection(connection.id, { cursor: { 'pea-1': { ...cursor, operationsTo: day(-90) } } });
        await sync(connection.id);
        expect(sent.at(-1)?.history).toEqual({ since: day(-100) });
    });

    it('keeps the positions when the bank refuses the operations, and says why', async () => {
        state = { ...state, transactions: null, historyWarnings: ['history_failed'] };
        const connection = await connect();
        const report = await sync(connection.id, true);
        expect(report.accounts[0].historyWarnings).toEqual(['history_failed']);
        expect(operations()).toEqual([]);
        expect(heldOn(TODAY)).toEqual({ EUR: 600, [MONDE.isin]: 15, [AIR.isin]: 3 });
        // Asked again for the whole year next time
        state = { ...state, transactions: [PAID_IN, BOUGHT, COUPON], historyWarnings: undefined };
        await sync(connection.id);
        expect(sent.at(-1)?.history).not.toEqual({ since: day(-45) });
        expect(operations()).toHaveLength(3);
        expect(unexplained()).toEqual([]);
    });

    it('does not ask for a year again and again when the bank has no history to give', async () => {
        state = { ...state, transactions: null, historyWarnings: ['history_unavailable'] };
        const connection = await connect();
        await sync(connection.id, true);
        await sync(connection.id);
        expect(sent.at(-1)?.history).toEqual({ since: day(-45) });
    });

    it('says when purchases come without their number of shares, the positions staying right', async () => {
        state.transactions = [PAID_IN, op('m-blind', -100, '-452.45', `ACHAT COMPTANT ${MONDE.name} (${MONDE.isin})`, { isin: MONDE.isin })];
        const connection = await connect();
        const report = await sync(connection.id, true);
        expect(report.accounts[0].historyWarnings).toEqual(['trades_without_quantity']);
        expect(operations().map(row => row.externalId)).toEqual(['m-in']);
        expect(heldOn(TODAY)).toEqual({ EUR: 600, [MONDE.isin]: 15, [AIR.isin]: 3 });
        expect(heldOn(day(-99))).toMatchObject({ EUR: 600 });
    });

    it('does not read a life insurance this way', async () => {
        db.saveAccounts(db.getAccounts().map(account => ({ ...account, wrapperType: 'ASSURANCE_VIE' as const })));
        state = { holdings: [line(MONDE, '15', '44')] };
        const connection = await connect();
        const report = await sync(connection.id, true);
        expect(sent[0].history).toBeUndefined();
        expect(report.accounts[0].historyWarnings).toBeUndefined();
        expect(position(MONDE.isin)?.quantity).toBe(15);
    });

    it('does not call a gap a position held since before the read, its cost coming from the bank', async () => {
        state.transactions = [PAID_IN, BOUGHT];
        const connection = await connect();
        await sync(connection.id, true);
        expect(accountCoverage('acc-pea')).toMatchObject({ operations: 2, firstDay: day(-200), gaps: [] });

        // Without a cost from the bank, it is one
        await syncEngine.removeConnection(connection.id);
        db.saveAccounts([{ id: 'acc-pea', ownerId: 'u', instituteId: 'inst', name: 'PEA', type: 'investment', wrapperType: 'PEA', defaultCurrency: 'EUR', isActive: true } as never]);
        state.holdings = [line(MONDE, '15', '44'), line(AIR, '3', null), cash('600')];
        await sync((await connect()).id, true);
        expect(accountCoverage('acc-pea').gaps).toEqual([AIR.isin]);
    });
});
