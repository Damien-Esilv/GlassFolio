/**
 * What someone leaves when they die (Epic E60 — TGLA-430): what they own, their family, what they decided and what they
 * gave already. A file is about one person, or two who share their life: either can be the one who dies. Neutral types
 * and pure functions; who inherits and what is taxed are in each country's module.
 */
import { HOUSEHOLD_STATUSES, isUnion, type HouseholdStatus } from '../household/household';
import type { AccountKind } from '../../../constants/accountKinds';
import type { WrapperType } from '../../../types/types.backend';
import type { JurisdictionId } from '../jurisdictions/types';

/** The two people a file can be about */
export type EstateSide = 'main' | 'partner';
/** Whose something is: one of them, or half each */
export type EstateOwner = EstateSide | 'both';
/** Among the people who receive: the one who shares the life of the person who dies */
export const PARTNER = 'partner';

export type EstateUnion = HouseholdStatus | 'cohabiting';
export const ESTATE_UNIONS: readonly EstateUnion[] = [...HOUSEHOLD_STATUSES, 'cohabiting'];
/** Married, or in a civil partnership */
export const isUnited = (union: EstateUnion): boolean => union !== 'cohabiting' && isUnion(union);
/** There is someone who shares their life */
export const isCouple = (union: EstateUnion): boolean => union === 'cohabiting' || isUnited(union);

/** What marriage makes of what they own: what is earned is shared, each keeps theirs (also when absent), or everything is of both */
export const ESTATE_REGIMES = ['community', 'separation', 'universal'] as const;
export type EstateRegime = typeof ESTATE_REGIMES[number];

/** `tax_free`: an account whose gains pay no income tax (a PEA, an ISA); `farmland`: land someone farms, or shares of a group that owns it */
export const ESTATE_ASSET_KINDS = ['home', 'property', 'savings', 'investments', 'tax_free', 'crypto', 'business', 'farmland', 'woodland', 'market_shares', 'movables', 'other'] as const;
export type EstateAssetKind = typeof ESTATE_ASSET_KINDS[number];
/** Money, or what is sold for money in a day */
export const LIQUID_KINDS: ReadonlySet<EstateAssetKind> = new Set<EstateAssetKind>(['savings', 'investments', 'crypto', 'tax_free']);

interface Owned {
    id: string;
    label: string;
    /** In whose name it is; the main person's when absent */
    holder?: EstateOwner;
    /** Whose it is when the couple's regime would say otherwise: something inherited, or bought before the wedding */
    owner?: EstateOwner;
}

export interface EstateAsset extends Owned {
    kind: EstateAssetKind;
    value: number;
    /** Part of the value it has gained since it was bought, when it has */
    gain?: number;
    /** The conditions for a lower tax are met, or signed: a business kept together, land on a long lease, woods managed for long (France) */
    committed?: boolean;
}

/** What is asked of a thing, where its kind makes it matter */
export type EstateAssetQuestion = 'gain' | 'committed';

export interface EstateDebt extends Owned {
    amount: number;
    /** An insurance repays it on the death */
    insured?: boolean;
    /** What it paid for, when it is one of the things above */
    assetId?: string;
}

/** `pension_account`: a plan held as an account of securities, which stays in the estate (France) */
export const ESTATE_CONTRACT_KINDS = ['life_insurance', 'pension', 'pension_account'] as const;
export type EstateContractKind = typeof ESTATE_CONTRACT_KINDS[number];

/** Money paid to the people it names, outside the estate */
export interface EstateContract {
    id: string;
    kind: EstateContractKind;
    label: string;
    value: number;
    holder?: EstateSide;
    /** Everything paid in, and the part paid after the age where the rules change */
    contributions?: number;
    lateContributions?: number;
    /** The partner, then the children in equal parts, when absent */
    beneficiaries?: ReadonlyArray<{ personId: string; share: number }>;
    /** The partner only has the use of their part: the rest of it is the children's (France) */
    split?: boolean;
}

export const ESTATE_RELATIONS = ['child', 'grandchild', 'great_grandchild', 'parent', 'grandparent', 'sibling', 'niece_nephew', 'relative', 'friend', 'charity'] as const;
export type EstateRelation = typeof ESTATE_RELATIONS[number];

