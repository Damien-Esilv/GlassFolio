/**
 * Sync of a wallet with its history (Epic E55 — TGLA-359): reads its blockchains, then writes in one go what
 * `walletPlan.ts` says to change — the operations, the income of the tokens that grow on their own, and what brings the
 * account to the balance of the chain.
 *
 * A plan needs things that take time: the instrument of a new coin, the price of a day, the end of an import being
 * saved. It is made again, from the journal as it is, each time something had to be waited for, and written at once when
 * it lacks nothing: a change made meanwhile is never lost.
 */
import type { Instrument } from '../../types';
import { ENGINE_VERSION, VALID_FIAT_CURRENCIES, type ImportBatch, type UnifiedTransaction } from '../../types/types.backend';
import type { ChainCursor, ConnectionCursor, NormalizedHolding, SyncAccountReport } from '../../types/connections';
import { decimalText } from '../../utils/decimal';
import { computeFileHash, transactionManager } from '../core/transactionManager';
import { CHAIN_OPERATIONS_PER_RECORD, db, instrumentKind } from '../db';
import { removeInstruments } from '../import/instrumentDrafts';
import { chainOf, isFeeRefund, isPlacement } from '../portfolio/ownTransfers';
import { portfolioService } from '../portfolioService';
import { packChainRows } from '../storage/chainRecords';
import { isVaultQuotaError } from '../storage/vaultQuota';
import { vaultUsage } from '../storage/vaultUsage';
import { loadCryptoPrices } from '../tax/collect/historicalPrices';
import { connectionService } from './connectionService';
import { growsAlone } from './sources/walletAssets';
import {
    ADJUSTMENT_TYPES,
    connectionBatchIds,
    fallbackAverageCost,
    heldByOthers,
    isValidActivity,
    mergeHoldings,
    recordStatement,
    resolveInstrument,
    waitForIdleImport,
    type AccountRunContext,
} from './syncShared';
import { ConnectorError } from './types';
import { classifyTransaction, dustUnits } from './walletHistory';
import { planBalances, planGrowth, planTransactions, transactionKey, type AssetBalance, type ReadTransaction } from './walletPlan';

/** Plans made before giving up: each one but the last finds what the next one needs */
const MAX_PLANS = 6;
const GROWTH_LABEL = 'staking reward';
const BALANCE_LABEL = 'Balance reconciliation';

/** What identifies a coin, to find or create its instrument and to price it. */
type Coin = Pick<NormalizedHolding, 'symbol' | 'name' | 'network' | 'contractAddress' | 'coingeckoId'> & { symbol: string };

const upper = (value: string | undefined): string => (value ?? '').trim().toUpperCase();
const dayOf = (date: string): string => date.slice(0, 10);

interface WalletReading {
    run: AccountRunContext;
    transactions: ReadTransaction[];
    /** What the wallet holds of each coin, its blockchains added up */
    holdings: ReadonlyMap<string, NormalizedHolding>;
    chains: Record<string, ChainCursor>;
    warnings: string[];
    /** The history was read to its end: what it does not explain will not come with the next sync */
    complete: boolean;
    /** Currency of the instruments this sync creates */
    currency: string;
    readAt: string;
    /** Batch of the rows this sync adds */
    batchId: string;
}

/** Smallest quantity of a coin worth a row. */
const dustOf = ({ symbol, decimals = 18 }: NormalizedHolding): number => Number(dustUnits({ symbol: symbol ?? '', decimals })) / 10 ** decimals;

