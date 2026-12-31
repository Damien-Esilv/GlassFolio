/**
 * Watch-only Solana wallet source (TGLA-221, TGLA-359): the SOL balance from PublicNode (browser call, no key), tokens
 * and transactions from the official Solana RPC. Public RPCs refuse those calls from a browser, so they go through the
 * connector relay (public data, no secret involved).
 *
 * The official node serves 10 calls of one method per 10 seconds, and refuses batches: transactions are read one by one,
 * the oldest first. A long history takes several syncs, each going on where the last one stopped.
 */
import { z } from '../../../config/zodRuntime';
import type { ChainCursor, ConnectionCursor, ExternalAccount, NormalizedHolding } from '../../../types/connections';
import { relayJson } from '../relayClient';
import { ConnectorError, keepPlace, type AdapterContext, type SourceAdapter, type WalletRead } from '../types';
import { exchangedTokens, type ChainAsset, type ChainTransaction } from '../walletHistory';
import { walletTokens } from '../walletTokens';
import { WALLET_ACCOUNT_ID } from './bitcoinWallet';
import { rpcBatch, type RpcCall } from './jsonRpc';
import { solanaTransaction, SolanaTransactionSchema, walletTokenAccounts, WRAPPED_SOL_MINT, type SolanaTransaction } from './solanaHistory';
import { formatUnits, SOL, SOLANA_RPC_URL, SOLANA_SYMBOLS, SOLANA_TOKENS, type WalletAsset } from './walletAssets';

export const MAX_SOLANA_ADDRESSES = 20;
const ADDRESS_PATTERN = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const TOKEN_PROGRAMS = ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'];
/** Calls of one method the official node takes in WINDOW_MS, refused ones included: it says 10 per 10 seconds. */
const CALLS_PER_WINDOW = 9;
const WINDOW_MS = 10_500;
/** Refusals in a row before giving up on a call. */
const MAX_REFUSALS = 3;
const SIGNATURE_PAGE_SIZE = 1000;
/** Longest list of transactions followed for one address (10,000): older ones are out of reach. */
const MAX_SIGNATURE_PAGES = 10;
/** Transactions read per sync: about a minute. The first one only reads what comes at once, so the balance shows right away. */
export const SOLANA_TRANSACTIONS_PER_SYNC = 60;
const FIRST_TRANSACTIONS = CALLS_PER_WINDOW;
const NETWORK = 'solana';

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/** Bytes a base58 text stands for: its leading ones are zero bytes. */
function base58Length(text: string): number {
    let bytes = text.length - text.replace(/^1+/, '').length;
    for (let number = [...text].reduce((total, letter) => total * 58n + BigInt(BASE58.indexOf(letter)), 0n); number > 0n; number >>= 8n) bytes += 1;
    return bytes;
}

/** An address is a public key of 32 bytes: an old Bitcoin address, written with the same letters, is shorter. */
export const isSolanaAddress = (value: string): boolean => ADDRESS_PATTERN.test(value.trim()) && base58Length(value.trim()) === 32;

const BalanceSchema = z.object({ value: z.number().int().nonnegative() });

const TokenAccountsSchema = z.object({
    value: z.array(z.object({
        pubkey: z.string(),
        account: z.object({
            data: z.object({
                parsed: z.object({
                    info: z.object({
                        mint: z.string(),
                        tokenAmount: z.object({ amount: z.string().regex(/^\d+$/) }),
                    }),
                }),
            }),
        }),
    })),
});

const SignaturesSchema = z.array(z.object({
    signature: z.string().min(1),
    slot: z.number().int().nonnegative(),
    /** Position in the block, given by recent nodes */
    transactionIndex: z.number().int().nonnegative().nullish(),
    /** When its block was made, in seconds */
    blockTime: z.number().int().nullish(),
}));
type SignatureInfo = z.infer<typeof SignaturesSchema>[number];

const isBefore = ({ blockTime }: SignatureInfo, since: number): boolean => (blockTime ?? since) < since;

const AnswerSchema = z.object({ result: z.unknown().optional(), error: z.object({ code: z.number() }).nullish() });

