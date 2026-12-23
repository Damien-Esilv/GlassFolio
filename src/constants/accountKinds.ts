import type { AccountType, WrapperType } from '../types/types.backend';

/**
 * The single choice offered when creating an account. It sets both the account type (what it holds by
 * default) and the tax wrapper (which regime applies), which used to be two overlapping selects.
 * A kind is only a default: any account can still hold cash, and a cash line stays cash everywhere.
 */
export const ACCOUNT_KINDS = ['CTO', 'PEA', 'AV', 'PER', 'GIA', 'ISA', 'LISA', 'SIPP', 'CRYPTO', 'CASH', 'LIVRET', 'SAVINGS', 'OTHER'] as const;
export type AccountKind = typeof ACCOUNT_KINDS[number];

/** Investment wrappers of each tax jurisdiction (Epic E55): only these are offered for its accounts. */
const INVESTMENT_KINDS: Record<'FR' | 'UK', readonly AccountKind[]> = {
    FR: ['CTO', 'PEA', 'AV', 'PER'],
    UK: ['GIA', 'ISA', 'LISA', 'SIPP'],
};
/** Regulated, tax-free savings exist only in France (Livret A, LDDS, LEP…); elsewhere a savings account is taxed. */
const SAVINGS_KINDS: Record<'FR' | 'UK', readonly AccountKind[]> = {
    FR: ['CASH', 'LIVRET', 'SAVINGS'],
    UK: ['CASH', 'SAVINGS'],
};

/** The kinds offered when creating an account under a jurisdiction (France when none is chosen yet). */
export function accountKindsFor(jurisdiction: 'FR' | 'UK' | null | undefined): AccountKind[] {
    const country = jurisdiction ?? 'FR';
    return [...INVESTMENT_KINDS[country], 'CRYPTO', ...SAVINGS_KINDS[country], 'OTHER'];
}

/** The cash kinds a checking or savings account can be switched between under a jurisdiction. */
export function cashKindsFor(jurisdiction: 'FR' | 'UK' | null | undefined): AccountKind[] {
    return [...SAVINGS_KINDS[jurisdiction ?? 'FR']];
}

/** Wrappers an investment account can be switched to under a jurisdiction. */
export function investmentWrappersFor(jurisdiction: 'FR' | 'UK' | null | undefined): WrapperType[] {
    return INVESTMENT_KINDS[jurisdiction ?? 'FR'].map(kind => FIELDS[kind].wrapperType);
}

const FIELDS: Record<AccountKind, { type: AccountType; wrapperType: WrapperType }> = {
    CTO: { type: 'investment', wrapperType: 'CTO' },
    PEA: { type: 'investment', wrapperType: 'PEA' },
    AV: { type: 'investment', wrapperType: 'ASSURANCE_VIE' },
    PER: { type: 'investment', wrapperType: 'PER' },
    GIA: { type: 'investment', wrapperType: 'GIA' },
    ISA: { type: 'investment', wrapperType: 'ISA' },
    LISA: { type: 'investment', wrapperType: 'LISA' },
    SIPP: { type: 'investment', wrapperType: 'SIPP' },
    CRYPTO: { type: 'crypto_spot', wrapperType: 'OTHER' },
    // A checking account takes bank operations; a savings account its operations or its balance (Epic E52)
    CASH: { type: 'checking', wrapperType: 'OTHER' },
    // A regulated livret (Livret A, LDDS, LEP, livret jeune) is tax-free; any other savings account is taxed (E55)
    LIVRET: { type: 'savings', wrapperType: 'LIVRET' },
    SAVINGS: { type: 'savings', wrapperType: 'OTHER' },
    OTHER: { type: 'other', wrapperType: 'OTHER' },
};

export function accountKindToFields(kind: AccountKind): { type: AccountType; wrapperType: WrapperType } {
    return { ...FIELDS[kind] };
}

/** The kind an existing account falls under (demo and older accounts carry more types and wrappers). */
export function fieldsToAccountKind(type?: AccountType, wrapperType?: WrapperType): AccountKind {
    if (wrapperType === 'PEA' || wrapperType === 'PEA_PME') return 'PEA';
    if (wrapperType === 'ASSURANCE_VIE') return 'AV';
    if (wrapperType === 'PER') return 'PER';
    if (wrapperType === 'GIA' || wrapperType === 'ISA' || wrapperType === 'LISA' || wrapperType === 'SIPP') return wrapperType;
    if (type === 'crypto_spot' || type === 'crypto_earn' || type === 'crypto_futures') return 'CRYPTO';
    if (wrapperType === 'LIVRET') return 'LIVRET';
    if (type === 'savings') return 'SAVINGS';
    if (type === 'checking') return 'CASH';
    if (type === 'other') return 'OTHER';
    if (type === 'investment' || wrapperType === 'CTO') return 'CTO';
    return 'OTHER';
}

/** How a broker names a tax wrapper, the most precise first (a Lifetime ISA is an ISA too). */
const WRAPPER_NAMES: ReadonlyArray<readonly [RegExp, WrapperType]> = [
    [/\bLISA\b/, 'LISA'],
    [/\blifetime isa\b/i, 'LISA'],
    [/\bSIPP\b/, 'SIPP'],
    [/\bISA\b/, 'ISA'],
    [/\bGIA\b/, 'GIA'],
    [/\bgeneral investment account\b/i, 'GIA'],
    [/\bPEA PME\b/, 'PEA_PME'],
    [/\bPEA\b/, 'PEA'],
];

/**
 * The tax wrapper named in a broker's own words (account type or name), if any. Acronyms count in capitals only, "Isa"
 * and "Lisa" being first names, unless the whole text is a lowercase code ("stocks_isa").
 */
export function wrapperNamed(text: string | null | undefined): WrapperType | undefined {
    if (!text) return undefined;
    const words = (text === text.toLowerCase() ? text.toUpperCase() : text).replace(/[_-]+/g, ' ');
    return WRAPPER_NAMES.find(([name]) => name.test(words))?.[1];
}
