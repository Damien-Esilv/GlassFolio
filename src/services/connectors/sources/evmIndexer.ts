/**
 * Transactions of an address on Ethereum and the chains that work like it (Epic E55 — TGLA-359), from public indexers:
 * Blockscout by its REST API, Routescan by the API it shares with Etherscan, and Etherscan itself when the user stored
 * a key. None of them needs an account.
 *
 * Three lists make a transaction: the ones the address sent or received, the native coins contracts sent it (internal
 * calls) and the token transfers. They are read together from one indexer, or not at all: mixing two indexers, or
 * missing one list, would turn an exchange into a plain transfer.
 *
 * They are read from the newest to the oldest, so a read that stops early (a minute went by, the indexer was asked too
 * much) still gives whole transactions, down to a block. What it read stays in memory until the end is reached: the next
 * sync goes on from there.
 */
import { vaultService } from '../../security/vaultService';
import { z } from '../../../config/zodRuntime';
import { ConnectorError, errorCodeForStatus } from '../types';

const REQUEST_TIMEOUT_MS = 20_000;
/** Rows Etherscan gives at once; a page of Blockscout has 50. */
const PAGE_SIZE = 1000;
/** Pages read on one chain: the operations older than what they hold are given up. */
export const MAX_HISTORY_PAGES = 300;
/** Longest read of one sync: a longer history is told in parts. */
const MAX_READ_MS = 60_000;
/** Lists read side by side */
const PARALLEL_LISTS = 6;
/** Between two requests to a host that speaks Etherscan's API: two a second. Blockscout says itself what it allows. */
const REQUEST_GAP_MS = 500;
const RETRY_DELAYS_MS = [1_200, 3_000];
/** Longest wait for the right to ask again; a longer one is for the next sync. */
const MAX_WAIT_MS = 30_000;
/** A list up to this long is read to its end whatever the first day: it says which tokens the user exchanged. */
const SHORT_LIST_ROWS = 250;
/** How long what a stopped read holds is good to go on from. */
const KEPT_MS = 6 * 60 * 60 * 1000;
const LAST_BLOCK = 999_999_999;

const text = z.string().nullish().transform(value => value ?? '');

const IndexerRowSchema = z.object({
    blockNumber: z.string().regex(/^\d+$/),
    timeStamp: z.string().regex(/^\d+$/),
    hash: text,
    /** Name some indexers give the hash in the internal list */
    transactionHash: text,
    from: text,
    to: text,
    value: text,
    contractAddress: text,
    input: text,
    functionName: text,
    isError: text,
    gasUsed: text,
    gasPrice: text,
    /** Layer 1 share of the fee, on the chains that publish it apart (Base, Optimism) */
    L1FeesPaid: text,
    /** The whole fee, from an indexer that adds it up */
    fee: text,
    /** Kind of internal call: only `call`, `create` and `selfdestruct` move coins */
    type: text,
    callType: text,
    index: text,
    tokenSymbol: text,
    tokenName: text,
    tokenDecimal: text,
    /** Set on the transfer of an NFT */
    tokenID: text,
});
export type IndexerRow = z.infer<typeof IndexerRowSchema>;

const EtherscanAnswerSchema = z.object({
    message: z.string().nullish(),
    result: z.union([z.array(IndexerRowSchema), z.string(), z.null()]).optional(),
});

const party = z.object({ hash: z.string() }).nullish().transform(value => value?.hash ?? '');
/** An item of any of the three lists of Blockscout: what one list does not have is absent. */
const BlockscoutItemSchema = z.object({
    /** Null until the transaction is in a block */
    block_number: z.number().int().nonnegative().nullish(),
    timestamp: text,
    hash: text,
    transaction_hash: text,
    from: party,
    to: party,
    value: text,
    raw_input: text,
    /** Name of the function called, or its selector when the contract is not published */
    method: text,
    status: text,
    success: z.boolean().nullish(),
    fee: z.object({ value: text }).nullish(),
    type: z.union([z.string(), z.number()]).nullish(),
    index: z.number().nullish(),
    token: z.object({ address_hash: text, symbol: text, name: text, decimals: text }).nullish(),
    total: z.object({ value: text, decimals: text }).nullish(),
});
const BlockscoutAnswerSchema = z.object({
    items: z.array(BlockscoutItemSchema),
    next_page_params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).nullish(),
});

