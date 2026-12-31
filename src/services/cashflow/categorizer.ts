/**
 * Cash flow categoriser (Epic E52 — TGLA-249). Pure functions.
 *
 * Order of priority, first answer wins:
 *  1. the user's correction on the operation (annotation),
 *  2. transfers between the user's own accounts (internal transfer, or savings when the money goes to an investment account),
 *  3. the user's rules, the most specific first,
 *  4. money from a payer named on a let property (its tenant) or from an SCPI (Epic E57),
 *  5. the journal type (dividends and interest),
 *  6. the bank's own category, then the bank operation type,
 *  7. French market keywords in the label,
 *  8. "other income" / "other expense" by direction.
 */
import {
    BANK_CATEGORY_MAP,
    BANK_TX_TYPE_MAP,
    CASHFLOW_KEYWORDS,
    type CashflowKeywordEntry,
} from '../../constants/cashflowKeywords';
import { FALLBACK_EXPENSE_CATEGORY, FALLBACK_INCOME_CATEGORY } from '../../constants/cashflowCategories';
import type {
    BankHints,
    CashflowAnnotation,
    CashflowDirection,
    CategorizationRule,
    CategorizationSource,
} from '../../types/cashflow';
import type { TransactionSubType, TransactionType } from '../../types/types.backend';
import { compareIsoDates } from '../../utils/date';
import { containsWords, indexPhrases, normalizeText, phrasesIn, type Phrases } from './text';

/** A journal row reduced to what the categoriser needs. */
export interface RawCashflowOperation {
    id: string;
    accountId: string;
    /** ISO 8601 */
    date: string;
    /** Signed, in the account currency */
    amount: number;
    currency: string;
    direction: CashflowDirection;
    rawLabel: string;
    /** Normalised words of the label (see `normalizeText`) */
    normalizedLabel: string;
    merchantKey: string;
    type: TransactionType;
    subType?: TransactionSubType;
    /** What the bank says of it: its texts as normalised words, its operation type as it writes it */
    hints: BankHints;
}

/** The type the bank gives the operation, in lower case ('' when it gives none). */
export const bankTypeOf = ({ hints }: Pick<RawCashflowOperation, 'hints'>): string => (hints.txType ?? '').trim().toLowerCase();

/** A rule ready to be compared with labels. Made by `sortRules`, the most specific first. */
export interface SortedRule extends CategorizationRule {
    /** Normalised words of `labelContains` */
    words: string;
}

export type TransferKind = 'internal_transfer' | 'savings_invested';

export interface CategorizerContext {
    annotations: ReadonlyMap<string, CashflowAnnotation>;
    rules: readonly SortedRule[];
    transfers: ReadonlyMap<string, TransferKind>;
    /** Normalised names that pay a rent of the portfolio: tenants, SCPI management companies */
    rentPayers?: readonly string[];
    /** Category ids that exist (built-in and custom): a rule or correction pointing elsewhere is ignored */
    knownCategoryIds: ReadonlySet<string>;
}

export interface CategorizationResult {
    categoryId: string;
    source: CategorizationSource;
}

interface RankedEntry {
    entry: CashflowKeywordEntry;
    rank: number;
}

const keywordIndexes = new WeakMap<readonly CashflowKeywordEntry[], Phrases<RankedEntry>>();

const keywordIndex = (entries: readonly CashflowKeywordEntry[]): Phrases<RankedEntry> => {
    let index = keywordIndexes.get(entries);
    if (!index) {
        index = indexPhrases(entries.flatMap((entry, rank) => entry.patterns.map(pattern => [normalizeText(pattern), { entry, rank }] as const)));
        keywordIndexes.set(entries, index);
    }
    return index;
};

/** First entry of `entries` whose pattern appears in `text` for this direction. */
export function matchKeywords(
    text: string,
    direction: CashflowDirection,
    entries: readonly CashflowKeywordEntry[],
): CashflowKeywordEntry | undefined {
    let first: RankedEntry | undefined;
    for (const found of phrasesIn(text, keywordIndex(entries))) {
        if (found.entry.direction && found.entry.direction !== direction) continue;
        if (!first || found.rank < first.rank) first = found;
    }
    return first?.entry;
}

