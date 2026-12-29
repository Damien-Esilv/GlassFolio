/**
 * Contract shared by every sync source adapter (TGLA-221).
 * An adapter only fetches and normalizes; the sync engine owns dedup, instruments and commits.
 */
import type {
    ChainCursor,
    ConnectionCursor,
    ConnectionErrorCode,
    ConnectionPublicParams,
    ExternalAccount,
    NormalizedActivity,
    NormalizedHolding,
    SourceId,
    SourceTransport,
} from '../../types/connections';
import type { ChainTransaction } from './walletHistory';

export interface AdapterContext {
    connectionId: string;
    /** Decrypted credentials of the connection, held in memory for the duration of the call. */
    credentials: Record<string, string>;
    publicParams: ConnectionPublicParams;
    /**
     * Earliest day (YYYY-MM-DD) of the bank operations this run needs, for all the accounts of the connection read with
     * their operations (TGLA-254, TGLA-360): a bank read once per run serves every account. Absent: no operations read.
     */
    operationsSince?: string;
    /**
     * First day (YYYY-MM-DD) of the operations the user wants from a wallet (TGLA-359). A reader may give older ones, the
     * sync leaves them out: knowing it only spares the reading of a long history.
     */
    historyFrom?: string;
}

/** Bank operations of one checking or savings account, as a sync run reads them (TGLA-254). */
export interface CashOperationsRead {
    /** Operations on or after the day asked for, or null when the bank refused to give them. */
    operations: NormalizedActivity[] | null;
    /** Operations the bank announces as coming (card payments not booked yet, scheduled transfers). */
    upcoming: NormalizedActivity[];
    /** history_unavailable, history_failed, history_truncated, coming_failed. */
    warnings: string[];
}

/** What one operation of a securities account did (TGLA-360). */
export interface MarketOperation {
    externalId: string;
    /** YYYY-MM-DD */
    day: string;
    currency: string;
    /** Money the operation brought in (or took out, negative). */
    cash: number;
    /** Absent when the operation cannot be recorded for sure, or was cancelled. */
    activity?: NormalizedActivity;
    /** A purchase or a sale whose number of shares the bank does not give. */
    incomplete?: true;
}

/** Operations of one securities account or PEA, as a sync run reads them (TGLA-360). */
export interface MarketOperationsRead {
    /** Operations on or after the day asked for, or null when the bank did not give them. */
    operations: MarketOperation[] | null;
    /** market_history_unavailable (never given), history_failed, history_truncated. */
    warnings: string[];
}

/** What a wallet holds, and what moved in it since the last read (TGLA-359). */
export interface WalletRead {
    /** Current balances: always complete, or the read fails. */
    holdings: NormalizedHolding[];
    /** Transactions since the cursor, the last ones before it read again; a chain that could not be read gives none. */
    transactions: ChainTransaction[];
    /** Where each chain was left, a chain that could not be read keeping its place. */
    chains: Record<string, ChainCursor>;
    /** history_failed (a chain could not be read), history_truncated (there is more to read, or it is too long). */
    warnings: string[];
}

export interface SourceAdapter {
    id: SourceId;
    transport: SourceTransport;
    capabilities: {
        holdings: boolean;
        history: boolean;
        /** Reads the operations of the accounts (French banks): checking and savings (TGLA-254), CTO and PEA (TGLA-360). */
        cashHistory?: boolean;
    };
    /** Names of the credential fields the adapter needs (translated under `settings:connections.fields.<name>`). */
    credentialFields: string[];
    /**
     * Assets this source manages. A holdings snapshot only closes these, so several sources (a BTC and an
     * ETH wallet on one Ledger account) or CSV imports can share an account. Absent: every asset.
     */
    ownsAsset?(symbol?: string, isin?: string): boolean;
    /** Validates credentials or addresses and returns the accounts the user can map. */
    listExternalAccounts(ctx: AdapterContext): Promise<ExternalAccount[]>;
    fetchHoldings(ctx: AdapterContext, externalAccountId: string): Promise<NormalizedHolding[]>;
    /** Activities on or after `since` (ISO date) when given, oldest first. */
    fetchActivities?(ctx: AdapterContext, externalAccountId: string, since?: string): Promise<NormalizedActivity[]>;
    /** Balances and transactions of a wallet read on its blockchains (TGLA-359); `cursor` is where the last read ended. */
    fetchWallet?(ctx: AdapterContext, externalAccountId: string, cursor?: ConnectionCursor): Promise<WalletRead>;
    /** Operations of a checking or savings account since `ctx.operationsSince`, and its coming ones (TGLA-254). */
    fetchCashOperations?(ctx: AdapterContext, externalAccountId: string): Promise<CashOperationsRead>;
    /** Operations of a securities account since `ctx.operationsSince`, read next to its positions (TGLA-360). */
    fetchMarketOperations?(ctx: AdapterContext, externalAccountId: string): Promise<MarketOperationsRead>;
    /** A sync run is over: forget what it kept in memory (bank answers shared by its accounts). */
    endRun?(connectionId: string): void;
}

/** Where a chain is left when its history was not read to its end: at the same place, to be asked again sooner. */
export function keepPlace(previous: ChainCursor | undefined, why: 'pending' | 'failed'): ChainCursor {
    const { pending: _pending, failed: _failed, ...place } = previous ?? {};
    return { ...place, [why]: true };
}

/** Failure an adapter can explain. Its message is for logs only; the UI shows `code`. */
export class ConnectorError extends Error {
    readonly code: ConnectionErrorCode;

    constructor(code: ConnectionErrorCode, message?: string) {
        super(message ?? code);
        this.name = 'ConnectorError';
        this.code = code;
    }
}

/** Maps an HTTP status from a provider (or the relay) to the error the UI explains. */
export function errorCodeForStatus(status: number): ConnectionErrorCode {
    if (status === 401 || status === 403) return 'auth_failed';
    if (status === 429) return 'rate_limited';
    if (status === 502 || status === 503 || status === 504) return 'relay_unavailable';
    return 'invalid_response';
}
