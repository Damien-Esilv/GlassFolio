/**
 * The household of a tax year (Epic E58 — TGLA-378): who is in it, and the facts a declaration depends on. Neutral
 * types and pure functions: each country reads from them what its own rules need (French shares, British couple).
 */
import type { Account, ResidenceYear, UnifiedTransaction } from '../../../types/types.backend';

/** The user, their spouse or partner, and the holder of an account in both names. */
export const SELF_ID = 'self';
export const PARTNER_ID = 'partner';
export const JOINT_ID = 'joint';

/** Someone who is, or was, the user's partner: the first one keeps `partner`, the next ones are `partner-…` (TGLA-388). */
export const isPartnerId = (id: string): boolean => id === PARTNER_ID || id.startsWith(`${PARTNER_ID}-`);

/** Holder of an account in the user's name and that partner's */
export const jointIdOf = (partnerId: string): string => (partnerId === PARTNER_ID ? JOINT_ID : `${JOINT_ID}:${partnerId}`);

/** The partner an account is shared with; null when it has a single holder */
export function jointPartnerOf(holderId: string | undefined): string | null {
    if (holderId === JOINT_ID) return PARTNER_ID;
    return holderId?.startsWith(`${JOINT_ID}:`) ? holderId.slice(JOINT_ID.length + 1) : null;
}

export const HOUSEHOLD_STATUSES = ['single', 'married', 'civil_partnership', 'divorced', 'widowed'] as const;
export type HouseholdStatus = typeof HOUSEHOLD_STATUSES[number];
/** The two unions whose couple files together */
export type UnionStatus = Extract<HouseholdStatus, 'married' | 'civil_partnership'>;
export const isUnion = (status: HouseholdStatus): status is UnionStatus => status === 'married' || status === 'civil_partnership';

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
 * attached with a family of their own, an adult who files alone and receives support, or a child who lives with their
 * other parent.
 */
export const DEPENDANT_CARES = ['full', 'shared', 'attached', 'attached_family', 'supported', 'other_parent'] as const;
export type DependantCare = typeof DEPENDANT_CARES[number];

export const SCHOOLING_LEVELS = ['lower_secondary', 'upper_secondary', 'higher'] as const;
export type SchoolingLevel = typeof SCHOOLING_LEVELS[number];

/** Whose child it is, and whose return counts them, when the couple files two (TGLA-388) */
export const CHILD_PARENTS = ['both', 'self', 'partner'] as const;
export type ChildParents = typeof CHILD_PARENTS[number];
export const RETURN_CLAIMS = ['self', 'partner', 'shared'] as const;
export type ReturnClaim = typeof RETURN_CLAIMS[number];

export interface DependantYear {
    memberId: string;
    care: DependantCare;
    disabled?: boolean;
    studying?: boolean;
    schooling?: SchoolingLevel;
    /** Attached with a family: how many people they bring, themselves included */
    familySize?: number;
    /** Support paid over the year: to an adult who files alone, or to the child's other parent */
    supportPaid?: number;
    /** That adult is married or has children, and nobody else helps them: the limit is doubled */
    supportsFamily?: boolean;
    /** That adult lives in the user's home: a flat amount can stand for the costs */
    livesWithUs?: boolean;
    /** The user's child when absent */
    childOf?: ChildParents;
    /** Return that counts them; their only parent's one when absent, the user's when they have both */
    claimedBy?: ReturnClaim;
}

/** Support is paid for them: to an adult who files alone, or to a child's other parent. */
export const isPaidFor = (care: DependantCare): boolean => care === 'supported' || care === 'other_parent';

/** What the user knows of their parents' return, to compare being attached with filing alone (optional). */
export interface ParentsReturn {
    taxableIncome: number;
    shares: number;
    couple: boolean;
}

export const RESIDENCE_STATUSES = ['abroad', 'arrived', 'left'] as const satisfies ReadonlyArray<NonNullable<ResidenceYear['status']>>;

/** A student loan repaid through the tax return */
export interface StudentLoanYear {
    plan?: string;
    postgraduate?: boolean;
}

/** The situation of one tax year. */
export interface HouseholdYear {
    /** On the last day of the year */
    status: HouseholdStatus;
    /** Who the partner of the year is; `partner` when absent */
    partnerId?: string;
    /** Marriage or civil partnership within the year */
    unionDate?: string;
    /** Separation, divorce or end of a civil partnership within the year */
    separationDate?: string;
    /** Death of the partner within the year, and the union it ended */
    deathDate?: string;
    lastUnion?: UnionStatus;
    /** Lives as a couple without a marriage or a civil partnership */
    cohabiting?: boolean;
    /** Legal status of the partner they live with, when it is not single */
    partnerStatus?: Exclude<HouseholdStatus, UnionStatus>;
    /** Two returns for the year of the union */
    separateReturns?: boolean;
    /** Alone at home, apart from the children */
    livesAlone?: boolean;
    /** Raised a child alone for at least five years, now with no one in charge */
    raisedChildAlone?: boolean;
    disabled?: boolean;
    partnerDisabled?: boolean;
    partnerStudying?: boolean;
    /** Registered blind or severely sight impaired */
    blind?: boolean;
    partnerBlind?: boolean;
    /** Holds a veteran's card or a war pension, or is the surviving spouse of someone who did */
    veteran?: boolean;
    partnerVeteran?: boolean;
    /** Receives the pension of a war widow or widower */
    warWidow?: boolean;
    birthDate?: string;
    studying?: boolean;
    studentLoan?: StudentLoanYear;
    residence?: ResidenceYear;
    /** Files a return of their own, or is attached to their parents' one */
    filing: 'own' | 'attached';
    parents?: ParentsReturn;
    dependants: DependantYear[];
}