type IndexerList = 'txlist' | 'txlistinternal' | 'tokentx';
const LISTS: readonly IndexerList[] = ['txlist', 'txlistinternal', 'tokentx'];
const BLOCKSCOUT_LISTS: Record<IndexerList, string> = { txlist: 'transactions', txlistinternal: 'internal-transactions', tokentx: 'token-transfers' };

export interface Indexer {
    api: 'blockscout' | 'etherscan';
    url: string;
    /** Rows of a page, for an indexer that speaks Etherscan's API but takes too long to fill a page of its size */
    pageSize?: number;
    /** Etherscan only: the chain and the user's key go in each request */
    chainId?: number;
    apiKey?: string;
}

export interface AddressHistory {
    normal: IndexerRow[];
    internal: IndexerRow[];
    tokens: IndexerRow[];
}

export interface HistoryRange {
    /** First block to read */
    from: number;
    /** First moment the user wants recorded, in seconds: a long history is not read further back */
    since?: number;
}

export interface HistoryRead {
    /** One per address, in their order */
    histories: AddressHistory[];
    /** The lists are complete from this block on */
    completeFrom: number;
    /** What stopped the read before its end: the next one goes on from there, unless the history is too long */
    stopped?: 'paused' | 'failed' | 'too_long';
    /** It went on from an earlier read: what happened since that one is still to be read */
    resumed?: true;
}

/** What a page says of the next one, as request parameters. */
type PageStart = Record<string, string>;
interface Page { rows: IndexerRow[]; completeFrom: number; next?: PageStart }

/** One list of one address, as far as it was read. */
interface Stream {
    address: string;
    list: IndexerList;
    rows: IndexerRow[];
    /** Infinity until its first page is read, 0 once it has no other */
    completeFrom: number;
    next?: PageStart;
}
interface Reading { streams: Stream[]; pages: number; at: number; resumed?: true }

/** Reads stopped before their end, by what they were reading. */
const stoppedReadings = new Map<string, Reading>();
vaultService.subscribeStatus(status => {
    if (status === 'locked') stoppedReadings.clear();
});
/** When each host takes its next request. */
const nextTurns = new Map<string, number>();

const sleep = async (ms: number): Promise<void> => {
    if (ms > 0) await new Promise(resolve => setTimeout(resolve, ms));
};

async function waitForTurn(host: string, gap: number): Promise<void> {
    const turn = Math.max(Date.now(), nextTurns.get(host) ?? 0);
    if (turn - Date.now() > MAX_WAIT_MS) throw new ConnectorError('rate_limited');
    // Taken before waiting, so that two chains read at the same time share the pace
    if (gap > 0) nextTurns.set(host, turn + gap);
    await sleep(turn - Date.now());
}