/** How specific a rule is: more criteria first, then the longer text. */
const ruleSpecificity = (rule: SortedRule): number =>
    (rule.accountId ? 1000 : 0)
    + (rule.direction !== 'any' ? 500 : 0)
    + (rule.minAmount !== undefined || rule.maxAmount !== undefined ? 250 : 0)
    + rule.words.length;

/** Rules sorted most specific first (stable for equal specificity: the newest wins). */
export function sortRules(rules: readonly CategorizationRule[]): SortedRule[] {
    return rules.map(rule => ({ ...rule, words: normalizeText(rule.labelContains) })).sort((a, b) => ruleSpecificity(b) - ruleSpecificity(a) || b.updatedAt.localeCompare(a.updatedAt));
}

export function ruleMatches(rule: SortedRule, op: RawCashflowOperation): boolean {
    if (!rule.words) return false;
    if (!op.normalizedLabel.includes(rule.words) && !op.merchantKey.includes(rule.words)) return false;
    if (rule.accountId && rule.accountId !== op.accountId) return false;
    if (rule.direction !== 'any' && rule.direction !== op.direction) return false;
    const absolute = Math.abs(op.amount);
    if (rule.minAmount !== undefined && absolute < rule.minAmount) return false;
    if (rule.maxAmount !== undefined && absolute > rule.maxAmount) return false;
    return true;
}

const fallback = (direction: CashflowDirection): string =>
    direction === 'in' ? FALLBACK_INCOME_CATEGORY : FALLBACK_EXPENSE_CATEGORY;

/** Categorises one operation. */
export function categorizeOperation(op: RawCashflowOperation, ctx: CategorizerContext): CategorizationResult {
    const annotation = ctx.annotations.get(op.id);
    if (annotation?.categoryId && ctx.knownCategoryIds.has(annotation.categoryId)) {
        return { categoryId: annotation.categoryId, source: 'override' };
    }

    const transfer = ctx.transfers.get(op.id);
    if (transfer) return { categoryId: transfer, source: 'transfer' };

    for (const rule of ctx.rules) {
        if (ctx.knownCategoryIds.has(rule.categoryId) && ruleMatches(rule, op)) {
            return { categoryId: rule.categoryId, source: 'rule' };
        }
    }

    if (op.direction === 'in' && ctx.rentPayers?.some(payer => containsWords(op.normalizedLabel, payer))) {
        return { categoryId: 'rental_income', source: 'property' };
    }

    if (op.type === 'INCOME' && (op.subType === 'DIVIDEND' || op.subType === 'INTEREST') && op.direction === 'in') {
        return { categoryId: 'investment_income', source: 'type' };
    }

    const bankCategory = matchKeywords(op.hints.category ?? '', op.direction, BANK_CATEGORY_MAP)
        ?? matchKeywords(op.hints.categoryParent ?? '', op.direction, BANK_CATEGORY_MAP);
    if (bankCategory) return { categoryId: bankCategory.categoryId, source: 'bank' };

    const txType = BANK_TX_TYPE_MAP[bankTypeOf(op)];
    if (txType?.direction === op.direction) return { categoryId: txType.categoryId, source: 'bank' };

    const keyword = matchKeywords(op.normalizedLabel, op.direction, CASHFLOW_KEYWORDS)
        ?? matchKeywords(op.hints.counterparty ?? '', op.direction, CASHFLOW_KEYWORDS);
    if (keyword) return { categoryId: keyword.categoryId, source: 'keyword' };

    return { categoryId: fallback(op.direction), source: 'fallback' };
}

const DAY_MS = 24 * 60 * 60 * 1000;