export interface EstatePerson {
    id: string;
    name: string;
    relation: EstateRelation;
    /** Whose relative: a child of both, or of one of them; the main person's when absent */
    of?: EstateOwner;
    /** YYYY-MM-DD */
    birthDate?: string;
    /** A disability keeps them from working normally */
    disabled?: boolean;
    /** Died before: their own children can inherit in their place */
    deceased?: boolean;
    /** The child, or the brother or sister, whose child they are */
    parentId?: string;
    /** A child under age who does not live in the main home */
    livesElsewhere?: boolean;
    /** A brother or sister who pays nothing: they lived together long enough, and are alone */
    spared?: boolean;
}

export interface EstateGift {
    id: string;
    from?: EstateSide;
    personId: string;
    /** YYYY-MM-DD */
    date: string;
    amount: number;
    /** Made under the exemption for family gifts of money (France) */
    familyCash?: boolean;
    /** On top of their share, not an advance on it */
    extra?: boolean;
}

/**
 * What the partner is left: what the law says, the use of everything, a quarter, both, everything the law allows, or
 * nothing.
 */
export const PARTNER_CHOICES = ['law', 'usufruct', 'quarter', 'quarter_and_usufruct', 'everything', 'nothing'] as const;
export type PartnerChoice = typeof PARTNER_CHOICES[number];

/** Something a will leaves to someone: a thing, an amount, or a part of the estate */
export interface EstateLegacy {
    id: string;
    personId: string;
    assetId?: string;
    amount?: number;
    share?: number;
}

export interface EstateWishes {
    partner?: PartnerChoice;
    legacies?: readonly EstateLegacy[];
}

/** Parts of the thresholds someone did not use, which their spouse can add to their own (United Kingdom) */
export interface UnusedBands {
    threshold: number;
    home: number;
}

export interface EstateMember {
    name?: string;
    birthDate?: string;
    disabled?: boolean;
}

/** What a solution takes: an evening alone, a meeting or two with a professional, a structure to create and keep up. */
export const ESTATE_EFFORTS = ['alone', 'professional', 'structure'] as const;
export type EstateEffort = (typeof ESTATE_EFFORTS)[number];

/** What it means giving in one's lifetime: nothing, a thing whose use is kept, something for good. */
export const ESTATE_GIVINGS = ['nothing', 'keep_use', 'for_good'] as const;
export type EstateGiving = (typeof ESTATE_GIVINGS)[number];

/** What a couple puts first: the least tax on both deaths, or what the partner has after the first one. */
export const ESTATE_PRIORITIES = ['tax', 'partner'] as const;
export type EstatePriority = (typeof ESTATE_PRIORITIES)[number];

/** What someone is ready to do to pay less, or to leave more; a plan needs the first two. */
export interface EstateAims {
    effort?: EstateEffort;
    giving?: EstateGiving;
    /** Savings they keep, whatever happens */
    keep?: number;
    first?: EstatePriority;
}

export interface EstateFile {
    jurisdiction: JurisdictionId;
    /** The day of the death, when it is not today: one that happened, or one to come */
    day?: string;
    /** Part of the country whose law applies, when it has several */
    region?: string;
    main: EstateMember;
    partner?: EstateMember;
    union: EstateUnion;
    regime?: EstateRegime;
    people: readonly EstatePerson[];
    assets: readonly EstateAsset[];
    debts: readonly EstateDebt[];
    contracts: readonly EstateContract[];
    gifts: readonly EstateGift[];
    wishes: Partial<Record<EstateSide, EstateWishes>>;
    /** Left by the late spouse of someone widowed */
    unusedBands?: UnusedBands;
    aims?: EstateAims;
    /** Gains the former steps of a plan have had taxed that year: never of a saved file */
    gainsTaxed?: Partial<Record<EstateSide, number>>;
}

// ---- The file seen from the one who dies ----

/** What the one who dies owns of something, and what is their partner's already */
export type Held<T> = T & { part: number; partnerPart: number };

/** `step`: a relative of the partner only */
export type FamilyMember = EstatePerson & { step: boolean };