const addressesOf = (ctx: AdapterContext): string[] => {
    const addresses = [...new Set((ctx.publicParams.addresses ?? []).map(address => address.trim()).filter(Boolean))];
    if (addresses.length === 0 || addresses.length > MAX_SOLANA_ADDRESSES || !addresses.every(isSolanaAddress)) {
        throw new ConnectorError('invalid_response', 'Invalid Solana address list');
    }
    return addresses;
};

const sleep = async (ms: number): Promise<void> => {
    if (ms > 0) await new Promise(resolve => setTimeout(resolve, ms));
};

/** When each method was last called, all wallets together. */
const lastCalls = new Map<string, number[]>();

async function waitForTurn(method: string): Promise<void> {
    const recent = (lastCalls.get(method) ?? []).filter(at => Date.now() - at < WINDOW_MS);
    const turn = recent.length < CALLS_PER_WINDOW ? Date.now() : recent[recent.length - CALLS_PER_WINDOW] + WINDOW_MS;
    // Taken before waiting, so that two wallets read at the same time share the pace
    lastCalls.set(method, [...recent, turn]);
    await sleep(turn - Date.now());
}

/** One call to the official node, at the pace it allows. Undefined when it has no answer to give. */
async function relayCall({ method, params }: RpcCall): Promise<unknown> {
    for (let refusals = 0; refusals <= MAX_REFUSALS; refusals += 1) {
        await waitForTurn(method);
        try {
            const parsed = AnswerSchema.safeParse(await relayJson({ provider: 'solana', method: 'POST', path: '/', body: { jsonrpc: '2.0', id: 1, method, params } }));
            if (!parsed.success) throw new ConnectorError('invalid_response');
            if (parsed.data.error?.code !== 429) return parsed.data.result;
        } catch (error) {
            if (!(error instanceof ConnectorError) || error.code !== 'rate_limited') throw error;
        }
        await sleep(WINDOW_MS);
    }
    throw new ConnectorError('rate_limited');
}

async function relayCalls(calls: readonly RpcCall[]): Promise<unknown[]> {
    const answers: unknown[] = [];
    for (const call of calls) answers.push(await relayCall(call));
    return answers;
}

async function lamports(addresses: string[]): Promise<bigint> {
    const results = await rpcBatch(SOLANA_RPC_URL, addresses.map(address => ({ method: 'getBalance', params: [address] })));
    return results.reduce<bigint>((total, result) => {
        const parsed = BalanceSchema.safeParse(result);
        if (!parsed.success) throw new ConnectorError('invalid_response');
        return total + BigInt(parsed.data.value);
    }, 0n);
}

interface TokenAccount { address: string; mint: string; amount: bigint }

/** Open token accounts of the wallet, whatever the token. */
async function tokenAccounts(addresses: readonly string[]): Promise<TokenAccount[]> {
    const results = await relayCalls(addresses.flatMap(address => TOKEN_PROGRAMS.map(programId => ({
        method: 'getTokenAccountsByOwner',
        params: [address, { programId }, { encoding: 'jsonParsed' }],
    }))));
    return results.flatMap(result => {
        const parsed = TokenAccountsSchema.safeParse(result);
        if (!parsed.success) throw new ConnectorError('invalid_response');
        return parsed.data.value.map(({ pubkey, account }) => {
            const { mint, tokenAmount } = account.data.parsed.info;
            return { address: pubkey, mint, amount: BigInt(tokenAmount.amount) };
        });
    });
}

/** Tokens followed, by mint: the built-in ones and those the user exchanged for. */
const followedTokens = (): Map<string, WalletAsset> =>
    new Map([...walletTokens.of(NETWORK).map(token => [token.contract, token] as const), ...Object.entries(SOLANA_TOKENS)]);

