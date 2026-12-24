/**
 * The household of a tax year (Epic E58 — TGLA-378): who is in it, and the facts a declaration depends on. Neutral
 * types and pure functions: each country reads from them what its own rules need (French shares, British couple).
 */
import type { Account, UnifiedTransaction } from '../../../types/types.backend';

/** The user, their spouse or partner, and the holder of an account in both names. */
export const SELF_ID = 'self';
export const PARTNER_ID = 'partner';
export const JOINT_ID = 'joint';

export const HOUSEHOLD_STATUSES = ['single', 'married', 'civil_partnership', 'divorced', 'widowed'] as const;
export type HouseholdStatus = typeof HOUSEHOLD_STATUSES[number];

/** The spouse or civil partner, a child, or another person who depends on the household. */
export const HOUSEHOLD_RELATIONS = ['partner', 'child', 'other'] as const;
export type HouseholdRelation = typeof HOUSEHOLD_RELATIONS[number];

export interface HouseholdMember {
    id: string;
    relation: HouseholdRelation;
    name: string;
    /** YYYY-MM-DD */
    birthDate?: string;
}

/**
 * How a person counts in the return: in the user's charge, in shared custody, an adult child attached to the return,
 * attached with a family of their own, or an adult who files alone and receives support.
 */
export const DEPENDANT_CARES = ['full', 'shared', 'attached', 'attached_family', 'supported'] as const;
export type DependantCare = typeof DEPENDANT_CARES[number];

export const SCHOOLING_LEVELS = ['lower_secondary', 'upper_secondary', 'higher'] as const;
export type SchoolingLevel = typeof SCHOOLING_LEVELS[number];

export interface DependantYear {
    memberId: string;
    care: DependantCare;
    disabled?: boolean;
    studying?: boolean;
    schooling?: SchoolingLevel;
    /** Attached with a family: how many people they bring, themselves included */
    familySize?: number;
    /** Support paid to an adult who files alone, over the year */
    supportPaid?: number;
    /** That adult lives in the user's home: a flat amount can stand for the costs */
    livesWithUs?: boolean;
}

/** What the user knows of their parents' return, to compare being attached with filing alone (optional). */
export interface ParentsReturn {
    taxableIncome: number;
    shares: number;
    couple: boolean;
}

/** The situation of one tax year. */
export interface HouseholdYear {
    status: HouseholdStatus;
    /** Marriage or civil partnership within the year */
    unionDate?: string;
    /** Two returns for the year of the union */
    separateReturns?: boolean;
    /** Alone at home, apart from the children */
    livesAlone?: boolean;
    /** Raised a child alone for at least five years, now with no one in charge */
    raisedChildAlone?: boolean;
    disabled?: boolean;
    partnerDisabled?: boolean;
    birthDate?: string;
    studying?: boolean;
    /** Files a return of their own, or is attached to their parents' one */
    filing: 'own' | 'attached';
    parents?: ParentsReturn;
    dependants: DependantYear[];
}

/** A year's situation, with the year it was entered for when it is carried over. */
export type HouseholdYearView = HouseholdYear & { carriedFrom?: string };

export const emptyHouseholdYear = (): HouseholdYear => ({ status: 'single', filing: 'own', dependants: [] });

/** Full years of age on a day. */
export function ageOn(birthDate: string, day: string): number {
    const years = Number(day.slice(0, 4)) - Number(birthDate.slice(0, 4));
    return day.slice(5, 10) < birthDate.slice(5, 10) ? years - 1 : years;
}

/** Share of an account's operations that goes on a return covering `members`: a joint account is split in two. */
export function holderShare(holderId: string | undefined, members: readonly string[]): number {
    if (holderId === JOINT_ID) return [SELF_ID, PARTNER_ID].filter(id => members.includes(id)).length / 2;
    return members.includes(holderId || SELF_ID) ? 1 : 0;
}

const scaled = (value: string, share: number): string => {
    const amount = parseFloat(value);
    return Number.isFinite(amount) ? String(amount * share) : value;
};

/**
 * The operations one return declares: those of the accounts its members hold, and half of a joint account when only
 * one of the two holders files it. Quantities are split like amounts, so prices per unit do not change.
 */
export function allocateToReturn<T extends { transactions: readonly UnifiedTransaction[]; accounts: readonly Account[] }>(input: T, members: readonly string[]): T {
    const shares = new Map(input.accounts.map(account => [account.id, holderShare(account.holderId, members)]));
    if ([...shares.values()].every(share => share === 1)) return input;
    const transactions = input.transactions.flatMap(tx => {
        const share = shares.get(tx.accountId) ?? 1;
        if (share === 0) return [];
        if (share === 1) return [tx];
        const cost = tx.metadata?.costDelta;
        return [{
            ...tx,
            amountPrimary: scaled(tx.amountPrimary, share),
            ...(tx.quantity !== undefined ? { quantity: scaled(tx.quantity, share) } : {}),
            ...(tx.feeAmount !== undefined ? { feeAmount: scaled(tx.feeAmount, share) } : {}),
            ...(tx.taxAmount !== undefined ? { taxAmount: scaled(tx.taxAmount, share) } : {}),
            ...(typeof cost === 'number' ? { metadata: { ...tx.metadata, costDelta: cost * share } } : typeof cost === 'string' ? { metadata: { ...tx.metadata, costDelta: scaled(cost, share) } } : {}),
        }];
    });
    return { ...input, transactions, accounts: input.accounts.filter(account => shares.get(account.id) !== 0) };
}