export interface EstateView {
    /** The day of the death */
    day: string;
    region?: string;
    union: EstateUnion;
    birthDate?: string;
    partner: EstateMember | null;
    people: readonly FamilyMember[];
    assets: ReadonlyArray<Held<EstateAsset>>;
    debts: ReadonlyArray<Held<EstateDebt>>;
    contracts: readonly EstateContract[];
    gifts: readonly EstateGift[];
    wishes: EstateWishes;
    unusedBands?: UnusedBands;
}

export const otherSide = (side: EstateSide): EstateSide => (side === 'main' ? 'partner' : 'main');
const partOf = (owner: EstateOwner, side: EstateSide): number => (owner === 'both' ? 0.5 : owner === side ? 1 : 0);

/** Whose something is, with what the couple's regime makes of it. Without a partner, everything on the list is the main person's. */
export function ownerOf({ holder = 'main', owner }: Pick<Owned, 'holder' | 'owner'>, { partner, union, regime }: Pick<EstateFile, 'partner' | 'union' | 'regime'>): EstateOwner {
    if (!partner) return 'main';
    if (union === 'married' && regime === 'universal') return 'both';
    return owner ?? (union === 'married' && regime === 'community' ? 'both' : holder);
}

/** Something with whose it is, said only when the couple's regime would say otherwise. */
export function ownedBy<T extends Pick<Owned, 'holder' | 'owner'>>({ owner: _owner, ...rest }: T, owner: EstateOwner, file: Pick<EstateFile, 'partner' | 'union' | 'regime'>): T {
    return (owner === ownerOf(rest, file) ? rest : { ...rest, owner }) as T;
}

/** Which part of something is one of them's */
export const shareOf = (item: Pick<Owned, 'holder' | 'owner'>, file: EstateFile, side: EstateSide): number => partOf(ownerOf(item, file), side);

export interface EstateWealth {
    assets: number;
    contracts: number;
    debts: number;
    net: number;
}

/** What is owned, what contracts hold and what is owed: everyone's, or the part of one of the couple. */
export function wealthOf(file: EstateFile, side?: EstateSide): EstateWealth {
    const part = (item: Pick<Owned, 'holder' | 'owner'>): number => (side ? shareOf(item, file, side) : 1);
    const total = (amounts: readonly number[]): number => amounts.reduce((sum, amount) => sum + amount, 0);
    const assets = total(file.assets.map(asset => asset.value * part(asset)));
    const contracts = total(file.contracts.map(({ value, holder = 'main' }) => value * (side ? partOf(file.partner ? holder : 'main', side) : 1)));
    const debts = total(file.debts.map(debt => debt.amount * part(debt)));
    return { assets, contracts, debts, net: assets + contracts - debts };
}

/** Whose relative someone is: a grandchild, a niece or a nephew is their parent's */
function originOf(person: EstatePerson, people: readonly EstatePerson[], above = 0): EstateOwner {
    const parent = above < 2 && person.parentId ? people.find(({ id }) => id === person.parentId) : undefined;
    return parent ? originOf(parent, people, above + 1) : person.of ?? 'main';
}

/** The file from the side of the one who dies. */
export function viewOf(file: EstateFile, side: EstateSide, day: string): EstateView {
    // Everything the couple owns goes to the survivor without being inherited
    const universal = Boolean(file.partner) && file.union === 'married' && file.regime === 'universal';
    const held = <T extends Owned>(item: T): Held<T> => {
        const owner = ownerOf(item, file);
        return universal ? { ...item, part: 0, partnerPart: 1 } : { ...item, part: partOf(owner, side), partnerPart: partOf(owner, otherSide(side)) };
    };
    const { birthDate } = file[side] ?? {};
    return {
        day,
        ...(file.region ? { region: file.region } : {}),
        union: file.union,
        ...(birthDate ? { birthDate } : {}),
        partner: (side === 'main' ? file.partner : file.main) ?? null,
        people: file.people.map(person => ({ ...person, step: originOf(person, file.people) === otherSide(side) })),
        assets: file.assets.map(held),
        debts: file.debts.map(held),
        contracts: file.contracts.filter(({ holder = 'main' }) => !file.partner || holder === side),
        gifts: file.gifts.filter(({ from = 'main' }) => from === side),
        wishes: file.wishes[side] ?? {},
        ...(file.unusedBands && side === 'main' ? { unusedBands: file.unusedBands } : {}),
    };
}