function holdingsOf(native: bigint, accounts: readonly TokenAccount[], externalAccountId: string): NormalizedHolding[] {
    const followed = followedTokens();
    const totals = new Map<string, bigint>();
    let sol = native;
    for (const { mint, amount } of accounts) {
        if (mint === WRAPPED_SOL_MINT) sol += amount;
        else if (followed.has(mint)) totals.set(mint, (totals.get(mint) ?? 0n) + amount);
    }
    const holding = (asset: WalletAsset, amount: bigint, contractAddress?: string): NormalizedHolding => ({
        externalAccountId,
        symbol: asset.symbol,
        name: asset.name,
        instrumentType: 'crypto',
        network: NETWORK,
        contractAddress,
        coingeckoId: asset.coingeckoId,
        decimals: asset.decimals,
        quantity: formatUnits(amount, asset.decimals),
        currency: 'USD',
    });
    // SOL is always reported, even at zero: an emptied wallet must close its position
    return [
        holding(SOL, sol),
        ...[...totals.entries()].flatMap(([mint, amount]) => {
            const asset = followed.get(mint);
            return asset && amount > 0n ? [holding(asset, amount, mint)] : [];
        }),
    ];
}

interface SignatureList { signatures: SignatureInfo[]; truncated: boolean }

/** Transactions of each address newer than the last one read, oldest first. A long list stops once it is older than `since`. */
async function newSignatures(addresses: readonly string[], known: Readonly<Record<string, string>>, since: number): Promise<Map<string, SignatureList>> {
    const lists = new Map<string, SignatureList>(addresses.map(address => [address, { signatures: [], truncated: false }]));
    let asking = [...addresses];
    for (let page = 0; page < MAX_SIGNATURE_PAGES && asking.length > 0; page += 1) {
        const answers = await relayCalls(asking.map(address => {
            const oldest = lists.get(address)?.signatures.at(-1)?.signature;
            return {
                method: 'getSignaturesForAddress',
                params: [address, { limit: SIGNATURE_PAGE_SIZE, ...(known[address] ? { until: known[address] } : {}), ...(oldest ? { before: oldest } : {}) }],
            };
        }));
        const full: string[] = [];
        answers.forEach((answer, index) => {
            const parsed = SignaturesSchema.safeParse(answer);
            const list = lists.get(asking[index]);
            if (!parsed.success || !list) throw new ConnectorError('invalid_response');
            list.signatures.push(...parsed.data);
            if (parsed.data.length === SIGNATURE_PAGE_SIZE && !isBefore(parsed.data[SIGNATURE_PAGE_SIZE - 1], since)) full.push(asking[index]);
        });
        asking = full;
    }
    for (const address of asking) lists.set(address, { signatures: lists.get(address)?.signatures ?? [], truncated: true });
    for (const list of lists.values()) list.signatures.reverse();
    return lists;
}

interface HistoryRead {
    transactions: SolanaTransaction[];
    signatures: Record<string, string>;
    pending: boolean;
    truncated: boolean;
}

/**
 * The oldest transactions not read yet, as many as a sync allows. A transfer received in a token account does
 * not name the wallet, so the accounts of followed tokens are listed too: the open ones, and those of the built-in
 * tokens seen in a transaction and closed since (kept with an empty signature until they are read).
 * More than a sync can read: those before `since` (in seconds) are passed over.
 */
async function readHistory(addresses: readonly string[], accounts: readonly TokenAccount[], previous: ChainCursor | undefined, since: number): Promise<HistoryRead> {
    const known = previous?.signatures ?? {};
    const followed = followedTokens();
    const targets = [...new Set([
        ...addresses,
        ...accounts.filter(account => followed.has(account.mint)).map(account => account.address),
        ...Object.keys(known).filter(address => known[address] === ''),
    ])];
    const lists = await newSignatures(targets, known, since);
    const listed = [...new Map([...lists.values()].flatMap(list => list.signatures).map(info => [info.signature, info])).values()]
        .sort((a, b) => a.slot - b.slot || (a.transactionIndex ?? 0) - (b.transactionIndex ?? 0));
    const passed = new Set(listed.length > SOLANA_TRANSACTIONS_PER_SYNC ? listed.filter(info => isBefore(info, since)).map(info => info.signature) : []);
    const queue = listed.filter(info => !passed.has(info.signature));

    const read = new Map<string, SolanaTransaction | undefined>();
    for (const { signature } of queue.slice(0, previous ? SOLANA_TRANSACTIONS_PER_SYNC : FIRST_TRANSACTIONS)) {
        try {
            const answer = await relayCall({ method: 'getTransaction', params: [signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 }] });
            // One the node no longer has, or cannot decode, is passed over: the balances still tell what is missing
            read.set(signature, SolanaTransactionSchema.safeParse(answer).data);
        } catch (error) {
            // What was read is kept: the next sync goes on from there
            if (read.size === 0) throw error;
            break;
        }
    }

    const signatures: Record<string, string> = { ...known };
    for (const [address, list] of lists) {
        const firstUnread = list.signatures.findIndex(info => !read.has(info.signature) && !passed.has(info.signature));
        const last = list.signatures.at(firstUnread === -1 ? -1 : firstUnread - 1);
        if (last && firstUnread !== 0) signatures[address] = last.signature;
        else if (list.signatures.length === 0 && signatures[address] === '') delete signatures[address];
    }
    const transactions = [...read.values()].filter((tx): tx is SolanaTransaction => tx !== undefined);
    const mine = new Set(addresses);
    let found = false;
    for (const tx of transactions) {
        for (const [address, mint] of walletTokenAccounts(tx, mine)) {
            if (!SOLANA_TOKENS[mint] || signatures[address] !== undefined || lists.has(address)) continue;
            signatures[address] = '';
            found = true;
        }
    }
    return { transactions, signatures, pending: found || read.size < queue.length, truncated: [...lists.values()].some(list => list.truncated) };
}