async function readWallet(run: AccountRunContext): Promise<WalletReading> {
    const { adapter, ctx, connection, externalAccountId, accountId } = run;
    if (!adapter.fetchWallet) throw new ConnectorError('unknown', 'No wallet reader');
    const read = await adapter.fetchWallet(ctx, externalAccountId, connection.cursor[externalAccountId]);
    const accountCurrency = upper(db.getAccountById(accountId)?.defaultCurrency);
    const currency = (VALID_FIAT_CURRENCIES as readonly string[]).includes(accountCurrency) ? accountCurrency : 'USD';
    const now = Date.now();
    return {
        run,
        transactions: [...read.transactions]
            .sort((a, b) => Date.parse(a.date) - Date.parse(b.date))
            .map(tx => ({
                chain: tx.chain,
                hash: tx.hash,
                date: tx.date,
                activities: classifyTransaction(tx, externalAccountId, currency).filter(activity => isValidActivity(activity, now)),
            })),
        holdings: new Map(mergeHoldings(read.holdings).map(holding => [upper(holding.symbol), holding])),
        chains: read.chains,
        warnings: read.warnings,
        complete: read.warnings.length === 0 && !Object.values(read.chains).some(chain => chain.pending),
        currency,
        readAt: new Date(now).toISOString(),
        batchId: `batch-chain-${now}-${crypto.randomUUID().slice(0, 8)}`,
    };
}

/** Instruments and prices of a sync: what a plan finds missing is noted, then looked up, once each. */
class Lookups {
    /** Instruments this sync created: the ones nothing uses in the end are removed */
    readonly created: string[] = [];
    private readonly reading: WalletReading;
    private readonly instrumentIds = new Map<string, string>();
    private readonly prices = new Map<string, number>();
    private readonly askedPrices = new Set<string>();
    private readonly missingCoins = new Map<string, Coin>();
    private readonly missingPrices = new Map<string, { coin: Coin; currency: string; day: string }>();
    private coins = new Map<string, Instrument>();

    constructor(reading: WalletReading) {
        this.reading = reading;
    }

    /** The instrument of each coin as the vault has them now: the one its rows use, else a coin of that symbol. */
    refresh(instruments: readonly Instrument[], rows: readonly UnifiedTransaction[]): void {
        const byId = new Map(instruments.map(instrument => [instrument.id, instrument]));
        const coins = new Map<string, Instrument>();
        for (const kind of ['coin', undefined] as const) {
            for (const instrument of instruments) {
                const symbol = upper(instrument.marketIdentifier.symbol);
                if (instrumentKind(instrument.type) === kind && !coins.has(symbol)) coins.set(symbol, instrument);
            }
        }
        for (const [symbol, id] of [...this.instrumentIds, ...rows.filter(chainOf).map(row => [upper(row.assetSymbol), row.instrumentId] as const)]) {
            const instrument = byId.get(id);
            if (instrument) coins.set(symbol, instrument);
        }
        this.coins = coins;
    }

    /** The instrument of a coin if it has one. */
    known(symbol: string): Instrument | undefined {
        return this.coins.get(symbol);
    }

    /** The instrument of a coin about to be written: created, or completed with what the blockchain says of it. */
    instrumentOf(coin: Coin): Instrument | undefined {
        const symbol = upper(coin.symbol);
        const instrument = this.coins.get(symbol);
        const incomplete = instrument && !instrument.marketIdentifier.coingeckoId && coin.coingeckoId && upper(instrument.marketIdentifier.symbol) === symbol;
        if (!this.instrumentIds.has(symbol) && (!instrument || incomplete)) this.missingCoins.set(symbol, coin);
        return instrument;
    }

    /** Price of a coin on a day, in the currency of its position. */
    priceOf(coin: Coin, day: string): number | undefined {
        const symbol = upper(coin.symbol);
        const currency = upper(this.coins.get(symbol)?.denominationCurrency) || this.reading.currency;
        const key = `${currency}|${symbol}|${day}`;
        if (!this.askedPrices.has(key)) this.missingPrices.set(key, { coin, currency, day });
        return this.prices.get(key);
    }

    get complete(): boolean {
        return this.missingCoins.size === 0 && this.missingPrices.size === 0;
    }

