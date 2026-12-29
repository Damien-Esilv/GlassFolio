/**
 * What every kind of sync shares (TGLA-221, TGLA-359): the account being synced, the instrument of a line, the journal
 * compared with the provider, and the dated statement of what the provider said.
 */
import type { Instrument } from '../../types';
import type { UnifiedTransaction } from '../../types/types.backend';
import type { NormalizedActivity, NormalizedHolding, SafeConnection, SyncAccountReport } from '../../types/connections';
import { transactionManager } from '../core/transactionManager';
import { db } from '../db';
import { getAccountContext } from '../import/accountContext';
import { instrumentService, type AssetHint } from '../instrumentService';
import { isinResolver } from '../market/isinResolver';
import { buildLedger, overdraftRule, quantityDelta } from '../portfolio/positionLedger';
import { readSettledJournal } from '../portfolio/settledJournal';
import { decimalText } from '../../utils/decimal';
import { connectionService } from './connectionService';
import { holdingStatements, type StatementLine } from './holdingStatements';
import type { AdapterContext, SourceAdapter } from './types';

const LOCK_WAIT_MS = 30_000;
const LOCK_POLL_MS = 500;
const FUTURE_TOLERANCE_MS = 24 * 60 * 60 * 1000;
const DRIFT_RELATIVE_TOLERANCE = 1e-6;
const DRIFT_ABSOLUTE_TOLERANCE = 1e-8;
/** Types of the rows that bring the journal to a balance, never counted for tax */
export const ADJUSTMENT_TYPES: ReadonlySet<string> = new Set(['BALANCE_ADJUSTMENT', 'SNAPSHOT_ADJUSTMENT']);

/** One account of a connection, in one run of its sync. */
export interface AccountRunContext {
    adapter: SourceAdapter;
    ctx: AdapterContext;
    connection: SafeConnection;
    externalAccountId: string;
    accountId: string;
    userId: string;
    fileName: string;
}

/** Resolves the market symbol of a listing (e.g. ISIN → CW8.PA); set by the ISIN resolver. */
export type ListingResolver = (isin: string, currency: string) => Promise<string | undefined>;
let listingResolver: ListingResolver | null = (isin, currency) => isinResolver.resolve(isin, currency);

export function setListingResolver(resolver: ListingResolver | null): void {
    listingResolver = resolver;
}

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

/** Waits for an import being saved to end; false when it takes too long. */
export async function waitForIdleImport(): Promise<boolean> {
    const deadline = Date.now() + LOCK_WAIT_MS;
    while (transactionManager.isBusy()) {
        if (Date.now() > deadline) return false;
        await sleep(LOCK_POLL_MS);
    }
    return true;
}

const isFiniteDecimal = (value: string | undefined): boolean =>
    value === undefined || value === '' || Number.isFinite(Number(value));

export function isValidActivity(activity: NormalizedActivity, now: number): boolean {
    const time = Date.parse(activity.date);
    if (Number.isNaN(time) || time > now + FUTURE_TOLERANCE_MS) return false;
    return isFiniteDecimal(activity.amount) && isFiniteDecimal(activity.quantity)
        && isFiniteDecimal(activity.price) && isFiniteDecimal(activity.fee);
}

/** Key the dedup hash and the drift check use for an asset, like a file import does. */
export const assetKeyOf = (item: { isin?: string; symbol?: string; currency: string }): string =>
    (item.isin || item.symbol || item.currency).toUpperCase().trim();

/** The instrument of a line, created when the account had none like it (`created` keeps the new ones, to undo). */
export async function resolveInstrument(
    item: Pick<NormalizedActivity, 'isin' | 'symbol' | 'name' | 'instrumentType' | 'network' | 'contractAddress' | 'coingeckoId' | 'currency'>,
    accountId: string,
    created: string[]
): Promise<Instrument> {
    const context = getAccountContext(accountId);
    const isin = item.isin?.toUpperCase().trim();
    const isCash = !isin && !item.symbol;
    let symbol = item.symbol?.toUpperCase().trim();
    if (isin && !db.findInstrumentByMarketId({ isin }) && listingResolver) {
        symbol = (await listingResolver(isin, item.currency).catch(() => undefined)) ?? symbol;
    }
    const hint: AssetHint = isCash
        ? { symbol: item.currency, currencyCode: item.currency, type: 'cash', denominationCurrency: item.currency }
        : {
            symbol: symbol || isin || 'UNKNOWN',
            isin,
            name: item.name,
            type: item.instrumentType,
            network: item.network,
            contractAddress: item.contractAddress,
            coingeckoId: item.coingeckoId,
            exchange: context.exchange,
            denominationCurrency: item.currency,
            accountType: context.accountType,
            instituteType: context.instituteType,
        };
    const before = new Set(db.getInstruments().map(instrument => instrument.id));
    const instrument = await instrumentService.findOrCreateInstrument(hint);
    if (!before.has(instrument.id)) created.push(instrument.id);
    return instrument;
}

/** Key of the asset of a journal row (its ISIN, else its symbol), the same as the provider's lines (`assetKeyOf`). */
export function assetKeyReader(): (row: Pick<UnifiedTransaction, 'instrumentId' | 'assetIsin' | 'assetSymbol'>) => string | undefined {
    const instruments = new Map(db.getInstruments().map(instrument => [instrument.id, instrument]));
    return row => {
        const identifier = row.instrumentId ? instruments.get(row.instrumentId)?.marketIdentifier : undefined;
        return (identifier?.isin || identifier?.symbol || row.assetIsin || row.assetSymbol || '').toUpperCase() || undefined;
    };
}