export const solanaWalletSource: SourceAdapter = {
    id: 'wallet_sol',
    transport: 'direct',
    capabilities: { holdings: true, history: true },
    credentialFields: [],
    ownsAsset: (symbol?: string) => Boolean(symbol && (SOLANA_SYMBOLS.has(symbol.toUpperCase()) || walletTokens.follows(symbol, [NETWORK]))),

    async listExternalAccounts(ctx: AdapterContext): Promise<ExternalAccount[]> {
        await lamports(addressesOf(ctx).slice(0, 1));
        return [{ externalId: WALLET_ACCOUNT_ID, name: 'Solana', currency: 'SOL' }];
    },

    async fetchHoldings(ctx: AdapterContext, externalAccountId: string): Promise<NormalizedHolding[]> {
        const addresses = addressesOf(ctx);
        const [native, accounts] = await Promise.all([lamports(addresses), tokenAccounts(addresses)]);
        return holdingsOf(native, accounts, externalAccountId);
    },

    async fetchWallet(ctx: AdapterContext, externalAccountId: string, cursor?: ConnectionCursor): Promise<WalletRead> {
        const addresses = addressesOf(ctx);
        const [native, accounts] = await Promise.all([lamports(addresses), tokenAccounts(addresses)]);
        const previous = cursor?.chains?.[NETWORK];
        let history: HistoryRead;
        try {
            history = await readHistory(addresses, accounts, previous, ctx.historyFrom ? Date.parse(ctx.historyFrom) / 1000 : 0);
        } catch {
            return { holdings: holdingsOf(native, accounts, externalAccountId), transactions: [], chains: { [NETWORK]: keepPlace(previous, 'failed') }, warnings: ['history_failed'] };
        }

        const mine = new Set(addresses);
        const convert = (): ChainTransaction[] => {
            const followed = followedTokens();
            const assetOf = (mint: string, decimals: number): ChainAsset => {
                const asset = followed.get(mint);
                return asset ? { ...asset, contract: mint, tracked: true } : { symbol: mint.slice(0, 4), name: mint, decimals, contract: mint, tracked: false };
            };
            return history.transactions.flatMap(tx => solanaTransaction(tx, mine, assetOf) ?? []);
        };
        let transactions = convert();
        const learned = await walletTokens.learn(NETWORK, NETWORK, exchangedTokens(transactions));
        if (learned.added.length > 0) transactions = convert();
        // The accounts of a token followed from now on are still to be listed
        const pending = history.pending || learned.added.length > 0;
        // A token could not be looked up: the same transactions are read again next time
        const next: ChainCursor = learned.complete ? { signatures: history.signatures, ...(pending ? { pending } : {}) } : keepPlace(previous, 'failed');
        return {
            holdings: holdingsOf(native, accounts, externalAccountId),
            transactions,
            chains: { [NETWORK]: next },
            warnings: history.truncated || pending ? ['history_truncated'] : [],
        };
    },
};