    async find(): Promise<void> {
        const { run, currency: newCurrency } = this.reading;
        for (const [symbol, coin] of this.missingCoins) {
            const instrument = await resolveInstrument({ ...coin, instrumentType: 'crypto', currency: newCurrency }, run.accountId, this.created);
            this.instrumentIds.set(symbol, instrument.id);
        }
        const requests = [...this.missingPrices];
        for (const currency of new Set(requests.map(([, request]) => request.currency))) {
            const mine = requests.filter(([, request]) => request.currency === currency);
            const { priceAt } = await loadCryptoPrices(mine.map(([, { coin, day }]) => ({ symbol: upper(coin.symbol), day, coingeckoId: coin.coingeckoId })), currency);
            for (const [key, { coin, day }] of mine) {
                const price = priceAt(upper(coin.symbol), day);
                if (price !== undefined && price > 0) this.prices.set(key, price);
                this.askedPrices.add(key);
            }
        }
        this.missingCoins.clear();
        this.missingPrices.clear();
    }
}

/** What a sync is about to write. */
interface WalletDraft {
    /** New rows, and the rows of the transactions written again (same ids), oldest first */
    add: UnifiedTransaction[];
    /** Rows changed where they are in the journal */
    replace: UnifiedTransaction[];
    remove: UnifiedTransaction[];
    known: number;
    drift: SyncAccountReport['drift'];
}

/** What the rows of a wallet do not have in common. */
type RowFields = Pick<UnifiedTransaction, 'transactionDate' | 'type' | 'rawType' | 'rawLabel' | 'quantity' | 'metadata'> & Partial<UnifiedTransaction>;

/** Coins that come in with a cost nobody gave: on screen, what they were worth that day stands for it. */
const needsCost = (row: Pick<UnifiedTransaction, 'type' | 'quantity' | 'metadata'>): boolean =>
    (row.type === 'DEPOSIT' && !isPlacement(row) && !isFeeRefund(row)) || (row.type === 'SWAP' && Number(row.quantity) > 0);

