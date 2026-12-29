/**
 * From what moved on a blockchain to rows of the journal (Epic E55 — TGLA-359). Pure functions.
 *
 * Every wallet source (Bitcoin, Ethereum and the chains that work like it, Solana, THORChain) describes a transaction
 * the same way: what came in and went out of the user's own addresses, the network fee they paid, and what the
 * transaction says it does when it says it. The rows are then the same whatever the chain:
 *
 * - coins given and received together are an exchange: one SWAP row per coin, signed, sharing a `swapId`;
 * - coins moving one way are a transfer, unless the transaction says otherwise: a reward claimed, an airdrop, coins
 *   placed in a contract or taken back from it, the reward of a block;
 * - the network fee is a row of its own.
 *
 * A chain moves quantities, it knows no price: the amount of a row is always 0. The tax engines value the coins at the
 * market price of the day, and the user can type a value.
 */
import type { NormalizedActivity, OnChainOrigin } from '../../types/connections';
import { STABLECOINS } from '../portfolio/positionLedger';
import { formatUnits } from './sources/walletAssets';

export interface ChainAsset {
    symbol: string;
    name: string;
    decimals: number;
    coingeckoId?: string;
    /** Token contract (or mint); absent for the coin of the chain */
    contract?: string;
    /** False for a token GlassFolio does not follow: its moves only tell what the other coins were exchanged for */
    tracked: boolean;
}

export interface ChainFlow {
    asset: ChainAsset;
    /** Base units, positive when they came in */
    units: bigint;
}

/** What a transaction says it does, when it says it clearly. */
export type ChainAction = 'swap' | 'claim' | 'airdrop' | 'place' | 'unplace' | 'mining';

export interface ChainTransaction {
    chain: string;
    hash: string;
    /** ISO 8601 date-time of the block */
    date: string;
    /** Moves of the user's addresses; moves between two of them cancel out */
    flows: readonly ChainFlow[];
    /** Network fee the user paid, on top of the flows */
    fee?: ChainFlow;
    /** Coins an account of the user gave back when it closed, beyond the fee: they had been set aside to open it */
    returned?: ChainFlow;
    /** One of the user's addresses sent the transaction */
    signed: boolean;
    action?: ChainAction;
    /** Set when the exchange goes on elsewhere (another chain): both halves carry it */
    swapId?: string;
    /** Name of the contract function called, for the audit trail */
    method?: string;
}

const assetKey = (asset: ChainAsset): string => asset.contract?.toLowerCase() ?? asset.symbol;

/** Flows added up by asset, those that cancel out removed. */
function netFlows(flows: readonly ChainFlow[]): ChainFlow[] {
    const net = new Map<string, ChainFlow>();
    for (const flow of flows) {
        const key = assetKey(flow.asset);
        net.set(key, { asset: flow.asset, units: (net.get(key)?.units ?? 0n) + flow.units });
    }
    return [...net.values()].filter(flow => flow.units !== 0n);
}

/**
 * Smallest amount worth a row when it arrives unasked: strangers send tiny amounts to be seen in the history of a
 * wallet (address poisoning, advertising). A cent of a stablecoin, a hundred-thousandth of a coin with many decimals.
 */
export function dustUnits(asset: Pick<ChainAsset, 'symbol' | 'decimals'>): bigint {
    if (STABLECOINS.has(asset.symbol.toUpperCase())) return 10n ** BigInt(Math.max(0, asset.decimals - 2));
    return asset.decimals >= 9 ? 10n ** BigInt(asset.decimals - 5) : 0n;
}