/** Journal quantity per asset key for one account. */
export function journalQuantities(accountId: string): Map<string, number> {
    const keyOf = assetKeyReader();
    const quantities = new Map<string, number>();
    for (const entry of buildLedger(readSettledJournal(accountId), { allowsOverdraft: overdraftRule(db.getAccounts()) }).values()) {
        const key = keyOf(entry.lastTx);
        if (!key) continue;
        quantities.set(key, (quantities.get(key) ?? 0) + entry.state.quantity);
    }
    return quantities;
}

/** Assets whose quantity in the journal is not what the provider says, plus what other connections hold of them (`elsewhere`). */
export function computeDrift(holdings: NormalizedHolding[], accountId: string, elsewhere: ReadonlyMap<string, number> = new Map()): SyncAccountReport['drift'] {
    const journal = journalQuantities(accountId);
    const drift: SyncAccountReport['drift'] = [];
    for (const holding of holdings) {
        const key = assetKeyOf(holding);
        const provider = Number(holding.quantity) + (elsewhere.get(key) ?? 0);
        const stored = journal.get(key) ?? 0;
        const tolerance = Math.max(DRIFT_ABSOLUTE_TOLERANCE, Math.abs(provider) * DRIFT_RELATIVE_TOLERANCE);
        if (Number.isFinite(provider) && Math.abs(provider - stored) > tolerance) {
            drift.push({ asset: key, providerQuantity: elsewhere.has(key) ? decimalText(provider) : holding.quantity, journalQuantity: String(stored) });
        }
    }
    return drift;
}

/**
 * Average cost proposed for a holding the provider gives without one (a wallet): the
 * quantity-weighted average cost of the same asset in the other accounts, else 0.
 */
export function fallbackAverageCost(holding: NormalizedHolding, accountId: string): string {
    const key = assetKeyOf(holding);
    let quantity = 0;
    let cost = 0;
    for (const position of db.getPositions()) {
        if (position.accountId === accountId) continue;
        const positionKey = (position.isin || position.symbol || '').toUpperCase();
        if (positionKey !== key && position.symbol?.toUpperCase() !== holding.symbol?.toUpperCase()) continue;
        if (position.quantity > 0 && Number.isFinite(position.avgCost)) {
            quantity += position.quantity;
            cost += position.quantity * position.avgCost;
        }
    }
    return quantity > 0 ? String(cost / quantity) : '0';
}

export const today = (): string => new Date().toISOString().slice(0, 10);

/** What the provider said the account held today, kept for good (TGLA-368). A bank balance alone is its operations' business. */
export function recordStatement(run: AccountRunContext, holdings: readonly NormalizedHolding[], drift: SyncAccountReport['drift']): void {
    if (holdings.length === 0 || holdings.every(holding => holding.instrumentType === 'cash')) return;
    holdingStatements.record(run.accountId, { connectionId: run.connection.id, day: today(), holdings, drift });
}

/**
 * Holdings of several provider accounts mapped to one GlassFolio account, summed by asset: two
 * snapshots of the same account would otherwise overwrite each other.
 */
export function mergeHoldings(holdings: NormalizedHolding[]): NormalizedHolding[] {
    const merged = new Map<string, NormalizedHolding>();
    for (const holding of holdings) {
        const key = assetKeyOf(holding);
        const current = merged.get(key);
        if (!current) {
            merged.set(key, { ...holding });
            continue;
        }
        const quantity = Number(current.quantity) + Number(holding.quantity);
        const bothCosted = current.avgCost !== undefined && holding.avgCost !== undefined && quantity > 0;
        merged.set(key, {
            ...current,
            quantity: decimalText(quantity),
            avgCost: bothCosted
                ? String((Number(current.avgCost) * Number(current.quantity) + Number(holding.avgCost) * Number(holding.quantity)) / quantity)
                : undefined,
        });
    }
    return [...merged.values()];
}

/**
 * What the other connections read into the account hold of each asset: their last statement, else what they recorded.
 * `assetOf` and `lineAsset` give the key of the asset of a journal row and of a statement line.
 */
export function heldByOthers(
    run: Pick<AccountRunContext, 'accountId' | 'connection'>,
    rows: readonly UnifiedTransaction[],
    assetOf: (row: UnifiedTransaction) => string | undefined,
    lineAsset: (line: StatementLine) => string = line => line.asset,
): Map<string, number> {
    const held = new Map<string, number>();
    const others = connectionService.exportMetadata()
        .filter(other => other.id !== run.connection.id && Object.values(other.accountMap).includes(run.accountId));
    if (others.length === 0) return held;
    const add = (asset: string | undefined, quantity: number): void => {
        if (asset && Number.isFinite(quantity)) held.set(asset, (held.get(asset) ?? 0) + quantity);
    };
    const statements = new Map(holdingStatements.latest(run.accountId).map(statement => [statement.connectionId, statement]));
    for (const other of others) {
        const statement = statements.get(other.id);
        if (statement) {
            for (const line of statement.lines) add(lineAsset(line).toUpperCase().trim(), Number(line.quantity));
            continue;
        }
        const batchIds = connectionBatchIds(other.id);
        for (const row of rows) if (batchIds.has(row.batchId)) add(assetOf(row), quantityDelta(row));
    }
    return held;
}

/** Batches a connection committed (operations, balances, openings): the rows a sync may still change. */
export const connectionBatchIds = (connectionId: string): Set<string> =>
    new Set(db.getImportBatches().filter(batch => batch.metadata?.connectionId === connectionId).map(batch => batch.id));