// ---- What each country's module answers ----

/** A figure and what it is; what comes off is negative. */
export interface EstateLine {
    key: string;
    amount: number;
    params?: Readonly<Record<string, string | number>>;
}

export interface EstateNote {
    key: string;
    tone?: 'info' | 'warning';
    params?: Readonly<Record<string, string | number>>;
}

export interface HeirEstimate {
    /** A person of the file, or the partner */
    personId: string;
    /** What comes to them, at its real value: `estate:received.<key>` */
    received: readonly EstateLine[];
    /** How their tax is worked out: `estate:calc.<key>` */
    steps: readonly EstateLine[];
    /** Why they pay nothing: `estate:exempt.<key>` */
    exempt?: string;
    /** They take the place, and the allowance, of someone who died before (France) */
    standsIn?: true;
    total: number;
    tax: number;
}

export interface DeathEstimate {
    /** From what was owned to what is taxed: `estate:figures.<key>` */
    figures: readonly EstateLine[];
    heirs: readonly HeirEstimate[];
    /** What everyone receives together, and the tax on it */
    total: number;
    tax: number;
    /** `estate:notes.<key>` */
    notes: readonly EstateNote[];
    /** What becomes the partner's own: a part of each thing and debt, and money */
    survivor: { parts: Readonly<Record<string, number>>; cash: number };
    unusedBands?: UnusedBands;
    /** What children and grandchildren receive of the home, before the loan on it (United Kingdom) */
    homeToFamily?: number;
}

/** What to give the State's own calculator for a death, to check this page: nothing to compare when it only has an address. */
export interface OfficialCheck {
    url: string;
    /** It works out one heir at a time, and opens filled in: what is sent, and what it should say they pay */
    forms?: ReadonlyArray<{ personId: string; amount: number; fields: Readonly<Record<string, string>>; result: number }>;
    /** It asks one question after the other (`estate:official.answers.<key>`): what to say to « Did they…? », then the amount or the day; 0 or « no » to the others */
    answers?: ReadonlyArray<{ key: string; say?: 'yes' | 'no'; value?: number | string }>;
    /** The value it should find for the estate */
    result?: number;
}

/** What is asked only where the answer changes something */
export type EstateQuestion = 'disabled' | 'livesElsewhere' | 'spared' | 'familyCash' | 'extra' | 'contributions' | 'split' | 'spouseLegacy' | 'unusedBands';

export interface PartnerOption {
    id: PartnerChoice;
    /** Only a will, or a deed between spouses, can leave this */
    needsDeed: boolean;
}

/** Someone who can still act: one of the couple, or the only one */
export interface EstateGiver {
    side: EstateSide;
    view: EstateView;
    /** Who would inherit from them without their partner, and pay for it, with their part of it */
    heirs: ReadonlyArray<{ personId: string; part: number }>;
    /** Money that is theirs, then what they invested too; loans that nothing secures are taken off */
    savings: number;
    liquid: number;
    /** What they invested, with the gain in it: what their country gives first comes first */
    invested: ReadonlyArray<Pick<EstateAsset, 'kind' | 'value'> & { gain: number }>;
}

export interface EstateLeverContext {
    file: EstateFile;
    /** The day it is done */
    day: string;
    /** Both of a couple, the one who dies first first */
    givers: readonly EstateGiver[];
    /** The deaths without it: that day, or in a plan once the steps before it count */
    deaths: EstateEstimate;
    /** The same deaths, this long after that day at least */
    deathsIn(after: EstateLever['after']): EstateEstimate;
    /** Tax of every death with another file, or on another day */
    taxOf(file: EstateFile, day?: string): number;
    /** What the partner would have after the first death with another file */
    keptOf(file: EstateFile): number;
}

/** What one person receives now */
export interface EstateGiven {
    personId: string;
    amount: number;
}

export type EstateTopic = 'gifts' | 'property' | 'investments' | 'contracts' | 'partner' | 'family' | 'charity' | 'business';