/** A year's situation, with the year it was entered for when it is carried over. */
export type HouseholdYearView = HouseholdYear & { carriedFrom?: string };

export const emptyHouseholdYear = (): HouseholdYear => ({ status: 'single', filing: 'own', dependants: [] });

export const partnerIdOf = (year: Pick<HouseholdYear, 'partnerId'>): string => year.partnerId ?? PARTNER_ID;

/** The partner died in the year: it takes two returns, before and after. */
export const partnerDied = (year: HouseholdYear): boolean => year.status === 'widowed' && year.deathDate !== undefined;

/** Lives with a partner without a union: two returns, and nobody is a lone parent. */
export const livesTogether = (year: HouseholdYear): boolean => Boolean(year.cohabiting) && !isUnion(year.status);

/** The year has a partner to describe: a union, a life together, or one who died within it. */
export const hasPartner = (year: HouseholdYear): boolean => isUnion(year.status) || livesTogether(year) || partnerDied(year);

/** The year with another partner: the former one's own children leave, and those of both are the user's alone. */
export function withPartner<T extends HouseholdYear>(year: T, partnerId: string): T {
    return {
        ...year, partnerId, partnerStatus: undefined, partnerDisabled: undefined, partnerStudying: undefined, partnerBlind: undefined, partnerVeteran: undefined,
        dependants: year.dependants.filter(({ childOf }) => childOf !== 'partner').map(({ childOf: _childOf, claimedBy: _claimedBy, ...dependant }) => dependant),
    };
}

/** Whose return it is, from the people it covers: what is added there is theirs unless the user says otherwise. */
export const mainPersonOf = (covers: readonly string[] | null | undefined): string => (covers && !covers.includes(SELF_ID) ? covers[0] : SELF_ID);

/** Alone at home, apart from the children. */
export const livesAlone = (year: HouseholdYear): boolean => Boolean(year.livesAlone) && !isUnion(year.status) && !livesTogether(year);

/** The return that counts someone, when the couple files two. */
export const claimOf = (dependant: Pick<DependantYear, 'childOf' | 'claimedBy'>): ReturnClaim => dependant.claimedBy ?? (dependant.childOf === 'partner' ? 'partner' : 'self');

/** Without the answers that contradict the situation: they stay behind when the user changes their mind. */
export function consistentYear(year: HouseholdYear): HouseholdYear {
    const { unionDate, separateReturns, separationDate, deathDate, lastUnion, cohabiting, partnerStatus, partnerId, partnerDisabled, partnerStudying, partnerBlind, partnerVeteran, livesAlone: alone, raisedChildAlone, studentLoan, residence, ...rest } = year;
    const union = isUnion(year.status);
    const together = livesTogether(year);
    const partnered = hasPartner(year);
    const given = <T extends object>(when: boolean, fields: T): Partial<T> =>
        (when ? Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined && value !== false)) as Partial<T> : {});
    return {
        ...rest,
        ...given(union, { unionDate, ...(unionDate && year.filing !== 'attached' ? { separateReturns } : {}) }),
        ...given(year.status === 'divorced', { separationDate }),
        ...given(partnerDied(year), { deathDate, lastUnion }),
        ...given(together, { cohabiting, partnerStatus }),
        ...given(partnered, { partnerId, partnerDisabled, partnerStudying, partnerBlind, partnerVeteran }),
        ...given(!union && !together, { livesAlone: alone, raisedChildAlone }),
        ...given(Boolean(studentLoan?.plan || studentLoan?.postgraduate), { studentLoan }),
        ...given(Boolean(residence?.status || residence?.newcomer), { residence }),
    };
}

/** Lives in the country for tax on a day of the year. */
export function residentOn(residence: ResidenceYear | undefined, day: string): boolean {
    if (!residence?.status) return true;
    if (residence.status === 'abroad' || !residence.date) return false;
    return residence.status === 'arrived' ? day >= residence.date : day <= residence.date;
}

/** Of age, in every country covered */
export const ADULT_AGE = 18;

/** Full years of age on a day. */
export function ageOn(birthDate: string, day: string): number {
    const years = Number(day.slice(0, 4)) - Number(birthDate.slice(0, 4));
    return day.slice(5, 10) < birthDate.slice(5, 10) ? years - 1 : years;
}

/** Part of a year one return covers, when a death splits it (TGLA-388). */
export interface ReturnPeriod {
    start: string;
    end: string;
    /** People whose income goes on this return in full: the person who died, an adult attached to it only */
    whole: readonly string[];
}

/** Days of a span, both ends included. */
export const daysOf = ({ start, end }: { start: string; end: string }): number =>
    Math.max(0, Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / (24 * 3600 * 1000)) + 1);

/**
 * Share of an account's operations that goes on a return covering `members`: a joint account is split in two, unless
 * the return lists it as a whole (the survivor's, after a death).
 */
export function holderShare(holderId: string | undefined, members: readonly string[]): number {
    const partner = jointPartnerOf(holderId);
    if (partner !== null && !members.includes(jointIdOf(partner))) return [SELF_ID, partner].filter(id => members.includes(id)).length / 2;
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
