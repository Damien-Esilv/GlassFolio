/**
 * THORChain actions of a wallet (Epic E55 — TGLA-359), from Midgard, the chain's public indexer. Pure functions.
 *
 * An action has what came in and what went out, whatever the blockchain: an exchange from bitcoin to RUNE enters on
 * Bitcoin and leaves on THORChain. Only RUNE and TCY moving on the user's own `thor1…` addresses count here; the other
 * half is read on its own blockchain, and both carry the id of the first transaction.
 */
import { z } from '../../../config/zodRuntime';
import type { ChainAction, ChainAsset, ChainFlow, ChainTransaction } from '../walletHistory';
import { THORCHAIN_ASSETS } from './walletAssets';

const Integer = z.string().regex(/^\d+$/);
const CoinsSchema = z.array(z.object({ amount: Integer, asset: z.string() }));
const SideSchema = z.object({ address: z.string(), coins: CoinsSchema, txID: z.string() });

export const ThorchainActionSchema = z.object({
    type: z.string(),
    status: z.string(),
    /** Nanoseconds since 1970 */
    date: Integer,
    height: Integer,
    in: z.array(SideSchema),
    out: z.array(SideSchema),
    metadata: z.object({
        send: z.object({ code: z.string().optional() }).optional(),
    }).optional(),
});
export type ThorchainAction = z.infer<typeof ThorchainActionSchema>;
type Side = z.infer<typeof SideSchema>;

export const TcyDistributionSchema = z.object({
    distributions: z.array(z.object({ amount: Integer, /** Seconds since 1970 */ date: Integer })).nullish(),
});

const RUNE: ChainAsset = { ...THORCHAIN_ASSETS.rune, tracked: true };
const TCY: ChainAsset = { ...THORCHAIN_ASSETS.tcy, tracked: true };
/** Midgard writes them with or without their chain. */
const FOLLOWED = new Map<string, ChainAsset>([['THOR.RUNE', RUNE], ['RUNE', RUNE], ['THOR.TCY', TCY], ['TCY', TCY]]);
/** The account THORChain takes deposits on: an exchange or a staking is also written as a transfer to it. */
const DEPOSIT_ACCOUNT = 'thor1v8ppstuf6e3x0r4glqc68d5jqcs2tf38cg2q6y';
/** What any transaction signed on THORChain costs: 0.02 RUNE. Midgard writes ten times that for a transfer. */
const NATIVE_FEE = 2_000_000n;
const assetOf = (name: string): ChainAsset => FOLLOWED.get(name) ?? { symbol: name, name, decimals: 8, contract: name, tracked: false };

const ACTIONS: Readonly<Record<string, ChainAction>> = {
    swap: 'swap',
    // An order waiting for its price: the coins are set aside, and an exchange or a refund follows
    limit_swap: 'place',
    addLiquidity: 'place',
    runePoolDeposit: 'place',
    bond: 'place',
    tcy_stake: 'place',
    withdraw: 'unplace',
    runePoolWithdraw: 'unplace',
    unbond: 'unplace',
    tcy_unstake: 'unplace',
    // TCY replaced the debts THORChain could not pay: it was given, not bought
    tcy_claim: 'airdrop',
};

const isHash = (txID: string): boolean => txID !== '' && !/^0+$/.test(txID);
const coinsKey = (side: Side): string => `${side.address}|${side.coins.map(coin => `${coin.amount} ${assetOf(coin.asset).symbol}`).join('+')}`;

/**
 * What went out, counted once: a payment is written when announced (no transaction id) then when made (with one), and
 * the two halves of an exchange partly refunded each repeat what the exchange paid.
 */
function paidOut(sides: readonly Side[]): Side[] {
    const made = new Set(sides.filter(side => isHash(side.txID)).map(coinsKey));
    return [...new Map(sides
        .filter(side => isHash(side.txID) || !made.has(coinsKey(side)))
        .map(side => [`${coinsKey(side)}|${isHash(side.txID) ? side.txID : ''}`, side])).values()];
}

const BalanceSchema = z.object({ coins: z.array(z.object({ amount: z.string().regex(/^-?\d+$/), asset: z.string() })) });

/** RUNE and TCY an address gained between two balances of Midgard. */
export function balanceChange(before: unknown, after: unknown): ChainFlow[] {
    const [start, end] = [BalanceSchema.parse(before), BalanceSchema.parse(after)];
    return [RUNE, TCY].flatMap(asset => {
        const held = (coins: typeof start.coins): bigint =>
            coins.filter(coin => FOLLOWED.get(coin.asset) === asset).reduce((total, coin) => total + BigInt(coin.amount), 0n);
        const units = held(end.coins) - held(start.coins);
        return units === 0n ? [] : [{ asset, units }];
    });
}

/** Block and address of an action that calls a contract, undefined for any other. */
export const contractCall = (action: ThorchainAction, mine: ReadonlySet<string>): { block: number; address: string } | undefined => {
    const address = action.in.find(side => mine.has(side.address))?.address;
    return action.type === 'contract' && address ? { block: Number(action.height), address } : undefined;
};
export const callKey = (call: { block: number; address: string }): string => `${call.block}|${call.address}`;

/**
 * Transactions of the wallet whose `thor1…` addresses are `mine`, oldest first. Actions still under way are left for the
 * next read. `calls` gives what each call to a contract moved (see `callKey`): its action does not say.
 */