/** Plans the whole sync on the journal as it is now. Synchronous: nothing changes between this and its writing. */
function draftSync(reading: WalletReading, lookups: Lookups): WalletDraft {
    const { run, readAt } = reading;
    const { adapter, connection, accountId } = run;
    const journal = db.getUnifiedTransactionsByAccount(accountId);
    const instruments = db.getInstruments();
    const instrumentById = new Map(instruments.map(instrument => [instrument.id, instrument]));
    lookups.refresh(instruments, journal);

    // A listed security of the same symbol is another asset; a row read on-chain keeps the symbol of its coin
    const assetOf = (row: UnifiedTransaction): string | undefined => {
        const instrument = row.instrumentId ? instrumentById.get(row.instrumentId) : undefined;
        if (instrumentKind(instrument?.type) === 'security') return undefined;
        return upper((chainOf(row) ? row.assetSymbol : instrument?.marketIdentifier.symbol) || row.assetSymbol) || undefined;
    };
    const isManaged = (asset: string | undefined): asset is string => asset !== undefined && (adapter.ownsAsset?.(asset) ?? true);
    const connectionByBatch = new Map(db.getImportBatches().map(batch => [batch.id, batch.metadata?.connectionId]));
    const connectionOf = (row: UnifiedTransaction): string | undefined => connectionByBatch.get(row.batchId);
    const others = new Set(connectionService.exportMetadata().map(other => other.id).filter(id => id !== connection.id));
    const mine = connectionBatchIds(connection.id);
    const deletedIds = new Set(db.getCashflowTombstones().filter(item => item.accountId === accountId).flatMap(item => (item.externalId ? [item.externalId] : [])));
    const since = connection.historyStartDate ? dayOf(connection.historyStartDate) : undefined;

    const coins = new Map<string, Coin>();
    for (const { activities } of reading.transactions) for (const activity of activities) if (activity.symbol) coins.set(upper(activity.symbol), { ...activity, symbol: activity.symbol });
    for (const [symbol, holding] of reading.holdings) coins.set(symbol, { ...holding, symbol });
    const coinOf = (asset: string): Coin => {
        const { symbol: _symbol, isin: _isin, ...known } = lookups.known(asset)?.marketIdentifier ?? {};
        const { name, network, contractAddress, coingeckoId } = coins.get(asset) ?? known as Partial<Coin>;
        return { symbol: asset, name, network, contractAddress, coingeckoId };
    };

    let rank = 0;
    const newRow = (coin: Coin, instrumentId: string, fields: RowFields): UnifiedTransaction => ({
        id: `utx-${reading.batchId.slice('batch-'.length)}-${(rank += 1).toString(36)}`,
        ownerId: run.userId,
        accountId,
        instrumentId,
        batchId: reading.batchId,
        rowHash: '',
        sourceOrigin: 'API',
        isSynthetic: false,
        isFiscal: true,
        sourceMode: 'history',
        amountPrimary: '0',
        assetSymbol: coin.symbol,
        createdAt: readAt,
        updatedAt: readAt,
        version: 1,
        ...fields,
    });

    // 1. The operations read
    const plan = planTransactions({ transactions: reading.transactions, rows: journal, isMine: row => mine.has(row.batchId), deletedIds, since });
    const writtenAgain = new Map(plan.remove.map(row => [transactionKey(chainOf(row) ?? '', String(row.metadata?.txHash)), row]));
    const added = plan.add.map(({ activity, id }): UnifiedTransaction => {
        const coin = coinOf(upper(activity.symbol));
        const before = activity.onChain ? writtenAgain.get(transactionKey(activity.onChain.chain, activity.onChain.txHash)) : undefined;
        const row = newRow(coin, lookups.instrumentOf(coin)?.id ?? '', {
            ...(id ? { id } : {}),
            ...(before ? { batchId: before.batchId, createdAt: before.createdAt } : {}),
            externalId: activity.externalId,
            transactionDate: activity.date,
            type: activity.type,
            subType: activity.subType,
            rawType: activity.rawType,
            rawLabel: activity.rawLabel ?? activity.rawType,
            quantity: activity.quantity,
            metadata: { ...activity.onChain },
        });
        const price = needsCost(row) ? lookups.priceOf(coin, dayOf(activity.date)) : undefined;
        return price === undefined ? row : { ...row, metadata: { ...row.metadata, assumedUnitCost: price } };
    });

    // 2. The rows that stay, with the prices no source gave until now; the adjustments this sync may write again apart
    const gone = new Set(plan.remove);
    const replaced = new Map<string, UnifiedTransaction>();
    const adjustments: UnifiedTransaction[] = [];
    const operations: UnifiedTransaction[] = [];
    for (const row of journal) {
        if (gone.has(row)) continue;
        const owner = connectionOf(row);
        if (row.isSynthetic && ADJUSTMENT_TYPES.has(row.type) && isManaged(assetOf(row)) && owner && !others.has(owner)) {
            adjustments.push(row);
            continue;
        }
        const waits = mine.has(row.batchId) && chainOf(row) && needsCost(row) && !row.priceUnit && row.metadata?.assumedUnitCost === undefined;
        const price = waits ? lookups.priceOf(coinOf(upper(row.assetSymbol)), dayOf(row.transactionDate)) : undefined;
        if (price !== undefined) replaced.set(row.id, { ...row, metadata: { ...row.metadata, assumedUnitCost: price } });
        operations.push(replaced.get(row.id) ?? row);
    }
    operations.push(...added);

    // 3. What the account should hold
    const elsewhere = heldByOthers(run, journal, assetOf, line => line.symbol ?? line.asset);
    const managed = new Set([...reading.holdings.keys(), ...[...operations, ...adjustments].map(assetOf).filter(isManaged)]);
    const balances = [...managed].map((asset): AssetBalance => {
        const holding = reading.holdings.get(asset);
        const instrumentId = lookups.known(asset)?.id;
        return {
            asset,
            symbol: asset,
            ...(instrumentId ? { instrumentId } : {}),
            quantity: Number(holding?.quantity ?? 0) + (elsewhere.get(asset) ?? 0),
            dust: holding ? dustOf(holding) : 0,
            ...(reading.complete ? {} : { provisional: true }),
        };
    });

    // 4. The income of the tokens that grow on their own: only a whole history tells it from a transfer not listed yet
    const spent = new Set<UnifiedTransaction>();
    for (const { asset, symbol, quantity, dust } of reading.complete ? balances : []) {
        const coin = coinOf(asset);
        if (!growsAlone(coin.coingeckoId)) continue;
        const incomes = planGrowth({
            rows: operations.filter(row => assetOf(row) === asset),
            adjustments: adjustments.filter(row => assetOf(row) === asset),
            symbol, quantity, dust, deletedIds, now: readAt,
        });
        for (const { externalId, date, quantity: earned, row } of incomes) {
            if (row) {
                const next = { ...row, transactionDate: date, quantity: decimalText(earned), updatedAt: readAt };
                operations.splice(operations.indexOf(row), 1, ...(earned > 0 ? [next] : []));
                if (earned > 0) replaced.set(row.id, next);
                else spent.add(row);
                continue;
            }
            const income = newRow(coin, lookups.instrumentOf(coin)?.id ?? '', {
                externalId,
                transactionDate: date,
                type: 'INCOME',
                subType: 'STAKING_REWARD',
                rawType: GROWTH_LABEL,
                rawLabel: GROWTH_LABEL,
                quantity: decimalText(earned),
                metadata: { chain: coin.network, estimated: true },
            });
            operations.push(income);
            added.push(income);
        }
    }

    // 5. What the operations do not explain
    const unitCost = (asset: string, day: string): number =>
        lookups.priceOf(coinOf(asset), day)
        ?? Number(fallbackAverageCost({ externalAccountId: run.externalAccountId, symbol: asset, quantity: '0', currency: reading.currency }, accountId));
    const balancePlan = planBalances({ rows: operations, adjustments, assets: balances, assetOf, unitCost, openingDay: since, now: readAt });
    for (const { asset, instrumentId, date, delta, cost, provisional, opening } of balancePlan.adjust) {
        const coin = coinOf(asset);
        // Coins are taken out of the position that has them, even one whose rows have no instrument
        added.push(newRow(coin, instrumentId ?? (delta > 0 ? lookups.instrumentOf(coin)?.id ?? '' : ''), {
            transactionDate: date,
            isSynthetic: true,
            isFiscal: false,
            sourceMode: 'snapshot',
            type: 'BALANCE_ADJUSTMENT',
            rawType: BALANCE_LABEL,
            label: BALANCE_LABEL,
            rawLabel: BALANCE_LABEL,
            quantity: decimalText(Math.abs(delta)),
            ...(cost ? { priceUnit: decimalText(cost / delta) } : {}),
            metadata: {
                walletBalance: true,
                ...(provisional ? { provisional: true } : {}),
                ...(opening ? { opening: true } : {}),
                reconciliationType: delta > 0 ? 'increase' : 'decrease',
                ...(cost === undefined ? {} : { costDelta: cost }),
            },
        }));
    }

    return {
        add: added,
        replace: [...replaced.values()],
        remove: [...plan.remove, ...spent, ...balancePlan.remove],
        known: plan.known,
        drift: balancePlan.drift,
    };
}

