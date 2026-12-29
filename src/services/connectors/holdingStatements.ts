/**
 * Dated statements of the accounts a sync reads (Epic E55 — TGLA-368): what the provider said each account held, from
 * which day to which day. Kept for good, with or without the connection: they show what an account held on a day the
 * operations read do not reach (a 1st of January for the wealth tax, a year end), and where its history has gaps
 * (quantities the operations recorded do not explain).
 *
 * One entry per change and per connection (several wallets can be read into one account): a statement equal to the last
 * one of its connection only moves its last day, so years of daily syncs of a quiet account stay a single entry.
 */
import { appStorage } from '../storage/appStorage';
import type { NormalizedHolding, SyncAccountReport } from '../../types/connections';

export const HOLDING_STATEMENTS_KEY = 'glassfolio_holding_statements';

export interface StatementLine {
    /** ISIN, else symbol, upper case: the key the journal and the provider share */
    asset: string;
    symbol?: string;
    isin?: string;
    quantity: string;
}

export interface HoldingStatement {
    connectionId: string;
    /** First day (YYYY-MM-DD) the provider gave these holdings */
    from: string;
    /** Last day it confirmed them */
    to: string;
    lines: StatementLine[];
    /** Assets whose quantity the recorded operations did not explain that day */
    drift: SyncAccountReport['drift'];
}

type Store = Record<string, HoldingStatement[]>;

function read(): Store {
    try {
        const raw = appStorage.getItem(HOLDING_STATEMENTS_KEY);
        const parsed: unknown = raw ? JSON.parse(raw) : {};
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Store : {};
    } catch {
        return {};
    }
}

function write(store: Store): void {
    try {
        appStorage.setItem(HOLDING_STATEMENTS_KEY, JSON.stringify(store));
    } catch {
        // Storage full or locked: the next sync records the statement again
    }
}

const lineOf = (holding: NormalizedHolding): StatementLine => ({
    asset: (holding.isin || holding.symbol || '').toUpperCase(),
    ...(holding.symbol ? { symbol: holding.symbol } : {}),
    ...(holding.isin ? { isin: holding.isin } : {}),
    quantity: holding.quantity,
});

const sameLines = (a: readonly StatementLine[], b: readonly StatementLine[]): boolean =>
    a.length === b.length && a.every((line, index) => line.asset === b[index].asset && Number(line.quantity) === Number(b[index].quantity));

const sameDrift = (a: SyncAccountReport['drift'], b: SyncAccountReport['drift']): boolean =>
    a.length === b.length && a.every((item, index) => item.asset === b[index].asset && item.providerQuantity === b[index].providerQuantity && item.journalQuantity === b[index].journalQuantity);

export const holdingStatements = {
    /** What a sync read for an account today; an unchanged statement only extends the last one of its connection. */
    record(accountId: string, input: { connectionId: string; day: string; holdings: readonly NormalizedHolding[]; drift: SyncAccountReport['drift'] }): void {
        const lines = input.holdings
            .map(lineOf)
            .filter(line => line.asset && Number.isFinite(Number(line.quantity)) && Number(line.quantity) !== 0)
            .sort((a, b) => a.asset.localeCompare(b.asset));
        const drift = [...input.drift].sort((a, b) => a.asset.localeCompare(b.asset));
        const store = read();
        const list = store[accountId] ?? [];
        const lastIndex = list.map(statement => statement.connectionId).lastIndexOf(input.connectionId);
        const last = lastIndex < 0 ? undefined : list[lastIndex];
        if (last && sameLines(last.lines, lines) && sameDrift(last.drift, drift)) {
            if (input.day > last.to) last.to = input.day;
        } else if (last && last.from === input.day) {
            // A second sync the same day: its answer replaces the morning's
            list[lastIndex] = { ...last, to: input.day, lines, drift };
        } else {
            list.push({ connectionId: input.connectionId, from: input.day, to: input.day, lines, drift });
        }
        store[accountId] = list;
        write(store);
    },

    /** Every statement of an account, oldest first. */
    of(accountId: string): HoldingStatement[] {
        return read()[accountId] ?? [];
    },

    /** The last statement of each connection read into an account: together, what the account holds. */
    latest(accountId: string): HoldingStatement[] {
        const byConnection = new Map<string, HoldingStatement>();
        for (const statement of read()[accountId] ?? []) byConnection.set(statement.connectionId, statement);
        return [...byConnection.values()];
    },

    /** What the providers said the account held on a day: the statements that cover it, one per connection. */
    on(accountId: string, day: string): HoldingStatement[] {
        return (read()[accountId] ?? []).filter(statement => statement.from <= day && day <= statement.to);
    },

    /** A connection removed with everything it recorded: its statements go too. */
    forgetConnection(connectionId: string): void {
        const store = read();
        let changed = false;
        for (const [accountId, list] of Object.entries(store)) {
            const kept = list.filter(statement => statement.connectionId !== connectionId);
            if (kept.length === list.length) continue;
            changed = true;
            if (kept.length > 0) store[accountId] = kept;
            else delete store[accountId];
        }
        if (changed) write(store);
    },
};
