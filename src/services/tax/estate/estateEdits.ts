/**
 * A change to a file as the assistant describes it (Epic E60 — TGLA-436): only what is given changes, an empty text
 * takes a fact away, and people and things go by their id or by what they are called. Someone, or something, the file
 * does not know is refused rather than left out. Pure functions.
 */
import { normalizeText } from '../../cashflow/text';
import { getJurisdiction } from '../jurisdictions';
import {
    ownedBy, PARTNER, viewOf,
    type EstateAims, type EstateAsset, type EstateContract, type EstateDebt, type EstateFile, type EstateGift, type EstateLegacy, type EstateMember, type EstateOwner, type EstatePerson, type EstateRegime, type EstateSide,
    type EstateUnion, type PartnerChoice, type UnusedBands,
} from './estate';
import { consistentEstate, putBack, withLine } from './estateChanges';
import { addUp, type EstateError } from './estateSchema';
import { estateDay, type EstateCase } from './estateService';
import { PARENTS } from './family';
import { newLineId } from './relatives';

/** A line to correct (`id`), to take out (`remove`), or to add */
export type LineEdit<T> = Partial<Omit<T, 'id'>> & { id?: string; remove?: boolean };

export interface EstateEdits {
    day?: string;
    region?: string;
    union?: EstateUnion;
    regime?: EstateRegime;
    main?: EstateMember;
    partner?: EstateMember;
    unusedBands?: Partial<UnusedBands>;
    people?: ReadonlyArray<LineEdit<EstatePerson>>;
    assets?: ReadonlyArray<LineEdit<EstateAsset>>;
    debts?: ReadonlyArray<LineEdit<EstateDebt>>;
    contracts?: ReadonlyArray<LineEdit<EstateContract>>;
    /** What the one who dies gave already, and what they decided */
    gifts?: ReadonlyArray<LineEdit<EstateGift>>;
    legacies?: ReadonlyArray<LineEdit<EstateLegacy>>;
    leftToPartner?: PartnerChoice;
    /** What they are ready to do */
    aims?: EstateAims;
}

/** `at`: the line, or the fact, that is wrong, as it was named */
export type EditedEstate = { success: true; file: EstateFile } | { success: false; error: EstateError | 'not_found'; at?: string };

class Refused extends Error {
    constructor(readonly reason: EstateError | 'not_found', readonly at?: string) {
        super(reason);
    }
}

/** Without what was emptied: a fact that is not there is one nobody knows. */
const said = <T extends object>(facts: T): T => Object.fromEntries(Object.entries(facts).filter(([, value]) => value !== undefined && value !== null && value !== '' && value !== false)) as T;

interface Named { id: string; name: string }
const known = (id: string, name: string | undefined): Named => ({ id, name: normalizeText(name) });

/** By its id, or by its name when only one has it. */
function idOf(all: readonly Named[], asked: string | undefined, missing: 'missing_person' | 'missing_asset', at = asked): string {
    const name = normalizeText(asked);
    const byId = all.filter(({ id }) => id === asked);
    const found = byId.length > 0 ? byId : all.filter(one => name !== '' && one.name === name);
    if (found.length !== 1) throw new Refused(missing, at);
    return found[0].id;
}

/** The lines once each change is made, in order. One that was left out comes back where it was when it is named. */
function change<T extends { id: string }>(lines: readonly T[], before: readonly T[], edits: ReadonlyArray<LineEdit<T>> = [], read: (line: T, given: Partial<T>, lines: readonly T[]) => T): T[] {
    return edits.reduce<T[]>((now, { id, remove, ...given }) => {
        const here = now.find(line => line.id === id);
        const current = here ?? before.find(line => line.id === id);
        if ((id || remove) && !current) throw new Refused('not_found', id);
        if (remove) return now.filter(line => line.id !== id);
        const line = read({ ...said({ ...current, ...given }), id: id || newLineId() } as T, given as Partial<T>, now);
        return withLine(current && !here ? putBack(before, now, current.id) : now, line);
    }, [...lines]);
}

/** What a legacy leaves: one of them */
const LEFT = ['assetId', 'amount', 'share'] as const;