const isStorageFull = (cause: unknown): boolean =>
    isVaultQuotaError(cause) || (cause as { name?: unknown } | undefined)?.name === 'QuotaExceededError';

/** Writes a draft whole, or not at all. */
function writeDraft({ add, replace, remove }: WalletDraft, reading: WalletReading, fileHash: string): void {
    const { run, readAt, batchId } = reading;
    const onChain = add.filter(chainOf);
    if (add.length > 0 && vaultUsage({ bytes: packChainRows(onChain).length, records: Math.ceil(onChain.length / CHAIN_OPERATIONS_PER_RECORD) }) > 1) {
        throw new ConnectorError('storage_full');
    }
    const removed = new Set(remove.map(row => row.id));
    const left = new Map<string, number>();
    for (const row of [...db.getUnifiedTransactions().filter(item => !removed.has(item.id)), ...add]) left.set(row.batchId, (left.get(row.batchId) ?? 0) + 1);

    if (transactionManager.isBusy()) throw new ConnectorError('busy');
    transactionManager.begin();
    try {
        if (removed.size > 0) transactionManager.deleteTransactions([...removed]);
        if (add.length > 0) transactionManager.addTransactions(add);
        if (replace.length > 0) transactionManager.replaceTransactions(replace);
        const count = left.get(batchId);
        if (count) {
            const batch: ImportBatch = {
                id: batchId,
                ownerId: run.userId,
                accountId: run.accountId,
                importMode: 'history',
                fileName: run.fileName,
                fileHash,
                transactionCount: count,
                skippedCount: 0,
                importedAt: readAt,
                importedBy: run.userId,
                status: 'completed',
                engineVersion: ENGINE_VERSION,
                metadata: { sourceId: run.connection.sourceId, connectionId: run.connection.id },
            };
            transactionManager.addBatch(batch);
        }
        const changed = [...new Set(remove.map(row => row.batchId))];
        for (const id of changed) if (left.has(id)) transactionManager.updateBatch(id, { transactionCount: left.get(id) });
        transactionManager.deleteBatches(changed.filter(id => !left.has(id)));
        const result = transactionManager.commit();
        if (!result.success) throw new ConnectorError(isStorageFull(result.cause) ? 'storage_full' : 'unknown', result.error);
    } catch (error) {
        transactionManager.rollback();
        throw error instanceof ConnectorError ? error : new ConnectorError(isStorageFull(error) ? 'storage_full' : 'unknown', 'Wallet rows failed');
    }
}

