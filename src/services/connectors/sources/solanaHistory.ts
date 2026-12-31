/**
 * Solana transactions of a wallet (Epic E55 — TGLA-359). Pure functions.
 *
 * A node gives the balance of every account before and after a transaction: the difference is what moved. Three things
 * are told apart from the coins really paid or received:
 * - wrapped SOL is SOL held in a token account: it counts as SOL;
 * - opening an account (for a token, for the receipt of an airdrop) sets a little SOL aside, given back when it closes:
 *   it counts with the fee, and comes off it when it is given back;
 * - SOL delegated to a validator leaves for an account of its own: it is placed, not spent.
 */
import { z } from '../../../config/zodRuntime';
import { actionOfFunction, readThorchainMemo, type ChainAction, type ChainAsset, type ChainFlow, type ChainTransaction } from '../walletHistory';
import { SOL } from './walletAssets';

export const WRAPPED_SOL_MINT = 'So11111111111111111111111111111111111111112';
const STAKE_PROGRAM = 'Stake11111111111111111111111111111111111111';
/** The most an account of `space` bytes ever had to hold to stay open, in lamports (the rate was lowered since). */
const accountDeposit = (space: number): bigint => BigInt(128 + space) * 6_960n;
const SOLANA: ChainAsset = { ...SOL, tracked: true };

const TokenBalanceSchema = z.object({
    accountIndex: z.number().int().nonnegative(),
    mint: z.string(),
    owner: z.string().optional(),
    uiTokenAmount: z.object({ amount: z.string().regex(/^\d+$/), decimals: z.number().int().nonnegative() }),
});
const InstructionSchema = z.object({ program: z.string().optional(), parsed: z.unknown().optional() });

/** `getTransaction` with `encoding: jsonParsed`. */
export const SolanaTransactionSchema = z.object({
    blockTime: z.number().int().positive(),
    transaction: z.object({
        signatures: z.array(z.string()).min(1),
        message: z.object({
            accountKeys: z.array(z.object({ pubkey: z.string(), signer: z.boolean() })).min(1),
            instructions: z.array(InstructionSchema),
        }),
    }),
    meta: z.object({
        err: z.unknown(),
        fee: z.number().int().nonnegative(),
        preBalances: z.array(z.number().nonnegative()),
        postBalances: z.array(z.number().nonnegative()),
        preTokenBalances: z.array(TokenBalanceSchema).nullish(),
        postTokenBalances: z.array(TokenBalanceSchema).nullish(),
        innerInstructions: z.array(z.object({ instructions: z.array(InstructionSchema) })).nullish(),
        logMessages: z.array(z.string()).nullish(),
    }),
});
export type SolanaTransaction = z.infer<typeof SolanaTransactionSchema>;

interface TokenAccount {
    address: string;
    mint: string;
    owner?: string;
    decimals: number;
    before: bigint;
    after: bigint;
}

/** Token accounts a transaction touched, by position in its account list. */
function tokenAccountsOf(tx: SolanaTransaction): Map<number, TokenAccount> {
    const accounts = new Map<number, TokenAccount>();
    const add = (balances: z.infer<typeof TokenBalanceSchema>[] | null | undefined, side: 'before' | 'after'): void => {
        for (const { accountIndex, mint, owner, uiTokenAmount } of balances ?? []) {
            const account = accounts.get(accountIndex)
                ?? { address: tx.transaction.message.accountKeys[accountIndex]?.pubkey ?? '', mint, owner, decimals: uiTokenAmount.decimals, before: 0n, after: 0n };
            accounts.set(accountIndex, { ...account, [side]: BigInt(uiTokenAmount.amount) });
        }
    };
    add(tx.meta.preTokenBalances, 'before');
    add(tx.meta.postTokenBalances, 'after');
    return accounts;
}

/** Token accounts of the wallet a transaction touched: address → mint. */
export function walletTokenAccounts(tx: SolanaTransaction, mine: ReadonlySet<string>): Map<string, string> {
    return new Map([...tokenAccountsOf(tx).values()]
        .filter(account => account.owner !== undefined && mine.has(account.owner) && account.address !== '')
        .map(account => [account.address, account.mint]));
}

interface Said {
    /** Accounts the wallet paid to open, with their size and the program that owns them */
    opened: Map<string, { space: number; owner: string }>;
    /** Token accounts that gave their SOL back to the wallet */
    closed: Set<string>;
    staking: boolean;
    memo?: string;
}

