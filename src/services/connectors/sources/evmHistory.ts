/**
 * From the lists of an indexer to transactions (Epic E55 — TGLA-359), for Ethereum and the chains that work like it.
 * Pure functions: what each transaction moved in and out of the user's addresses, the fee they paid, and what the
 * contract function or the THORChain memo says it does.
 */
import { actionOfFunction, functionNameOf, readThorchainMemo, type ChainAsset, type ChainFlow, type ChainTransaction } from '../walletHistory';
import type { AddressHistory, IndexerRow } from './evmIndexer';
import type { EvmChain, EvmToken } from './walletAssets';

/** Calls that run a contract's code without moving coins. */
const CALLS_WITHOUT_VALUE = new Set(['delegatecall', 'staticcall', 'callcode']);
const WRAP = '0xd0e30db0';
const UNWRAP = '0x2e1a7d4d';
/** THORChain router functions, their memo in the fourth parameter: `depositWithExpiry` and `deposit`. */
const THORCHAIN_DEPOSITS = new Set(['0x44bc937b', '0x1fece7b4']);
/** "OUT:" or "REFUND:" then a transaction hash (or a Solana signature), as text inside the data of a call. */
const THORCHAIN_ANSWER = /(?:4f55543a|524546554e443a)((?:3[0-9]|[46][1-9a-f]|[57][0-9a]){64,90})/i;

const amountOf = (value: string): bigint => (/^\d+$/.test(value) ? BigInt(value) : 0n);

function textOfHex(hex: string): string {
    const bytes = new Uint8Array((hex.match(/[0-9a-f]{2}/gi) ?? []).map(byte => parseInt(byte, 16)));
    return new TextDecoder().decode(bytes);
}

/** 32-byte word of the parameters of a call, as a number (0 when absent or absurd). */
function wordAt(data: string, index: number): number {
    const word = data.slice(index * 64, index * 64 + 64);
    const value = word.length === 64 ? Number(BigInt(`0x${word}`)) : 0;
    return Number.isSafeInteger(value) ? value : 0;
}

/** THORChain memo of a transaction the user sent: a router call, or plain coins with the memo as data. */
export function thorchainMemoOf(input: string): string | undefined {
    if (!/^0x(?:[0-9a-f]{2})+$/i.test(input)) return undefined;
    if (THORCHAIN_DEPOSITS.has(input.slice(0, 10).toLowerCase())) {
        const data = input.slice(10);
        const start = wordAt(data, 3) * 2;
        const length = wordAt(data, start / 64) * 2;
        return start > 0 && length > 0 && length <= 2048 ? textOfHex(data.slice(start + 64, start + 64 + length)) : undefined;
    }
    if (input.length > 1024) return undefined;
    const memo = textOfHex(input.slice(2));
    return /^[\x20-\x7e]+$/.test(memo) ? memo : undefined;
}

/** The exchange a payment from THORChain answers, read in the data of its transaction. */
export function thorchainAnswerOf(input: string): string | undefined {
    const found = THORCHAIN_ANSWER.exec(input);
    return found ? `thorchain:${textOfHex(found[1]).toUpperCase()}` : undefined;
}

interface Draft {
    hash: string;
    time: number;
    block: number;
    /** The transaction itself, when one of the user's addresses sent or received it */
    top?: IndexerRow;
    signed: boolean;
    failed: boolean;
    /** Native coins, in base units */
    native: bigint;
    /** Contracts sent native coins to the user */
    internalIn: boolean;
    fee: bigint;
    tokens: Array<{ row: IndexerRow; units: bigint }>;
}

/** Rows of several addresses, a row listed under two of them kept once (two identical rows of one address are two rows). */
function mergeRows(lists: ReadonlyArray<readonly IndexerRow[]>, keyOf: (row: IndexerRow) => string): IndexerRow[] {
    const merged = new Map<string, IndexerRow>();
    for (const list of lists) {
        const seen = new Map<string, number>();
        for (const row of list) {
            const key = keyOf(row);
            const nth = (seen.get(key) ?? 0) + 1;
            seen.set(key, nth);
            merged.set(`${key}#${nth}`, row);
        }
    }
    return [...merged.values()];
}

const hashOf = (row: IndexerRow): string => (row.hash || row.transactionHash).toLowerCase();
/**
 * Coins bridged from Ethereum to Base or Optimism are created on arrival: the address that sends them, often the one that
 * receives them, pays nothing there. Etherscan does not give the kind of transaction, but no other one is free.
 */
const isBridged = (row: IndexerRow): boolean =>
    row.type === '126' || (row.gasPrice === '0' && row.from.toLowerCase() === row.to.toLowerCase());
const samePayment = (a: IndexerRow, b: IndexerRow): boolean =>
    a.from.toLowerCase() === b.from.toLowerCase() && a.to.toLowerCase() === b.to.toLowerCase() && a.value === b.value;

export interface EvmTransaction extends ChainTransaction {
    block: number;
    /** Coins came from a contract or a token transfer nobody of the wallet asked for: its data may name an exchange */
    unexplained: boolean;
}

/**
 * Transactions of the user's addresses on one chain, oldest first, from the block every list is complete from. `tokens`
 * are the followed ones: every other token only tells what a followed coin was exchanged for.
 */