/** Something the law allows to pay less or leave more, for anyone: `estate:savings.items.<id>`. */
export interface EstateWay {
    id: string;
    topic: EstateTopic;
    effort: EstateEffort;
    giving: EstateGiving;
    /** Figures of the law its texts mention */
    params?: Readonly<Record<string, string | number>>;
    /** Only open for a while; `pending`: voted, not published yet */
    period?: { start: string; end?: string; pending?: true };
    /** Can still be chosen once the death has happened */
    afterDeath?: true;
    /** The things and the contracts it is about; it does not depend on them when absent */
    kinds?: ReadonlyArray<EstateAssetKind | EstateContractKind>;
    legalRef: string;
    officialUrl: string;
}

/** What becomes of a kind of thing, or of contract, at a death: `estate:kinds.<country>.<kind>`. */
export interface EstateKindRule {
    /** Figures of the law its texts mention */
    params?: Readonly<Record<string, string | number>>;
    legalRef: string;
    officialUrl: string;
}

/** Open on this day, by a law that is in force. */
export const isInForce = ({ period }: Pick<EstateWay, 'period'>, day: string): boolean => !period || (!period.pending && period.start <= day && (!period.end || day <= period.end));

/** One of these ways worked out for a file, and the file as it would be then. */
export interface EstateLever {
    id: string;
    /** The things, or the people, it is about when there can be several */
    about?: readonly string[];
    /** Figures of the file for the sentence that is only about it: `here`, unless `say` names another one */
    here?: Readonly<Record<string, string | number>>;
    say?: string;
    given?: readonly EstateGiven[];
    /** Who of the couple gives it, or pays it in */
    from?: readonly EstateSide[];
    /** What the partner would be left */
    choice?: PartnerChoice;
    /** Levers that decide the same thing: a plan only takes one of them */
    decides?: 'partnerShare';
    /** How long they must live for it to count; at once when absent */
    after?: { count: number; unit: 'months' | 'years' };
    /** Duties to pay when it is done */
    cost?: number;
    /** What the deed costs, about */
    fees?: number;
    /** What goes to someone else than the family */
    away?: number;
    /** Tax on gains that nobody will pay: said beside the saving, never counted in it */
    avoids?: number;
    /** The most it can save: what it depends on is not known */
    upTo?: boolean;
    /** Only explained, and about what is kept until the death: a plan says it of what its steps leave */
    whileKept?: true;
    /** Worth saying even when it saves nothing: the partner is better off */
    protects?: boolean;
    /** With the gifts made on the day of the comparison; absent when it can only be explained */
    file?: EstateFile;
}

/** A day when what can be done changes, or what a death would cost: `tax:reminders.items.<key>`. */
export interface EstateDate {
    key: string;
    /** The first day it is so */
    day: string;
    /** The ways it opens, or ends the day before when it `closes`: what they save on each side of it says what it is worth */
    ways?: readonly string[];
    closes?: true;
    /** Known already, because it comes back every year or was said when it began: only its last weeks are worth a word */
    lastWeeks?: true;
    /** The tax of a death changes that day too, without anything being done */
    itself?: true;
    /** Who receives */
    personId?: string;
    /** What the law lets them be given from then on, or what is concerned, whatever there is to give */
    amount?: number;
    /** What is lost of a way worked out on its last day, when it goes on for less; everything it saves otherwise */
    lost?(way: { saved: number; given: number; cost: number }, amount: number): number;
    /** Figures of the law, and days, its texts mention */
    params?: Readonly<Record<string, string | number>>;
    officialUrl: string;
}

/** Something the family has to do after a death: `estate:after.items.<id>`. */
export interface EstateTask {
    id: string;
    /** The last day for it, when the law counts it from the death */
    by?: string;
    params?: Readonly<Record<string, string | number>>;
    /** Absent for a step no single law sets */
    legalRef?: string;
    officialUrl: string;
}