/** The wallet as its statement keeps it: crumbs count for nothing. */
const statementOf = (reading: WalletReading): NormalizedHolding[] =>
    [...reading.holdings.values()].map(holding => (Number(holding.quantity) > dustOf(holding) ? holding : { ...holding, quantity: '0' }));

export async function syncWallet(run: AccountRunContext): Promise<{ report: SyncAccountReport; cursor: ConnectionCursor }> {
    const reading = await readWallet(run);
    const lookups = new Lookups(reading);
    const fileHash = await computeFileHash(`${run.connection.id}|${run.accountId}|${reading.batchId}`);
    try {
        for (let tries = 0; tries < MAX_PLANS; tries += 1) {
            if (!(await waitForIdleImport())) break;
            const draft = draftSync(reading, lookups);
            if (!lookups.complete) {
                await lookups.find();
                continue;
            }
            const changed = draft.add.length + draft.replace.length + draft.remove.length > 0;
            if (changed) writeDraft(draft, reading, fileHash);
            const used = new Set([...draft.add, ...draft.replace].map(row => row.instrumentId));
            removeInstruments(lookups.created.filter(id => !used.has(id)));
            if (changed) await portfolioService.recalculatePositions();
            recordStatement(run, statementOf(reading), draft.drift);
            return { report: reportOf(draft, reading), cursor: cursorOf(reading) };
        }
        throw new ConnectorError('busy');
    } catch (error) {
        const written = new Set(db.getUnifiedTransactionsByAccount(run.accountId).map(row => row.instrumentId));
        removeInstruments(lookups.created.filter(id => !written.has(id)));
        throw error;
    }
}

function reportOf(draft: WalletDraft, { run, warnings, batchId }: WalletReading): SyncAccountReport {
    const before = new Set(draft.remove.map(row => row.id));
    const after = new Set(draft.add.map(row => row.id));
    const imported = [...after].filter(id => !before.has(id)).length;
    return {
        externalAccountId: run.externalAccountId,
        accountId: run.accountId,
        imported,
        skippedDuplicates: draft.known,
        ...(draft.add.some(row => row.batchId === batchId) ? { batchId } : {}),
        drift: draft.drift,
        updated: draft.replace.length + after.size - imported,
        removed: [...before].filter(id => !after.has(id)).length,
        ...(warnings.length > 0 ? { historyWarnings: warnings } : {}),
    };
}

/** Where the next sync starts: the date of the last operation never goes back. */
function cursorOf({ run, chains, transactions }: WalletReading): ConnectionCursor {
    const previous = run.connection.cursor[run.externalAccountId];
    const dates = transactions.filter(tx => tx.activities.length > 0).map(tx => tx.date);
    const lastActivityDate = [...dates, ...(previous?.lastActivityDate ? [previous.lastActivityDate] : [])].sort().pop();
    return { ...previous, chains, ...(lastActivityDate ? { lastActivityDate } : {}) };
}
