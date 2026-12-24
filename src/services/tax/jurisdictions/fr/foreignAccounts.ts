/**
 * Accounts and contracts held abroad by a French tax resident (Epic E55 — TGLA-360): form 3916 / 3916-bis, one return for
 * each account, every year it is opened, held, used or closed, even without any operation (CGI, art. 1649 A, 1649 AA and
 * 1649 bis C; BOI-CF-CPF-30-20, BOI-RPPM-PVBMC-30-30 § 70). What is not known is said to be completed, never guessed;
 * what the app knows about an institution (TGLA-392) is proposed, and said to be.
 */
import type { Account, Institute } from '../../../../types/types.backend';
import { DIRECTORY_VERIFIED_AT, hasFrenchBranch, heldKindOf, knownCompanyOf, startsWithName } from '../../../../config/institutionDirectory';
import { INSTITUTION_COUNTRIES } from '../../../../constants/institutionCountries';
import { TO_COMPLETE_KEY, type FormBox, type FormSheet } from '../../engine/report';
import { dayOf, type TaxComputationInput } from '../../engine/transactions';
import { FR_FORM_URLS } from './formLinks';

export interface ForeignAccountReturns {
    /** One row for each account; absent when none is held abroad */
    sheet?: FormSheet;
    /** What to tick on the income return, by concept of the registry */
    ticks: Array<'foreign_contracts' | 'foreign_accounts'>;
    /** Accounts without an opening date, or without what the form asks about the institution */
    incomplete: string[];
}

type HoldingKind = 'bank' | 'digital_assets' | 'insurance';

/**
 * Platforms the form names by a code (frame 4.2, list of the 2025 and 2026 forms); the others are described in full.
 * After the official name, the names the same platform goes by.
 */
const LISTED_PLATFORMS: ReadonlyArray<readonly [code: string, name: string, ...otherNames: string[]]> = [
    ['001', 'BINANCE'], ['002', 'BITFINEX'], ['003', 'BITFLYER'], ['004', 'BITHUMB'], ['005', 'BITPANDA'], ['006', 'BITSTAMP'],
    ['007', 'BITTREX'], ['008', 'BYBIT'], ['009', 'COINBASE EXCHANGE', 'COINBASE'], ['010', 'COINCECK', 'COINCHECK'], ['011', 'COINONE'],
    ['012', 'CRYPTO.COM'], ['013', 'ETORO'], ['014', 'FORIS DAX MT', 'FORIS DAX'], ['015', 'FTX'], ['016', 'GATE.IO', 'GATE'],
    ['017', 'GEMINI'], ['018', 'HUOBI GLOBAL', 'HUOBI', 'HTX'], ['019', 'KORBIT'], ['020', 'KRAKEN'], ['021', 'KUCOIN'], ['022', 'LBANK'],
    ['023', 'LITEBIT'], ['024', 'MEXC'], ['025', 'OKX', 'OKEX'], ['026', 'PHEMEX'], ['027', 'POLONIEX'],
    ['028', 'SWISSBORG SOLUTION', 'SWISSBORG'], ['029', 'TRADE REPUBLIC'], ['030', 'XT.COM'],
];

/** The platform's code and official name, when the institution's name is one of its names or starts with it. */
function listedPlatform(institution: Institute): string | undefined {
    const listed = LISTED_PLATFORMS.find(([, ...names]) => startsWithName(institution.name, names));
    return listed && `${listed[0]} ${listed[1]}`;
}

function kindOf(account: Account, institution: Institute): HoldingKind {
    if (account.wrapperType === 'ASSURANCE_VIE') return 'insurance';
    return heldKindOf(account, institution) === 'digital_assets' ? 'digital_assets' : 'bank';
}

/** The institution as the form describes it for this account: what the user wrote, else what the app knows. */
function describe(account: Account, institution: Institute): { described: Institute; proposed: boolean } {
    const known = account.wrapperType === 'ASSURANCE_VIE' ? undefined : knownCompanyOf(institution, heldKindOf(account, institution));
    if (!known) return { described: institution, proposed: false };
    const { legalName, address, website } = institution;
    return {
        described: { ...institution, country: known.country, legalName: legalName || known.legalName, address: address || known.address, website: website || known.website },
        proposed: known.country !== institution.country || !legalName || !address,
    };
}

/** Whether an institution's country is known, from the user or from the only companies its accounts can be with. */
export function isCountryKnown(institution: Institute, accounts: readonly Account[]): boolean {
    return Boolean(institution.country) || accounts.filter(({ instituteId }) => instituteId === institution.id).every(account => describe(account, institution).described.country);
}

/**
 * Whether the account existed during the year. The duty covers accounts held with someone established abroad: a wallet
 * whose keys the holder keeps is held with nobody.
 */
function isDeclared(account: Account, institution: Institute, taxYear: string, usedInYear: ReadonlySet<string>): boolean {
    if (!institution.country || institution.country === 'FR' || institution.type === 'wallet') return false;
    if (account.openedAt && account.openedAt.slice(0, 4) > taxYear) return false;
    if (account.closedAt) return account.closedAt.slice(0, 4) >= taxYear;
    return account.isActive || usedInYear.has(account.id);
}

type Answer = Pick<FormBox, 'text' | 'textKey' | 'textParams'>;

const choice = (key: string, textParams?: Record<string, string>): Answer => ({ textKey: `tax:report.foreign.${key}`, ...(textParams ? { textParams } : {}) });
const TO_COMPLETE: Answer = { textKey: TO_COMPLETE_KEY };
const written = (text: string | undefined): Answer => (text?.trim() ? { text: text.trim() } : TO_COMPLETE);
const box = (frame: string, label: string, answer: Answer): FormBox => ({
    boxId: frame, labelKey: `tax:report.boxes.3916.${label}`, amount: 0, kind: 'text', confidence: 'determined', steps: [], ...answer,
});