/** Rows of one transaction, in the order the ledger replays them. */
export function classifyTransaction(tx: ChainTransaction, externalAccountId: string, currency: string): NormalizedActivity[] {
    const flows = netFlows(tx.flows);
    const given = flows.filter(flow => flow.asset.tracked && flow.units < 0n);
    const received = flows.filter(flow => flow.asset.tracked && flow.units > 0n);
    const gaveOther = flows.some(flow => !flow.asset.tracked && flow.units < 0n);
    const gotOther = flows.some(flow => !flow.asset.tracked && flow.units > 0n);

    const row = (flow: ChainFlow, suffix: 'in' | 'out' | 'fee' | 'returned', fields: Pick<NormalizedActivity, 'type' | 'subType' | 'rawType'>, origin: Omit<OnChainOrigin, 'chain' | 'txHash'> = {}): NormalizedActivity => {
        const units = flow.units < 0n ? -flow.units : flow.units;
        return {
            externalAccountId,
            externalId: suffix === 'fee' || suffix === 'returned' ? `${tx.chain}:${tx.hash}:${suffix}` : `${tx.chain}:${tx.hash}:${flow.asset.symbol}:${suffix}`,
            date: tx.date,
            ...fields,
            rawLabel: tx.method ?? fields.rawType,
            symbol: flow.asset.symbol,
            name: flow.asset.name,
            instrumentType: 'crypto',
            network: tx.chain,
            contractAddress: flow.asset.contract,
            coingeckoId: flow.asset.coingeckoId,
            // Only an exchange carries a sign: which coin was given, which one was received
            quantity: formatUnits(fields.type === 'SWAP' ? flow.units : units, flow.asset.decimals),
            amount: '0',
            currency,
            onChain: { chain: tx.chain, txHash: tx.hash, ...origin },
        };
    };

    const rows: NormalizedActivity[] = [];
    // Asking for coins back may hand the token over first and pay later (the exit queue of a staking pool)
    const placing = received.length === 0 && (tx.action === 'place' || (tx.action === 'unplace' && !gotOther));
    const takingBack = tx.action === 'unplace' && given.length === 0;
    const exchanged = !placing && !takingBack && (
        (given.length > 0 && received.length > 0)
        || tx.action === 'swap'
        || (tx.signed && ((given.length > 0 && gotOther) || (received.length > 0 && gaveOther)))
    );
    if (exchanged) {
        const swapId = tx.swapId ?? `${tx.chain}:${tx.hash}`;
        for (const flow of given) rows.push(row(flow, 'out', { type: 'SWAP', rawType: 'swap' }, { swapId }));
        for (const flow of received) rows.push(row(flow, 'in', { type: 'SWAP', rawType: 'swap' }, { swapId }));
    } else {
        for (const flow of given) {
            rows.push(row(flow, 'out', { type: 'WITHDRAW', subType: 'TRANSFER_OUT', rawType: placing ? 'placed in a contract' : 'sent' }, placing ? { placement: true } : {}));
        }
        for (const flow of received) {
            if (tx.action === 'mining') rows.push(row(flow, 'in', { type: 'INCOME', subType: 'MINING_REWARD', rawType: 'block reward' }));
            else if (tx.action === 'claim') rows.push(row(flow, 'in', { type: 'INCOME', subType: 'STAKING_REWARD', rawType: 'reward claimed' }));
            else if (tx.action === 'airdrop') rows.push(row(flow, 'in', { type: 'INCOME', subType: 'AIRDROP', rawType: 'airdrop claimed' }));
            else if (takingBack) rows.push(row(flow, 'in', { type: 'DEPOSIT', subType: 'TRANSFER_IN', rawType: 'taken back from a contract' }, { placement: true }));
            else if (tx.signed || flow.units >= dustUnits(flow.asset)) rows.push(row(flow, 'in', { type: 'DEPOSIT', subType: 'TRANSFER_IN', rawType: 'received' }));
        }
    }
    if (tx.fee && tx.fee.units !== 0n) rows.push(row(tx.fee, 'fee', { type: 'EXPENSE', subType: 'NETWORK_FEE', rawType: 'network fee' }));
    if (tx.returned && tx.returned.units > 0n) {
        rows.push(row(tx.returned, 'returned', { type: 'DEPOSIT', subType: 'TRANSFER_IN', rawType: 'account closed' }, { feeRefund: true }));
    }
    return rows;
}