export function evmTransactions(
    chain: Pick<EvmChain, 'network' | 'native' | 'wrapped'>,
    tokens: readonly EvmToken[],
    addresses: ReadonlySet<string>,
    histories: readonly AddressHistory[],
    completeFrom: number = 0,
): EvmTransaction[] {
    const followed = new Map(tokens.map(token => [token.contract.toLowerCase(), token]));
    const wrapped = tokens.find(token => token.symbol === chain.wrapped);
    const mine = (address: string): boolean => addresses.has(address.toLowerCase());
    const drafts = new Map<string, Draft>();
    const draftOf = (row: IndexerRow): Draft => {
        const hash = hashOf(row);
        const existing = drafts.get(hash);
        if (existing) return existing;
        const draft: Draft = {
            hash, time: Number(row.timeStamp), block: Number(row.blockNumber),
            signed: false, failed: false, native: 0n, internalIn: false, fee: 0n, tokens: [],
        };
        drafts.set(hash, draft);
        return draft;
    };
    const within = (row: IndexerRow): boolean => Number(row.blockNumber) >= completeFrom && hashOf(row) !== '';

    for (const row of mergeRows(histories.map(history => history.normal), hashOf).filter(within)) {
        const draft = draftOf(row);
        draft.top = row;
        draft.signed = mine(row.from);
        draft.failed = row.isError === '1';
        if (draft.signed) draft.fee = row.fee ? amountOf(row.fee) : amountOf(row.gasUsed) * amountOf(row.gasPrice) + amountOf(row.L1FeesPaid);
        if (draft.failed) continue;
        const value = amountOf(row.value);
        if (mine(row.from) && !isBridged(row)) draft.native -= value;
        if (mine(row.to)) draft.native += value;
    }
    const internalKey = (row: IndexerRow): string => [hashOf(row), row.index, row.from, row.to, row.value].join('|');
    for (const row of mergeRows(histories.map(history => history.internal), internalKey).filter(within)) {
        const value = amountOf(row.value);
        if (value === 0n || row.isError === '1' || CALLS_WITHOUT_VALUE.has(row.callType || row.type)) continue;
        const draft = draftOf(row);
        // Some indexers list the transaction itself as its first internal call
        if (draft.failed || (row.index === '0' && draft.top && samePayment(draft.top, row))) continue;
        if (mine(row.from)) draft.native -= value;
        if (mine(row.to)) {
            draft.native += value;
            draft.internalIn = true;
        }
    }
    const tokenKey = (row: IndexerRow): string => [hashOf(row), row.contractAddress, row.from, row.to, row.value].join('|');
    for (const row of mergeRows(histories.map(history => history.tokens), tokenKey).filter(within)) {
        const value = amountOf(row.value);
        // An NFT has an id, and no decimals
        if (value === 0n || row.tokenID !== '' || !(Number(row.tokenDecimal) > 0)) continue;
        const units = (mine(row.to) ? value : 0n) - (mine(row.from) ? value : 0n);
        draftOf(row).tokens.push({ row, units });
    }

    const assetOf = (row: IndexerRow): ChainAsset => {
        const token = followed.get(row.contractAddress.toLowerCase());
        return token ? { ...token, tracked: true } : {
            symbol: row.tokenSymbol, name: row.tokenName, decimals: Number(row.tokenDecimal), contract: row.contractAddress.toLowerCase(), tracked: false,
        };
    };
    const native: ChainAsset = { ...chain.native, tracked: true };

    return [...drafts.values()].sort((a, b) => a.block - b.block || a.time - b.time).map(draft => {
        const flows: ChainFlow[] = draft.tokens.map(({ row, units }) => ({ asset: assetOf(row), units }));
        let nativeUnits = draft.native;
        const { top } = draft;
        const selector = top?.input.slice(0, 10).toLowerCase() ?? '';
        // Wrapping the native coin moves a token some indexers do not list: both sides are written here
        if (wrapped && top && draft.signed && !draft.failed && top.to.toLowerCase() === wrapped.contract.toLowerCase()) {
            const listed = flows.some(flow => flow.asset.contract?.toLowerCase() === wrapped.contract.toLowerCase());
            const value = amountOf(top.value);
            if (value > 0n && (selector === WRAP || top.input === '0x' || top.input === '')) {
                if (!listed) flows.push({ asset: { ...wrapped, tracked: true }, units: value });
            } else if (selector === UNWRAP && /^0x[0-9a-f]{72}$/i.test(top.input)) {
                const amount = BigInt(`0x${top.input.slice(10)}`);
                if (!listed) flows.push({ asset: { ...wrapped, tracked: true }, units: -amount });
                if (!draft.internalIn) nativeUnits += amount;
            }
        }
        if (nativeUnits !== 0n) flows.push({ asset: native, units: nativeUnits });

        const method = functionNameOf(top?.functionName, selector || undefined);
        const memo = draft.signed && top ? thorchainMemoOf(top.input) : undefined;
        const said = memo ? readThorchainMemo(memo, draft.hash) : {};
        const answers = draft.signed ? undefined : draft.tokens.map(({ row }) => thorchainAnswerOf(row.input)).find(id => id !== undefined);
        const action = said.action ?? (answers ? 'swap' : draft.signed ? actionOfFunction(method) : undefined);
        const swapId = said.swapId ?? answers;
        return {
            chain: chain.network,
            hash: draft.hash,
            block: draft.block,
            date: new Date(draft.time * 1000).toISOString(),
            flows,
            ...(draft.fee > 0n ? { fee: { asset: native, units: draft.fee } } : {}),
            signed: draft.signed,
            ...(action ? { action } : {}),
            ...(swapId ? { swapId } : {}),
            ...(method ? { method } : {}),
            unexplained: !top && !answers,
        };
    });
}