async function requestJson(url: URL): Promise<unknown> {
    let response: Response;
    try {
        response = await fetch(url.toString(), { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    } catch {
        throw new ConnectorError('network');
    }
    const reset = Number(response.headers.get('x-ratelimit-reset'));
    if (response.headers.get('x-ratelimit-remaining') === '0' && reset > 0) nextTurns.set(url.host, Date.now() + reset);
    if (!response.ok) throw new ConnectorError(errorCodeForStatus(response.status));
    return response.json().catch(() => null);
}

/** One answer, asked again a little later when it was refused for asking too much. */
async function ask<T>(api: Indexer['api'], url: URL, read: (answer: unknown) => T): Promise<T> {
    for (let refusals = 0; ; refusals += 1) {
        await waitForTurn(url.host, api === 'etherscan' ? REQUEST_GAP_MS : 0);
        try {
            return read(await requestJson(url));
        } catch (error) {
            const delay = RETRY_DELAYS_MS[refusals];
            if (!(error instanceof ConnectorError) || error.code !== 'rate_limited' || delay === undefined) throw error;
            nextTurns.set(url.host, Math.max(nextTurns.get(url.host) ?? 0, Date.now() + delay));
        }
    }
}

function etherscanRows(answer: unknown): IndexerRow[] {
    const parsed = EtherscanAnswerSchema.safeParse(answer);
    if (!parsed.success) throw new ConnectorError('invalid_response');
    const { result, message } = parsed.data;
    if (Array.isArray(result)) return result;
    // Refusals come with status 200 and a sentence: too many requests, a key missing, a chain not included
    const said = `${typeof result === 'string' ? result : ''} ${message ?? ''}`;
    if (/no (?:internal |token )?(?:transactions|transfers) found/i.test(said)) return [];
    throw new ConnectorError(/rate limit|too many/i.test(said) ? 'rate_limited' : 'invalid_response', said.trim());
}

async function etherscanPage(indexer: Indexer, { address, list, next }: Stream, from: number): Promise<Page> {
    const { endblock, page } = next ?? { endblock: String(LAST_BLOCK), page: '1' };
    const pageSize = indexer.pageSize ?? PAGE_SIZE;
    const url = new URL(indexer.url);
    const params: Record<string, string> = {
        module: 'account', action: list, address, startblock: String(from), endblock, page, offset: String(pageSize), sort: 'desc',
        ...(indexer.chainId !== undefined ? { chainid: String(indexer.chainId) } : {}),
        ...(indexer.apiKey ? { apikey: indexer.apiKey } : {}),
    };
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
    const rows = await ask(indexer.api, url, etherscanRows);
    if (rows.length < pageSize) return { rows, completeFrom: 0 };
    // The last block of a full page may go on in the next one: it is read again, whole
    const last = Number(rows[rows.length - 1].blockNumber);
    const whole = rows.filter(row => Number(row.blockNumber) > last);
    return whole.length > 0
        ? { rows: whole, completeFrom: last + 1, next: { endblock: String(last), page: '1' } }
        // More rows than a page in a single block
        : { rows, completeFrom: last + 1, next: { endblock, page: String(Number(page) + 1) } };
}

type BlockscoutItem = z.infer<typeof BlockscoutItemSchema>;

const blockscoutRow = (item: BlockscoutItem): IndexerRow => ({
    blockNumber: String(item.block_number),
    timeStamp: String(Math.floor(Date.parse(item.timestamp) / 1000)),
    hash: item.hash || item.transaction_hash,
    transactionHash: '',
    from: item.from,
    to: item.to,
    value: item.total?.value || item.value,
    contractAddress: item.token?.address_hash ?? '',
    input: item.raw_input,
    functionName: item.method.startsWith('0x') ? '' : item.method,
    isError: item.status === 'error' || item.success === false ? '1' : '0',
    gasUsed: '',
    gasPrice: '',
    L1FeesPaid: '',
    fee: item.fee?.value ?? '',
    type: String(item.type ?? ''),
    callType: '',
    index: String(item.index ?? ''),
    tokenSymbol: item.token?.symbol ?? '',
    tokenName: item.token?.name ?? '',
    tokenDecimal: item.total?.decimals || (item.token?.decimals ?? ''),
    tokenID: '',
});

async function blockscoutPage(indexer: Indexer, { address, list, next }: Stream): Promise<Page> {
    const url = new URL(`${indexer.url}/api/v2/addresses/${address}/${BLOCKSCOUT_LISTS[list]}`);
    if (list === 'tokentx') url.searchParams.set('type', 'ERC-20');
    for (const [name, value] of Object.entries(next ?? {})) url.searchParams.set(name, value);
    const { items, next_page_params: following } = await ask(indexer.api, url, answer => {
        const parsed = BlockscoutAnswerSchema.safeParse(answer);
        if (!parsed.success) throw new ConnectorError('invalid_response');
        return parsed.data;
    });
    const rows = items.filter(item => item.block_number !== null && item.block_number !== undefined && item.timestamp !== '').map(blockscoutRow);
    if (!following) return { rows, completeFrom: 0 };
    const last = rows.at(-1);
    return {
        rows,
        // The last block may go on in the next page
        completeFrom: last ? Number(last.blockNumber) + 1 : LAST_BLOCK,
        next: Object.fromEntries(Object.entries(following).flatMap(([name, value]) => (value === null ? [] : [[name, String(value)]]))),
    };
}

const isRefusal = (error: unknown): boolean => error instanceof ConnectorError && error.code === 'rate_limited';

/** Reads the lists down to the first block asked for, the least advanced ones first: they are complete whenever it stops. */
async function readStreams(indexer: Indexer, reading: Reading, { from, since = 0 }: HistoryRange): Promise<HistoryRead['stopped']> {
    const isOver = ({ completeFrom, rows }: Stream): boolean =>
        completeFrom <= from || (rows.length >= SHORT_LIST_ROWS && Number(rows[rows.length - 1].timeStamp) < since);
    const deadline = Date.now() + MAX_READ_MS;
    for (;;) {
        const open = reading.streams.filter(stream => !isOver(stream)).sort((a, b) => (a.completeFrom === b.completeFrom ? 0 : b.completeFrom - a.completeFrom));
        if (open.length === 0) return undefined;
        if (reading.pages >= MAX_HISTORY_PAGES) return 'too_long';
        if (isStarted(reading) && Date.now() >= deadline) return 'paused';
        // Every answer is waited for: one that came later would be read twice
        const answers = await Promise.allSettled(open.slice(0, PARALLEL_LISTS).map(async stream => {
            const page = await (indexer.api === 'blockscout' ? blockscoutPage(indexer, stream) : etherscanPage(indexer, stream, from));
            reading.pages += 1;
            stream.rows.push(...page.rows);
            stream.completeFrom = page.completeFrom;
            stream.next = page.next;
        }));
        const failures = answers.flatMap(answer => (answer.status === 'rejected' ? [answer.reason as unknown] : []));
        if (failures.length > 0) throw failures.find(error => !isRefusal(error)) ?? failures[0];
    }
}

/** Every list has its first page: what they have in common is complete. */
const isStarted = ({ streams }: Reading): boolean => streams.every(stream => stream.completeFrom < LAST_BLOCK);

function historyOf({ streams, resumed }: Reading, addresses: readonly string[], stopped: HistoryRead['stopped']): HistoryRead {
    const rowsOf = (address: string, list: IndexerList): IndexerRow[] => streams.find(stream => stream.address === address && stream.list === list)?.rows ?? [];
    return {
        histories: addresses.map(address => ({ normal: rowsOf(address, 'txlist'), internal: rowsOf(address, 'txlistinternal'), tokens: rowsOf(address, 'tokentx') })),
        completeFrom: Math.max(...streams.map(stream => stream.completeFrom)),
        ...(stopped ? { stopped } : {}),
        ...(resumed ? { resumed } : {}),
    };
}

/**
 * What the addresses did on a chain, from the first indexer that gives the three lists of each. Throws the last error
 * when none does.
 */
export async function readHistory(indexers: readonly Indexer[], addresses: readonly string[], range: HistoryRange): Promise<HistoryRead> {
    let failure: unknown = new ConnectorError('invalid_response', 'No indexer');
    for (const indexer of indexers) {
        const key = JSON.stringify([indexer.url, indexer.chainId, addresses, range]);
        const kept = stoppedReadings.get(key);
        const reading: Reading = kept && Date.now() - kept.at < KEPT_MS ? { ...kept, resumed: true } : {
            streams: addresses.flatMap(address => LISTS.map((list): Stream => ({ address, list, rows: [], completeFrom: Number.POSITIVE_INFINITY }))),
            pages: 0,
            at: Date.now(),
        };
        stoppedReadings.delete(key);
        try {
            const stopped = await readStreams(indexer, reading, range);
            if (stopped === 'paused') stoppedReadings.set(key, reading);
            return historyOf(reading, addresses, stopped);
        } catch (error) {
            stoppedReadings.set(key, reading);
            failure = error;
            if (isStarted(reading)) return historyOf(reading, addresses, isRefusal(error) ? 'paused' : 'failed');
        }
    }
    throw failure;
}