function edited({ file, known: before, self }: Pick<EstateCase, 'file' | 'known' | 'self'>, side: EstateSide, edits: EstateEdits): EstateFile {
    const { estate } = getJurisdiction(file.jurisdiction);
    const { day, region, union, regime } = edits;
    const facts = consistentEstate(said({ ...file, ...Object.fromEntries(Object.entries({ day, region, union, regime }).filter(([, value]) => value !== undefined)) }), estate);
    if (regime && facts.union !== 'married') throw new Refused('invalid_choice', 'regime');
    const whose = [edits.people, edits.assets, edits.debts, edits.contracts].flatMap(lines => (lines ?? []) as ReadonlyArray<{ of?: EstateOwner; owner?: EstateOwner; holder?: EstateOwner }>);
    const needsPartner = Boolean(edits.partner ?? edits.leftToPartner) || whose.some(({ of, owner, holder }) => [of, owner, holder].some(one => one && one !== 'main'));
    if (needsPartner && !facts.partner) throw new Refused('invalid_choice', 'partner');

    const main = said({ ...facts.main, ...edits.main });
    const partner = facts.partner && said({ ...facts.partner, ...edits.partner });

    const people = change(facts.people, before.people, edits.people, ({ parentId, of, ...person }, given, now) => {
        if (self && person.id === self && (given.relation || given.parentId)) throw new Refused('invalid_choice', self);
        if (!person.name && person.id !== self) throw new Refused('missing_name');
        const above = PARENTS[person.relation];
        if (above) return { ...person, name: person.name ?? '', parentId: idOf(now.filter(({ relation }) => relation === above).map(({ id, name }) => known(id, name)), parentId, 'missing_person', person.name) };
        if (person.relation === 'child' && partner && !of) throw new Refused('missing_person', person.name);
        return { ...person, name: person.name ?? '', ...(partner && of && person.relation !== 'friend' && person.relation !== 'charity' ? { of } : {}) };
    });
    if (self && !people.some(({ id }) => id === self)) throw new Refused('invalid_choice', self);

    const owned = <T extends EstateAsset | EstateDebt>(line: T): T => (line.owner ? ownedBy(line, line.owner, facts) : line);
    const assets = change(facts.assets, before.assets, edits.assets, line => owned({ ...line, label: line.label ?? '' }));
    const things = assets.map(({ id, label }) => known(id, label));
    const debts = change(facts.debts, before.debts, edits.debts, line => owned({ ...line, label: line.label ?? '', ...(line.assetId ? { assetId: idOf(things, line.assetId, 'missing_asset') } : {}) }));

    const family = people.map(({ id, name }) => known(id, name));
    const receivers = [...family, ...(partner ? [known(PARTNER, partner.name)] : [])];
    const contracts = change(facts.contracts, before.contracts, edits.contracts, ({ beneficiaries = [], ...line }) => {
        if (beneficiaries.length > 0 && !addUp(beneficiaries)) throw new Refused('invalid_shares', line.label);
        return { ...line, label: line.label ?? '', beneficiaries: beneficiaries.map(({ personId, share }) => ({ personId: idOf(receivers, personId, 'missing_person'), share })) };
    });
    const gifts = change(facts.gifts, before.gifts, edits.gifts, line => ({ ...(side === 'partner' && !file.gifts.some(({ id }) => id === line.id) ? { from: side } : {}), ...line, personId: idOf(family, line.personId, 'missing_person') }));

    const wishes = facts.wishes[side] ?? {};
    const legacies = change(wishes.legacies ?? [], [], edits.legacies, ({ assetId, amount, share, ...line }, given) => {
        const asked = LEFT.filter(kind => given[kind] !== undefined);
        if (asked.length > 1) throw new Refused('invalid_choice', line.personId);
        const now = { assetId, amount, share };
        const kind = asked[0] ?? LEFT.find(one => now[one] !== undefined);
        if (!kind) throw new Refused('invalid_amount', line.personId);
        return { ...line, personId: idOf(receivers, line.personId, 'missing_person'), [kind]: kind === 'assetId' ? idOf(things, assetId, 'missing_asset') : now[kind] };
    });

    const { partner: decided, ...will } = { ...wishes, legacies };
    const next: EstateFile = {
        ...facts, main, ...(partner ? { partner } : {}), people, assets, debts, contracts, gifts, wishes: { ...facts.wishes, [side]: { ...will, ...(decided ? { partner: decided } : {}) } },
        ...(edits.aims ? { aims: said({ ...facts.aims, ...edits.aims }) } : {}),
        ...(edits.unusedBands ? { unusedBands: { threshold: 0, home: 0, ...facts.unusedBands, ...said(edits.unusedBands) } } : {}),
    };
    const { leftToPartner } = edits;
    if (!leftToPartner) return consistentEstate(next, estate);
    const choices = estate.partnerChoices(viewOf(next, side, estateDay(next))).map(({ id }) => id);
    if (!choices.includes(leftToPartner)) throw new Refused('invalid_choice', 'leftToPartner');
    // The first one is what happens when nothing is decided
    return consistentEstate({ ...next, wishes: { ...next.wishes, [side]: { ...will, ...(leftToPartner === choices[0] ? {} : { partner: leftToPartner }) } } }, estate);
}

/** `side`: the one who dies, whose gifts and will these are. */
export function editEstate(item: Pick<EstateCase, 'file' | 'known' | 'self'>, side: EstateSide, edits: EstateEdits): EditedEstate {
    try {
        return { success: true, file: edited(item, side, edits) };
    } catch (error) {
        if (!(error instanceof Refused)) throw error;
        return { success: false, error: error.reason, ...(error.at ? { at: error.at } : {}) };
    }
}