/** A country's law on what someone leaves. */
export interface EstateSpec {
    /** The one that applies without a contract first; none where marriage changes nothing */
    regimes: readonly EstateRegime[];
    assetKinds: readonly EstateAssetKind[];
    assetQuestions: Readonly<Partial<Record<EstateAssetKind, EstateAssetQuestion>>>;
    /** Which investments someone gives first: the lowest */
    givenFirst(asset: EstateAsset): number;
    /** Accounts that are something else there than savings, coins or investments */
    accountAssets: Readonly<Partial<Record<AccountKind, EstateAssetKind>>>;
    contractKinds: readonly EstateContractKind[];
    /** What the law makes of each of them on a day; nothing where its figures are not known */
    kinds(day: string): Readonly<Partial<Record<EstateAssetKind | EstateContractKind, EstateKindRule>>>;
    /** Accounts that are contracts there, by tax wrapper */
    contractAccounts: Readonly<Partial<Record<WrapperType, EstateContractKind>>>;
    /** What a vehicle, a watch or a painting is */
    objects: EstateAssetKind;
    questions: readonly EstateQuestion[];
    /** Words of its law a beginner needs: `estate:learn.words.<word>` */
    words: readonly string[];
    /** Figures the questions mention, from the registry: years and ages, and how long a gift counts */
    questionParams(day: string): Readonly<Record<string, number> & { giftYears: number }>;
    /** Age from which what is paid into life insurance follows other rules */
    lateAge?(day: string): number;
    /** What can be left to the partner, what happens when nothing is decided first */
    partnerChoices(view: EstateView): readonly PartnerOption[];
    estimate(view: EstateView): DeathEstimate;
    /** Everything the law allows on a day, from what anyone does alone to what takes a structure */
    ways(day: string): readonly EstateWay[];
    /** Those that fit the file; compareSavings keeps the ones that change something */
    levers(context: EstateLeverContext): readonly EstateLever[];
    /** What time changes for someone who can still act, seen on a day: past days are in it, and what turns out to change nothing */
    dates(view: EstateView): readonly EstateDate[];
    /** What to do after the death, in order */
    tasks(view: EstateView, estimate: DeathEstimate): readonly EstateTask[];
    /** What the State's own calculator takes, and should find */
    official(view: EstateView, estimate: DeathEstimate): OfficialCheck;
}

// ---- Both deaths of a couple ----

export interface EstateEstimate {
    first: DeathEstimate;
    /** The death of the survivor, the same day: with what is theirs, and what they received outright */
    second?: DeathEstimate;
}

/** The survivor's own file, once the first one has been shared out. */
function survivorView(file: EstateFile, side: EstateSide, day: string, first: DeathEstimate): EstateView {
    const survivor = otherSide(side);
    const view = viewOf(file, survivor, day);
    // Seen from the survivor, what the first one owned is the « partner's » part
    const kept = <T extends Owned>(item: Held<T>): Held<T> => ({ ...item, part: Math.min(1, item.part + item.partnerPart * (first.survivor.parts[item.id] ?? 0)), partnerPart: 0 });
    const universal = file.union === 'married' && file.regime === 'universal';
    const all = <T extends Owned>(item: Held<T>): Held<T> => ({ ...item, part: 1, partnerPart: 0 });
    const { cash } = first.survivor;
    return {
        ...view,
        union: isUnited(file.union) ? 'widowed' : 'single',
        partner: null,
        assets: [...view.assets.map(universal ? all : kept), ...(cash > 0 ? [{ id: 'received', kind: 'savings' as const, label: '', value: cash, part: 1, partnerPart: 0 }] : [])],
        debts: [...view.debts.map(universal ? all : kept), ...(cash < 0 ? [{ id: 'firstDeath', label: '', amount: -cash, part: 1, partnerPart: 0 }] : [])],
        ...(first.unusedBands ? { unusedBands: first.unusedBands } : {}),
    };
}

/** What happens when `side` dies on `day`, then when their partner does. */
export function estimateEstate(spec: EstateSpec, file: EstateFile, side: EstateSide, day: string): EstateEstimate {
    const first = spec.estimate(viewOf(file, side, day));
    if (!file.partner) return { first };
    const second = spec.estimate(survivorView(file, side, day, first));
    // The use of things ends with the one who had it: nothing is left of it, and nothing is taxed
    const used = first.heirs.some(({ personId, received }) => personId === PARTNER && received.some(({ key }) => key === 'usufruct' || key === 'insuranceUse'));
    return { first, second: used ? { ...second, notes: [...second.notes, { key: 'usufructEnds' }] } : second };
}

/** Tax of both deaths together. */
export const totalTax = ({ first, second }: EstateEstimate): number => first.tax + (second?.tax ?? 0);