/** Tokens the user exchanged for or against, that nothing says to follow yet: contract → what the indexer knows of it. */
export function exchangedTokens(transactions: readonly ChainTransaction[]): ChainAsset[] {
    const found = new Map<string, ChainAsset>();
    for (const tx of transactions) {
        if (!tx.signed || !tx.flows.some(flow => flow.units < 0n) || !tx.flows.some(flow => flow.units > 0n)) continue;
        for (const { asset } of tx.flows) {
            if (!asset.tracked && asset.contract) found.set(asset.contract, asset);
        }
    }
    return [...found.values()];
}

/**
 * What the name of a contract function says it does. Taking coins back comes first: `claimWithdrawals` returns the
 * coins of the user, it is not a reward.
 */
const FUNCTION_ACTIONS: ReadonlyArray<[RegExp, ChainAction]> = [
    // `new_claim` and `claim_locked` are how Solana's airdrop distributor pays
    [/airdrop|merkle|^newclaim$|^claimlocked$/, 'airdrop'],
    [/withdraw|unstake|redeem|exit|removeliquidity|decreaseliquidity|collect|unlock|undelegate|unbond|leave/, 'unplace'],
    [/claim|getreward|harvest/, 'claim'],
    [/swap|exchange/, 'swap'],
    [/stake|deposit|supply|lend|lock|delegate|addliquidity|increaseliquidity|bond|enter/, 'place'],
];

/** Functions told apart by their selector, when the indexer does not know the contract. */
const SELECTOR_NAMES: Readonly<Record<string, string>> = {
    '0xd0e30db0': 'deposit',
    '0x2e1a7d4d': 'withdraw',
    '0x3ccfd60b': 'withdraw',
    '0x4e71d92d': 'claim',
    '0x3d18b912': 'getReward',
    '0xe9fad8ee': 'exit',
    '0xa694fc3a': 'stake',
    '0x2e17de78': 'unstake',
    '0xb6b55f25': 'deposit',
    '0x6e553f65': 'deposit',
    '0xba087652': 'redeem',
    '0xb460af94': 'withdraw',
    '0x617ba037': 'supply',
    '0x69328dec': 'withdraw',
    '0xe8eda9df': 'deposit',
    '0xa1903eab': 'submit',
    '0xe3afe0a3': 'claimWithdrawals',
    '0xf8444436': 'claimWithdrawal',
    '0x4641257d': 'harvest',
    '0x22895118': 'deposit',
};

/** Name of the function a transaction called: the indexer's (`stake(uint256 amount)` → `stake`), else a known selector. */
export function functionNameOf(functionName: string | null | undefined, selector: string | null | undefined): string | undefined {
    const name = functionName?.split('(')[0].trim();
    return name || (selector ? SELECTOR_NAMES[selector.toLowerCase()] : undefined);
}

export function actionOfFunction(name: string | undefined): ChainAction | undefined {
    if (!name) return undefined;
    const lower = name.toLowerCase();
    return FUNCTION_ACTIONS.find(([pattern]) => pattern.test(lower))?.[1];
}

/**
 * What a THORChain memo says. An exchange across chains is two transactions, one per chain: the second one names the
 * first (`OUT:<hash>`), so both carry the same `swapId`.
 */
export function readThorchainMemo(memo: string, txHash: string): Pick<ChainTransaction, 'action' | 'swapId'> {
    const text = memo.trim();
    // A hash of 64 characters, or a Solana signature (up to 88)
    const answer = /^(?:OUT|REFUND):([0-9A-Z]{64,90})$/i.exec(text);
    if (answer) return { action: 'swap', swapId: `thorchain:${answer[1].toUpperCase()}` };
    if (/^(?:=(?:<|>)?|s|swap):/i.test(text)) return { action: 'swap', swapId: `thorchain:${txHash.replace(/^0x/i, '').toUpperCase()}` };
    if (/^(?:\+|a|add|\$\+|loan\+|trade\+|secure\+|pool\+|bond|tcy\+)(?::|$)/i.test(text)) return { action: 'place' };
    if (/^(?:-|wd|withdraw|\$-|loan-|trade-|secure-|pool-|unbond|leave|tcy-)(?::|$)/i.test(text)) return { action: 'unplace' };
    return {};
}
