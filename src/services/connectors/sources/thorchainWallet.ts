/**
 * Watch-only THORChain wallet source (Epic E55 — TGLA-359): RUNE and TCY held on `thor1…` addresses. Balances come from
 * a THORChain node and transactions from Midgard, both through Liquify's public gateway (free, no key, browser calls
 * allowed).
 */
import { z } from '../../../config/zodRuntime';
import type { ChainCursor, ConnectionCursor, ExternalAccount, NormalizedHolding } from '../../../types/connections';
import { ConnectorError, errorCodeForStatus, keepPlace, type AdapterContext, type SourceAdapter, type WalletRead } from '../types';
import type { ChainFlow } from '../walletHistory';
import { WALLET_ACCOUNT_ID } from './bitcoinWallet';
import {
    balanceChange, callKey, contractCall, tcyRewards, TcyDistributionSchema, ThorchainActionSchema, thorchainTransactions, type ThorchainAction,
} from './thorchainHistory';
import { formatUnits, THORCHAIN_ASSETS } from './walletAssets';

export const THORCHAIN_ORIGIN = 'https://gateway.liquify.com';
const BALANCES_URL = `${THORCHAIN_ORIGIN}/chain/thorchain_api/cosmos/bank/v1beta1/balances`;
const MIDGARD_URL = `${THORCHAIN_ORIGIN}/chain/thorchain_midgard/v2`;
const NETWORK = 'thorchain';
export const MAX_THORCHAIN_ADDRESSES = 20;
const ADDRESS_PATTERN = /^thor1[02-9ac-hj-np-z]{38}$/;
const BALANCE_TIMEOUT_MS = 10_000;
/** Midgard is slow on a busy address. */
const HISTORY_TIMEOUT_MS = 40_000;
const PAGE_SIZE = 50;
/** Pages read per sync (2,000 actions): a longer history goes on at the next sync. */
const MAX_PAGES = 40;
/** About two days of blocks, read again at each sync: an exchange may take that long to be paid. */
const OVERLAP_BLOCKS = 28_800;
/** Balances asked at the same time. */
const PARALLEL_READS = 5;

export const isThorchainAddress = (value: string): boolean => ADDRESS_PATTERN.test(value.trim());

const BalancesSchema = z.object({ balances: z.array(z.object({ denom: z.string(), amount: z.string().regex(/^\d+$/) })) });
const ActionsSchema = z.object({
    actions: z.array(ThorchainActionSchema),
    meta: z.object({ prevPageToken: z.string().optional() }).optional(),
});

const addressesOf = (ctx: AdapterContext): string[] => {
    const addresses = [...new Set((ctx.publicParams.addresses ?? []).map(address => address.trim()).filter(Boolean))];
    if (addresses.length === 0 || addresses.length > MAX_THORCHAIN_ADDRESSES || !addresses.every(isThorchainAddress)) {
        throw new ConnectorError('invalid_response', 'Invalid THORChain address list');
    }
    return addresses;
};

async function getJson(url: string, timeoutMs: number): Promise<unknown> {
    let response: Response;
    try {
        response = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
    } catch {
        throw new ConnectorError('network');
    }
    if (!response.ok) throw new ConnectorError(errorCodeForStatus(response.status));
    return response.json().catch(() => null);
}

/** Balances in units of 1e-8, by denomination, summed over the addresses. */
async function balances(addresses: readonly string[]): Promise<Map<string, bigint>> {
    const totals = new Map<string, bigint>();
    for (const address of addresses) {
        const parsed = BalancesSchema.safeParse(await getJson(`${BALANCES_URL}/${address}`, BALANCE_TIMEOUT_MS));
        if (!parsed.success) throw new ConnectorError('invalid_response');
        for (const { denom, amount } of parsed.data.balances) totals.set(denom, (totals.get(denom) ?? 0n) + BigInt(amount));
    }
    return totals;
}

const holdingsOf = (totals: ReadonlyMap<string, bigint>, externalAccountId: string): NormalizedHolding[] =>
    // RUNE is always reported, even at zero: an emptied wallet must close its position
    Object.entries(THORCHAIN_ASSETS).filter(([denom]) => denom === 'rune' || (totals.get(denom) ?? 0n) > 0n).map(([denom, asset]) => ({
        externalAccountId,
        symbol: asset.symbol,
        name: asset.name,
        instrumentType: 'crypto',
        network: NETWORK,
        coingeckoId: asset.coingeckoId,
        decimals: asset.decimals,
        quantity: formatUnits(totals.get(denom) ?? 0n, asset.decimals),
        currency: 'USD',
    }));

interface ActionsRead { actions: ThorchainAction[]; pending: boolean }