/** What the instructions of a transaction say, those run by its programs included. */
function readInstructions(tx: SolanaTransaction, mine: ReadonlySet<string>): Said {
    const said: Said = { opened: new Map(), closed: new Set(), staking: false };
    const instructions = [...tx.transaction.message.instructions, ...(tx.meta.innerInstructions ?? []).flatMap(inner => inner.instructions)];
    for (const { program, parsed } of instructions) {
        if (program === 'spl-memo' && typeof parsed === 'string') said.memo ??= parsed;
        if (typeof parsed !== 'object' || parsed === null) continue;
        const { type, info } = parsed as { type?: unknown; info?: Record<string, unknown> };
        if (typeof type !== 'string' || typeof info !== 'object' || info === null) continue;
        const text = (name: string): string => (typeof info[name] === 'string' ? info[name] : '');
        if (program === 'stake') said.staking = true;
        if (program === 'system' && type.startsWith('createAccount') && mine.has(text('source'))) {
            said.opened.set(text('newAccount'), { space: typeof info.space === 'number' ? info.space : 0, owner: text('owner') });
        }
        if (program?.startsWith('spl-token') && type === 'closeAccount' && mine.has(text('destination'))) said.closed.add(text('account'));
    }
    return said;
}

/** Names of the program functions run, as programs log them (`Program log: Instruction: Withdraw`). */
const loggedNames = (tx: SolanaTransaction): string[] =>
    (tx.meta.logMessages ?? []).flatMap(line => /^Program log: Instruction: (\w+)/.exec(line)?.[1] ?? []);

/**
 * What a transaction moved for the wallet whose addresses are `mine`. `assetOf` names a token by its mint, followed or
 * not. A transaction somebody else paid for and that failed moved nothing: undefined.
 */
export function solanaTransaction(
    tx: SolanaTransaction,
    mine: ReadonlySet<string>,
    assetOf: (mint: string, decimals: number) => ChainAsset,
): ChainTransaction | undefined {
    const { accountKeys } = tx.transaction.message;
    const { meta } = tx;
    const paid = mine.has(accountKeys[0].pubkey);
    const signed = accountKeys.some(key => key.signer && mine.has(key.pubkey));
    const base = { chain: 'solana', hash: tx.transaction.signatures[0], date: new Date(tx.blockTime * 1000).toISOString(), signed };
    if (meta.err !== null && meta.err !== undefined) {
        return paid ? { ...base, flows: [], fee: { asset: SOLANA, units: BigInt(meta.fee) } } : undefined;
    }

    const said = readInstructions(tx, mine);
    const tokens = tokenAccountsOf(tx);
    let sol = 0n;
    /** SOL set aside in accounts opened, less what closed accounts gave back */
    let setAside = 0n;
    accountKeys.forEach(({ pubkey }, index) => {
        const token = tokens.get(index);
        const wraps = token?.mint === WRAPPED_SOL_MINT;
        const before = BigInt(meta.preBalances[index] ?? 0) - (wraps ? token.before : 0n);
        const after = BigInt(meta.postBalances[index] ?? 0) - (wraps ? token.after : 0n);
        if (mine.has(pubkey)) sol += after - before;
        const opened = said.opened.get(pubkey);
        if (opened && opened.owner !== STAKE_PROGRAM && before === 0n && after > 0n) {
            const deposit = accountDeposit(opened.space);
            setAside += after < deposit ? after : deposit;
        } else if (said.closed.has(pubkey) && after === 0n) {
            setAside -= before;
        }
    });

    const flows: ChainFlow[] = [];
    for (const token of tokens.values()) {
        const units = token.after - token.before;
        if (units === 0n || token.owner === undefined || !mine.has(token.owner)) continue;
        if (token.mint === WRAPPED_SOL_MINT) sol += units;
        // An NFT has no decimals
        else if (token.decimals > 0) flows.push({ asset: assetOf(token.mint, token.decimals), units });
    }
    sol += setAside + (paid ? BigInt(meta.fee) : 0n);
    if (sol !== 0n) flows.push({ asset: SOLANA, units: sol });
    const cost = setAside + (paid ? BigInt(meta.fee) : 0n);

    const answersExchange = said.memo !== undefined && /^(?:OUT|REFUND):/i.test(said.memo);
    const { action: memoAction, swapId } = said.memo !== undefined && (signed || answersExchange) ? readThorchainMemo(said.memo, base.hash) : {};
    const method = signed ? loggedNames(tx).find(name => actionOfFunction(name) !== undefined) : undefined;
    const action: ChainAction | undefined = memoAction ?? (said.staking ? (sol < 0n ? 'place' : 'unplace') : actionOfFunction(method));
    return {
        ...base,
        flows,
        ...(cost > 0n ? { fee: { asset: SOLANA, units: cost } } : {}),
        ...(cost < 0n ? { returned: { asset: SOLANA, units: -cost } } : {}),
        ...(action ? { action } : {}),
        ...(swapId ? { swapId } : {}),
        ...(method ? { method } : {}),
    };
}