export interface TransferScope {
    /** Accounts counted in the cash flow */
    includedAccountIds: ReadonlySet<string>;
    /** Every account of the user (a transfer to an excluded own account is savings, not spending) */
    ownAccountIds: ReadonlySet<string>;
    /** Maximum days between the two legs */
    windowDays?: number;
    /**
     * Normalised institution name of each own account (any bank, broker or payment app the user records): a
     * transfer whose label names one of them goes to the user's own money there.
     */
    institutionOf?: ReadonlyMap<string, string>;
}

/** How a statement line and the type a bank gives it say the same thing. */
interface Wording {
    line: RegExp;
    txTypes: readonly string[];
}

/** `phrases` are normalised, and looked for as whole words. */
const wording = (phrases: readonly string[], txTypes: readonly string[]): Wording => ({ line: new RegExp(`\\b(?:${phrases.join('|')})\\b`), txTypes });

const TOP_UP_PHRASES = ['TOP UP', 'TOPUP', 'RECHARGE', 'RECHARGEMENT', 'APPROVISIONNEMENT'];
const TOP_UP_TYPES = ['topup', 'top_up'];
/** Money arriving from the user's own card or bank on a payment app. */
const TOP_UP = wording(TOP_UP_PHRASES, TOP_UP_TYPES);
/** Money moving between accounts (French and English banks, payment apps). */
const TRANSFER = wording(['VIR', 'VIREMENT', 'VIRT', 'TRANSFER', 'TRANSFERT', ...TOP_UP_PHRASES], ['transfer', ...TOP_UP_TYPES]);

const readsAs = (op: RawCashflowOperation, { line, txTypes }: Wording): boolean =>
    line.test(op.normalizedLabel) || txTypes.includes(bankTypeOf(op));

/** Money that arrived on an own account, waiting for the movement it comes from. */
interface Arrival {
    op: RawCashflowOperation;
    time: number;
    /** Place among the arrivals sorted by time: the first one wins between two at the same distance */
    rank: number;
    used: boolean;
}

const centsOf = (amount: number): number => Math.round(Math.abs(amount) * 100);

/** Index of the first arrival at or after `time`, in a list sorted by time. */
const firstSince = (arrivals: readonly Arrival[], time: number): number => {
    let low = 0;
    let high = arrivals.length;
    while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (arrivals[middle].time < time) low = middle + 1;
        else high = middle;
    }
    return low;
};

/**
 * Pairs money leaving one of the user's accounts with the same amount arriving on another one. Legs between two
 * counted accounts are internal transfers (left out); money sent to an investment or an uncounted own account is
 * savings; money coming back from them is an internal transfer. `operations` holds the fiat movements of every
 * account (counted or not).
 *
 * Banks and payment apps book a transfer on different days: legs are paired within 3 days, or within 7 days when
 * either one reads as a transfer ("VIR", "TOP UP", "RECHARGE"…) or names the other account's institution. A transfer
 * naming another of the user's institutions counts as one even when the other leg is not recorded, and money topping
 * up a payment app comes from the user's own card: never income. No list of banks: any institution the user records.
 */