/** Actions of the addresses from a place on (`fromHeight=`, `fromTimestamp=`), oldest first. A page that fails after others ends the read there. */
async function readActions(addresses: readonly string[], from: string): Promise<ActionsRead> {
    const actions: ThorchainAction[] = [];
    let position = from;
    for (let page = 0; page < MAX_PAGES; page += 1) {
        let answer: unknown;
        try {
            answer = await getJson(`${MIDGARD_URL}/actions?address=${addresses.join(',')}&limit=${PAGE_SIZE}&${position}`, HISTORY_TIMEOUT_MS);
        } catch (error) {
            if (page === 0) throw error;
            return { actions, pending: true };
        }
        const parsed = ActionsSchema.safeParse(answer);
        if (!parsed.success) throw new ConnectorError('invalid_response');
        // Each page is written newest first; the page before it is the newer one
        actions.push(...parsed.data.actions.reverse());
        const token = parsed.data.meta?.prevPageToken;
        if (parsed.data.actions.length < PAGE_SIZE || !token) return { actions, pending: false };
        position = `prevPageToken=${encodeURIComponent(token)}`;
    }
    return { actions, pending: true };
}

/** What each call to a contract moved, from the balance before and after its block. One that cannot be read is left out. */
async function readContractCalls(actions: readonly ThorchainAction[], mine: ReadonlySet<string>): Promise<Map<string, ChainFlow[]>> {
    const waiting = [...new Map(actions.flatMap(action => {
        const call = contractCall(action, mine);
        return call ? [[callKey(call), call] as const] : [];
    }))];
    const changes = new Map<string, ChainFlow[]>();
    const readNext = async (): Promise<void> => {
        for (let next = waiting.shift(); next; next = waiting.shift()) {
            const [key, { block, address }] = next;
            const balanceAt = (height: number): Promise<unknown> => getJson(`${MIDGARD_URL}/balance/${address}?height=${height}`, BALANCE_TIMEOUT_MS);
            try {
                changes.set(key, balanceChange(await balanceAt(block - 1), await balanceAt(block)));
            } catch {
                // The balance of the wallet still tells what is missing
            }
        }
    };
    await Promise.all(Array.from({ length: PARALLEL_READS }, readNext));
    return changes;
}

export const thorchainWalletSource: SourceAdapter = {
    id: 'wallet_thor',
    transport: 'direct',
    capabilities: { holdings: true, history: true },
    credentialFields: [],
    ownsAsset: (symbol?: string) => Object.values(THORCHAIN_ASSETS).some(asset => asset.symbol === symbol?.toUpperCase()),

    async listExternalAccounts(ctx: AdapterContext): Promise<ExternalAccount[]> {
        await balances(addressesOf(ctx).slice(0, 1));
        return [{ externalId: WALLET_ACCOUNT_ID, name: 'THORChain', currency: 'RUNE' }];
    },

    async fetchHoldings(ctx: AdapterContext, externalAccountId: string): Promise<NormalizedHolding[]> {
        return holdingsOf(await balances(addressesOf(ctx)), externalAccountId);
    },

    async fetchWallet(ctx: AdapterContext, externalAccountId: string, cursor?: ConnectionCursor): Promise<WalletRead> {
        const addresses = addressesOf(ctx);
        const holdings = holdingsOf(await balances(addresses), externalAccountId);
        const previous = cursor?.chains?.[NETWORK];
        try {
            const reached = previous?.block ?? 0;
            const from = reached === 0 && ctx.historyFrom ? `fromTimestamp=${Date.parse(ctx.historyFrom) / 1000}`
                : `fromHeight=${Math.max(1, previous?.pending ? reached : reached - OVERLAP_BLOCKS)}`;
            const { actions, pending } = await readActions(addresses, from);
            const mine = new Set(addresses);
            const transactions = thorchainTransactions(actions, mine, await readContractCalls(actions, mine));
            for (const address of addresses) {
                const rewards = TcyDistributionSchema.safeParse(await getJson(`${MIDGARD_URL}/tcy/distribution/${address}`, HISTORY_TIMEOUT_MS));
                if (!rewards.success) throw new ConnectorError('invalid_response');
                transactions.push(...tcyRewards(rewards.data.distributions ?? [], address));
            }
            const next: ChainCursor = {
                block: actions.reduce((last, action) => Math.max(last, Number(action.height)), reached),
                ...(pending ? { pending } : {}),
            };
            return { holdings, transactions, chains: { [NETWORK]: next }, warnings: pending ? ['history_truncated'] : [] };
        } catch {
            return { holdings, transactions: [], chains: { [NETWORK]: keepPlace(previous, 'failed') }, warnings: ['history_failed'] };
        }
    },
};