function countryOf({ country = 'OTHER' }: Institute): Answer {
    if (country === 'OTHER') return TO_COMPLETE;
    return (INSTITUTION_COUNTRIES as readonly string[]).includes(country) ? { textKey: `transactions:importWizard.context.countries.${country}` } : { text: country };
}

function boxesOf(account: Account, institution: Institute, kind: HoldingKind, taxYear: string, firstUse: string | undefined): FormBox[] {
    const organisation = written(institution.legalName || institution.name);
    const address = written(institution.address);
    const country = countryOf(institution);
    // The whole number is on a statement: only its last characters are kept, to recognise the account
    const number = account.numberEnding ? choice('numberEnding', { ending: account.numberEnding }) : choice('numberToCopy');
    const nature = box('2', 'nature', choice(`kinds.${kind}`));
    if (kind === 'insurance') {
        return [
            nature, box('7', 'contract', written(account.name)), box('7', 'contractReference', number), box('7', 'insurer', organisation), box('7', 'insurerAddress', address),
            box('7', 'country', country), box('7', 'coverStart', written(account.openedAt?.slice(0, 10))), box('7', 'coverMonths', TO_COMPLETE), box('7', 'premiums', TO_COMPLETE),
            box('7', 'surrenderValue', TO_COMPLETE),
        ];
    }
    const frame = kind === 'bank' ? '3.1' : '4.1';
    // Without its opening date, the first operation known says when it was opened at the latest
    const opened = account.openedAt || !firstUse ? written(account.openedAt?.slice(0, 10)) : choice('openedBefore', { date: firstUse });
    const dates = [
        box(frame, 'opened', opened),
        ...(account.closedAt?.startsWith(taxYear) ? [box(frame, 'closed', written(account.closedAt.slice(0, 10)))] : []),
    ];
    if (kind === 'bank') {
        const features = account.type === 'checking' ? 'current' : account.type === 'savings' ? 'savings' : 'other';
        return [nature, box(frame, 'number', number), box(frame, 'features', choice(`features.${features}`)), ...dates, box(frame, 'organisation', organisation), box(frame, 'address', address), box(frame, 'country', country)];
    }
    const listed = listedPlatform(institution);
    return [
        nature, box(frame, 'numberOrEmail', number), ...dates,
        ...(listed
            ? [box('4.2', 'listedPlatform', { text: listed })]
            : [box('4.2', 'platform', organisation), box('4.2', 'platformAddress', address), box('4.2', 'country', country), box('4.2', 'website', written(institution.website))]),
    ];
}

/** The returns to file for a year, from the accounts and the institutions that hold them. */
export function foreignAccountReturns(input: Pick<TaxComputationInput, 'accounts' | 'institutes' | 'transactions'>, taxYear: string): ForeignAccountReturns {
    const usedInYear = new Set<string>();
    const firstUse = new Map<string, string>();
    for (const { accountId, transactionDate } of input.transactions) {
        const day = dayOf(transactionDate);
        if (day.startsWith(taxYear)) usedInYear.add(accountId);
        if (day < (firstUse.get(accountId) ?? '9999')) firstUse.set(accountId, day);
    }
    const holdings = input.institutes.flatMap(institution => input.accounts
        .filter(account => account.instituteId === institution.id)
        .map(account => ({ account, ...describe(account, institution) }))
        .filter(({ account, described }) => isDeclared(account, described, taxYear, usedInYear))
        .map(({ account, described, proposed }) => ({ account, institution: described, proposed, kind: kindOf(account, institution), title: `${institution.name} · ${account.name}` })));
    if (holdings.length === 0) return { ticks: [], incomplete: [] };
    /** What the settings can hold, and do not: a platform of the official list needs nothing but its code */
    const isIncomplete = ({ account, institution, kind }: typeof holdings[number]): boolean => {
        if (!account.openedAt) return true;
        if (kind !== 'digital_assets') return !institution.address;
        return !listedPlatform(institution) && !(institution.address && institution.website);
    };
    // A platform of the official list needs nothing but its code: nothing about it is proposed
    const proposed = holdings.filter(holding => holding.proposed && !(holding.kind === 'digital_assets' && listedPlatform(holding.institution))).map(({ institution }) => institution.name);
    return {
        sheet: {
            formId: '3916',
            officialUrl: FR_FORM_URLS['3916'],
            boxes: [],
            notes: [{ key: 'frForeignPerAccount' }, { key: 'frForeignToState' }, ...(proposed.length > 0 ? [{ key: 'frForeignProposed', params: { names: [...new Set(proposed)].join(', '), date: DIRECTORY_VERIFIED_AT } }] : []), ...(holdings.some(({ institution, kind }) => kind === 'bank' && hasFrenchBranch(institution)) ? [{ key: 'frForeignBranch' }] : []), ...(input.institutes.some(institution => institution.type === 'wallet') ? [{ key: 'frForeignWallets' }] : [])],
            rows: holdings.map(({ account, institution, kind, title }) => ({ key: account.id, title, boxes: boxesOf(account, institution, kind, taxYear, firstUse.get(account.id)) })),
        },
        ticks: [
            ...(holdings.some(holding => holding.kind === 'insurance') ? ['foreign_contracts' as const] : []),
            ...(holdings.some(holding => holding.kind !== 'insurance') ? ['foreign_accounts' as const] : []),
        ],
        incomplete: holdings.filter(isIncomplete).map(holding => holding.title),
    };
}
