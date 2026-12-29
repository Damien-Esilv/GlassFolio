/**
 * Bitcoin transactions of a wallet (Epic E55 — TGLA-359), from Esplora.
 *
 * A transaction spends whole coins and gives the change back to a new address of the wallet: only the difference between
 * what the wallet's addresses gave and received means something. The network fee is the wallet's when it paid every input.
 */
import type { z } from 'zod';
import { EsploraTransactionsSchema } from '../../contracts/externalSchemas';
import { ConnectorError, errorCodeForStatus } from '../types';
import { readThorchainMemo, type ChainAsset, type ChainTransaction } from '../walletHistory';
import { ESPLORA_ORIGIN } from './esplora';
import { BTC } from './walletAssets';

const REQUEST_TIMEOUT_MS = 10_000;
/** Confirmed transactions Esplora gives per page. */
const PAGE_SIZE = 25;
/** Longest history read for one address (5,000 transactions): a personal address never has as many. */
const MAX_PAGES = 200;

export type EsploraTransaction = z.infer<typeof EsploraTransactionsSchema>[number];

const BITCOIN: ChainAsset = { ...BTC, tracked: true };

/** The last `count` confirmed transactions of an address, or those since a moment (in seconds) and some older ones. */
export async function readTransactions(address: string, count: number, since: number = 0): Promise<{ transactions: EsploraTransaction[]; truncated: boolean }> {
    const transactions: EsploraTransaction[] = [];
    let after = '';
    for (let page = 0; page < MAX_PAGES; page += 1) {
        let response: Response;
        try {
            response = await fetch(`${ESPLORA_ORIGIN}/api/address/${encodeURIComponent(address)}/txs${after}`, {
                headers: { Accept: 'application/json' },
                signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            });
        } catch {
            throw new ConnectorError('network');
        }
        if (!response.ok) throw new ConnectorError(errorCodeForStatus(response.status));
        const parsed = EsploraTransactionsSchema.safeParse(await response.json().catch(() => null));
        if (!parsed.success) throw new ConnectorError('invalid_response');
        // Not in a block yet: neither the balance nor the history counts it
        const confirmed = parsed.data.filter(transaction => transaction.status.confirmed);
        transactions.push(...confirmed);
        const last = confirmed.at(-1);
        if (!last || confirmed.length < PAGE_SIZE || transactions.length >= count || (last.status.block_time ?? since) < since) {
            return { transactions: transactions.slice(0, count), truncated: false };
        }
        after = `/chain/${last.txid}`;
    }
    return { transactions, truncated: true };
}

/** Text of an OP_RETURN output (a script that only carries data): 0x6a, the length of the data, the data. */
export function dataOutputText(scriptpubkey: string): string | undefined {
    const match = /^6a(?:4c)?([0-9a-f]{2})((?:[0-9a-f]{2})+)$/i.exec(scriptpubkey);
    if (!match || parseInt(match[1], 16) * 2 !== match[2].length) return undefined;
    const text = new TextDecoder().decode(new Uint8Array((match[2].match(/../g) ?? []).map(byte => parseInt(byte, 16))));
    return /^[\x20-\x7e]+$/.test(text) ? text : undefined;
}

/** What a transaction moved for the wallet whose addresses are `mine`. */
export function bitcoinTransaction(transaction: EsploraTransaction, mine: ReadonlySet<string>): ChainTransaction {
    const isMine = (address: string | undefined): boolean => address !== undefined && mine.has(address);
    const inputs = transaction.vin.filter(input => isMine(input.prevout?.scriptpubkey_address));
    const spent = inputs.reduce((total, input) => total + (input.prevout?.value ?? 0), 0);
    const received = transaction.vout.filter(output => isMine(output.scriptpubkey_address)).reduce((total, output) => total + output.value, 0);
    const paidAll = inputs.length > 0 && inputs.length === transaction.vin.length;
    const fee = paidAll ? transaction.fee : 0;
    const memo = transaction.vout.map(output => dataOutputText(output.scriptpubkey)).find(text => text !== undefined);
    // A payment received only names the exchange it answers: any other memo in it is someone else's
    const said = memo && (inputs.length > 0 || /^(?:OUT|REFUND):/i.test(memo)) ? readThorchainMemo(memo, transaction.txid) : {};
    const mined = transaction.vin.some(input => input.is_coinbase);
    const action = mined ? 'mining' : said.action;
    return {
        chain: 'bitcoin',
        hash: transaction.txid,
        date: new Date((transaction.status.block_time ?? 0) * 1000).toISOString(),
        flows: [{ asset: BITCOIN, units: BigInt(received - spent + fee) }],
        ...(fee > 0 ? { fee: { asset: BITCOIN, units: BigInt(fee) } } : {}),
        signed: inputs.length > 0,
        ...(action ? { action } : {}),
        ...(said.swapId ? { swapId: said.swapId } : {}),
    };
}