export function thorchainTransactions(
    actions: readonly ThorchainAction[],
    mine: ReadonlySet<string>,
    calls: ReadonlyMap<string, ChainFlow[]> = new Map(),
): ChainTransaction[] {
    const settled = actions.filter(action => action.status !== 'pending');
    const isDeposit = (action: ThorchainAction): boolean => action.type === 'send' && action.out.some(side => side.address === DEPOSIT_ACCOUNT);
    const idOf = (action: ThorchainAction): string =>
        [...action.in, ...action.out].find(side => isHash(side.txID))?.txID ?? `${action.height}-${action.type}`;
    /** What each deposit was for, found by what came in at that block: the two may not carry the same id */
    const purposes = new Map(settled.filter(action => !isDeposit(action))
        .flatMap(action => action.in.map(side => [`${action.height}|${coinsKey(side)}`, idOf(action)] as const)));
    // An exchange partly refunded is two actions of the same transaction
    const groups = new Map<string, ThorchainAction[]>();
    for (const action of settled) {
        const id = (isDeposit(action) ? action.in.map(side => purposes.get(`${action.height}|${coinsKey(side)}`)).find(found => found !== undefined) : undefined) ?? idOf(action);
        groups.set(id, [...(groups.get(id) ?? []), action]);
    }

    return [...groups].flatMap(([hash, written]): ChainTransaction[] => {
        // What an order waiting for its price would pay is only a wish: once it is served, the other actions tell
        const real = written.filter(action => action.type !== 'limit_swap' && !isDeposit(action));
        const orders = written.filter(action => action.type === 'limit_swap').map(action => ({ ...action, out: [] }));
        const group = [real, orders, written].find(actionsOfKind => actionsOfKind.length > 0) ?? [];
        const [first] = group;
        const types = new Set(group.map(action => action.type));
        // The two halves of an exchange partly refunded each have their share of what came in
        const incoming = group.flatMap(action => action.in);
        const outgoing = paidOut(group.flatMap(action => action.out));
        const call = group.map(action => contractCall(action, mine)).find(found => found !== undefined);
        // Whoever takes TCY back asked for it: that action names nobody on its way in
        const signed = types.has('tcy_unstake') || incoming.some(side => mine.has(side.address));
        const failed = types.has('failed') || written.some(action => action.metadata?.send?.code !== undefined && action.metadata.send.code !== '0');

        let flows: ChainFlow[] = [];
        const move = (side: Side, sign: 1n | -1n): void => {
            for (const coin of side.coins) flows.push({ asset: assetOf(coin.asset), units: sign * BigInt(coin.amount) });
        };
        if (!failed) {
            for (const side of incoming) if (mine.has(side.address)) move(side, -1n);
            // An unbonding is written as paid to the bond module: the one who asks for it is paid
            for (const side of outgoing) if (mine.has(side.address) || (types.has('unbond') && signed)) move(side, 1n);
            // The change of balance includes the gas paid
            if (call) flows = [...(calls.get(callKey(call)) ?? [])];
        }
        let fee = signed && !call ? NATIVE_FEE : 0n;

        // A name registered, or what an exchange given up did not give back, is a cost
        const refunded = types.has('refund') && !types.has('swap');
        if (types.has('thorname') || refunded) {
            const rune = flows.filter(flow => flow.asset.symbol === RUNE.symbol).reduce((total, flow) => total + flow.units, 0n);
            const cameBack = flows.some(flow => flow.asset.symbol === RUNE.symbol && flow.units > 0n);
            if (rune < 0n && (cameBack || types.has('thorname'))) {
                fee -= rune;
                flows = flows.filter(flow => flow.asset.symbol !== RUNE.symbol);
            }
        }
        const received = flows.some(flow => flow.units > 0n);
        const action = call ? (received ? 'unplace' : 'place') : group.map(item => ACTIONS[item.type]).find(found => found !== undefined);
        const transaction: ChainTransaction = {
            chain: 'thorchain',
            hash,
            date: new Date(Number(BigInt(first.date) / 1_000_000n)).toISOString(),
            flows,
            ...(fee > 0n ? { fee: { asset: RUNE, units: fee } } : {}),
            signed,
            ...(action ? { action } : {}),
            ...(action === 'swap' ? { swapId: `thorchain:${hash.toUpperCase()}` } : {}),
            method: first.type,
        };
        if (!types.has('tcy_claim')) return [transaction];
        // The chain stakes the TCY claimed right away: it never shows in the balance
        const staked = flows.map(flow => ({ ...flow, units: -flow.units }));
        return [transaction, { chain: 'thorchain', hash: `${hash}-stake`, date: transaction.date, flows: staked, signed, action: 'place', method: 'tcy_stake' }];
    }).sort((a, b) => a.date.localeCompare(b.date));
}

/** RUNE paid to those who stake TCY: the chain sends it by itself, with no transaction. */
export function tcyRewards(distributions: ReadonlyArray<{ amount: string; date: string }>, address: string): ChainTransaction[] {
    return distributions.map(({ amount, date }) => ({
        chain: 'thorchain',
        hash: `tcy-${date}-${address.slice(-6)}`,
        date: new Date(Number(date) * 1000).toISOString(),
        flows: [{ asset: RUNE, units: BigInt(amount) }],
        signed: false,
        action: 'claim',
        method: 'tcy_distribution',
    }));
}
