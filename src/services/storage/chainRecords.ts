/**
 * Compact records of the rows read on a blockchain (Epic E55 — TGLA-359).
 *
 * A wallet can bring thousands of rows, and written out each one takes 800 bytes for some 100 of its own: the same
 * owner, account, batch and dates on every row, and the hash of its transaction three times. A record keeps what rows
 * have in common once (`shared`), and leaves out what the rest of the row tells. Reading gives the rows back as they
 * were. Pure functions.
 */
import type { UnifiedTransaction } from '../../types/types.backend';

type Fields = Record<string, unknown>;

/** Fields with few different values among the rows of a wallet. */
const SHARED_FIELDS: ReadonlySet<string> = new Set([
    'ownerId', 'accountId', 'batchId', 'instrumentId', 'assetSymbol', 'sourceOrigin', 'sourceMode', 'isSynthetic', 'isFiscal', 'rowHash',
    'type', 'subType', 'rawType', 'amountPrimary', 'createdAt', 'updatedAt', 'version',
]);
/** Key of what a row shares, in the compact row */
const SHARED_KEY = '$';

/** Hash of the transaction, as the id of the row gives it (`ethereum:0xabc…:ETH:in`). */
const hashInId = (externalId: unknown, chain: unknown): string | undefined => {
    if (typeof externalId !== 'string' || typeof chain !== 'string' || !externalId.startsWith(`${chain}:`)) return undefined;
    return externalId.slice(chain.length + 1).split(':')[0] || undefined;
};

/** The metadata without what the id of the row already says: `true` stands for it. */
function shortenMetadata(row: UnifiedTransaction): Fields | undefined {
    if (!row.metadata) return undefined;
    const metadata: Fields = { ...row.metadata };
    const hash = hashInId(row.externalId, metadata.chain);
    if (hash && metadata.swapId === `${String(metadata.chain)}:${hash}`) metadata.swapId = true;
    if (hash && metadata.txHash === hash) metadata.txHash = true;
    return metadata;
}

function restoreMetadata(row: Fields): void {
    const metadata = row.metadata as Fields | undefined;
    if (!metadata) return;
    const hash = hashInId(row.externalId, metadata.chain);
    if (metadata.swapId === true) metadata.swapId = `${String(metadata.chain)}:${hash}`;
    if (metadata.txHash === true) metadata.txHash = hash;
}

export function packChainRows(rows: readonly UnifiedTransaction[]): string {
    const shared: string[] = [];
    const indexes = new Map<string, number>();
    const compact = rows.map(row => {
        const common: Fields = {};
        const own: Fields = {};
        for (const [key, value] of Object.entries(row)) {
            if (value === undefined || key === 'metadata') continue;
            (SHARED_FIELDS.has(key) ? common : own)[key] = value;
        }
        const metadata = shortenMetadata(row);
        if (metadata) own.metadata = metadata;
        const text = JSON.stringify(common);
        const index = indexes.get(text) ?? shared.push(text) - 1;
        indexes.set(text, index);
        return { [SHARED_KEY]: index, ...own };
    });
    return `{"shared":[${shared.join(',')}],"rows":${JSON.stringify(compact)}}`;
}

export function unpackChainRows(raw: string | null): UnifiedTransaction[] {
    if (!raw) return [];
    try {
        const { shared, rows } = JSON.parse(raw) as { shared?: unknown; rows?: unknown };
        if (!Array.isArray(shared) || !Array.isArray(rows)) return [];
        return (rows as Fields[]).map(({ [SHARED_KEY]: index, ...own }) => {
            const row: Fields = { ...(shared as Fields[])[Number(index)], ...own };
            restoreMetadata(row);
            return row as unknown as UnifiedTransaction;
        });
    } catch {
        return [];
    }
}