export function detectTransfers(
    operations: readonly RawCashflowOperation[],
    scope: TransferScope,
): Map<string, TransferKind> {
    const windowMs = (scope.windowDays ?? 3) * DAY_MS;
    const wideWindowMs = Math.max(windowMs, 7 * DAY_MS);
    const institutions = indexPhrases([...scope.institutionOf ?? []]
        .flatMap(([accountId, name], rank) => (name.length >= 3 ? [[name, { accountId, rank }] as const] : [])));
    const result = new Map<string, TransferKind>();
    const movements = operations.filter(op =>
        scope.ownAccountIds.has(op.accountId)
        && op.type !== 'INCOME'
        && op.type !== 'BUY'
        && op.type !== 'SELL');
    const incoming = movements.filter(op => op.amount > 0).map((op): Arrival => ({ op, time: Date.parse(op.date), rank: 0, used: false }));
    // By amount then time: the arrivals a movement may come with are found without reading the others
    const byAmount = new Map<number, Arrival[]>();
    incoming.filter(({ time }) => !Number.isNaN(time)).sort((a, b) => a.time - b.time).forEach((arrival, rank) => {
        arrival.rank = rank;
        const same = byAmount.get(centsOf(arrival.op.amount));
        if (same) same.push(arrival);
        else byAmount.set(centsOf(arrival.op.amount), [arrival]);
    });

    /** Own accounts (other than this one) whose institution the line names. */
    const namedAccounts = (op: RawCashflowOperation): string[] => phrasesIn(op.normalizedLabel, institutions)
        .filter(({ accountId }) => accountId !== op.accountId)
        .sort((a, b) => a.rank - b.rank)
        .map(({ accountId }) => accountId);

    const saysTransfer = (out: RawCashflowOperation, into: RawCashflowOperation): boolean => readsAs(out, TRANSFER) || readsAs(into, TRANSFER)
        || namedAccounts(out).includes(into.accountId) || namedAccounts(into).includes(out.accountId);

    const closestArrival = (out: RawCashflowOperation): Arrival | undefined => {
        const time = Date.parse(out.date);
        const target = Math.abs(out.amount);
        let best: Arrival | undefined;
        let bestDistance = Infinity;
        // Two amounts within half a cent of each other can round to neighbouring cents
        for (const cents of [centsOf(target) - 1, centsOf(target), centsOf(target) + 1]) {
            const arrivals = byAmount.get(cents) ?? [];
            for (let index = firstSince(arrivals, time - wideWindowMs); index < arrivals.length && arrivals[index].time <= time + wideWindowMs; index++) {
                const arrival = arrivals[index];
                if (arrival.used || arrival.op.accountId === out.accountId || Math.abs(arrival.op.amount - target) > 0.005) continue;
                const distance = Math.abs(arrival.time - time);
                if (distance > bestDistance || (distance === bestDistance && best && best.rank < arrival.rank)) continue;
                if (distance > windowMs && !saysTransfer(out, arrival.op)) continue;
                best = arrival;
                bestDistance = distance;
            }
        }
        return best;
    };

    const classify = (out: RawCashflowOperation | undefined, into: RawCashflowOperation | undefined, outAccount: string, inAccount: string): void => {
        const outCounted = scope.includedAccountIds.has(outAccount);
        const inCounted = scope.includedAccountIds.has(inAccount);
        if (outCounted && inCounted) {
            if (out) result.set(out.id, 'internal_transfer');
            if (into) result.set(into.id, 'internal_transfer');
        } else if (outCounted) {
            // Money leaves the counted scope for an investment or an uncounted own account
            if (out) result.set(out.id, 'savings_invested');
        } else if (inCounted) {
            // Money comes back from investments or an uncounted own account: not income
            if (into) result.set(into.id, 'internal_transfer');
        }
    };

    const outgoing = movements.filter(op => op.amount < 0).sort((a, b) => compareIsoDates(a.date, b.date));
    const unpaired: RawCashflowOperation[] = [];
    for (const out of outgoing) {
        const best = closestArrival(out);
        if (!best) {
            unpaired.push(out);
            continue;
        }
        best.used = true;
        classify(out, best.op, out.accountId, best.op.accountId);
    }

    // The other leg is not recorded: a transfer naming another own institution still goes to the user's own money
    for (const out of unpaired) {
        if (!readsAs(out, TRANSFER)) continue;
        const named = namedAccounts(out);
        if (named.length === 0) continue;
        const counted = named.find(accountId => scope.includedAccountIds.has(accountId));
        classify(out, undefined, out.accountId, counted ?? named[0]);
    }
    for (const entry of incoming) {
        if (entry.used || result.has(entry.op.id) || !scope.includedAccountIds.has(entry.op.accountId)) continue;
        const named = readsAs(entry.op, TRANSFER) ? namedAccounts(entry.op) : [];
        if (named.length > 0) classify(undefined, entry.op, named[0], entry.op.accountId);
        else if (readsAs(entry.op, TOP_UP)) result.set(entry.op.id, 'internal_transfer');
    }
    return result;
}
