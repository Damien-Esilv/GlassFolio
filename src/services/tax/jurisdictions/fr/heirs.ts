/**
 * Who inherits in France (Epic E60 — TGLA-430): what a will leaves, as far as the law lets it, then what the partner has,
 * then the family in its order (Code civil, art. 734 to 759-1, 843 to 860, 912 to 930, 1094-1). Every share comes from
 * the registry.
 */
import { PARTNER, type EstateNote, type EstateView, type FamilyMember, type PartnerChoice, type PartnerOption } from '../../estate/estate';
import { alive, branchesOf, evenOut, sum, type Branch } from '../../estate/family';
import { amountsOf, legaciesOf, type Legacy } from '../../estate/sharing';
import { ratioOf, type FrParams } from '../../registry/schema';

/** Part of what the legacies leave: owned outright, only used, or owned without its use */
export interface InheritedPart {
    personId: string;
    right: 'full' | 'usufruct' | 'bare';
    part: number;
    /** They take the place of a child, a brother or a sister, and this part of it */
    inPlaceOf?: { root: FamilyMember; part: number };
}

export interface Devolution {
    legacies: Legacy[];
    parts: InheritedPart[];
    notes: EstateNote[];
}

/** What the partner can have, and what they have when nothing is decided first. */
export function partnerChoices({ partner, union, people }: EstateView): PartnerOption[] {
    if (!partner) return [];
    const byLaw = (id: PartnerChoice): PartnerOption => ({ id, needsDeed: false });
    const byDeed = (id: PartnerChoice): PartnerOption => ({ id, needsDeed: true });
    if (union !== 'married') return [byLaw('nothing'), byDeed('everything')];
    const children = branchesOf('child', people);
    if (children.length === 0) return alive('parent', people).length > 0 ? [byLaw('law'), byDeed('everything')] : [byLaw('law')];
    // What the use of things is worth depends on the age of the one who has it
    if (!partner.birthDate) return [byLaw('quarter'), byDeed('everything')];
    const ofBoth = children.every(({ root }) => root.of === 'both');
    return [...(ofBoth ? [byLaw('usufruct'), byLaw('quarter')] : [byLaw('quarter'), byDeed('usufruct')]), byDeed('quarter_and_usufruct'), byDeed('everything')];
}

/** Shares out `net`, the real value of the estate; `valueOf`: what the one who dies owned of a thing. */
export function devolve(view: EstateView, net: number, valueOf: (assetId: string) => number, { heirs: law }: FrParams): Devolution {
    const { people, partner, wishes, gifts } = view;
    const married = partner !== null && view.union === 'married';
    const children = branchesOf('child', people);
    const parents = alive('parent', people);
    const advances = ({ root }: Branch): number => amountsOf(gifts.filter(({ personId, extra }) => personId === root.id && !extra));

    // What a will can leave: a gift to a child counts on what is reserved for them first, any other on what is free
    const given = amountsOf(gifts);
    const reserved = children.length > 0 ? ratioOf([law.reservedOneChild, law.reservedTwoChildren][children.length - 1] ?? law.reservedMoreChildren) : married ? ratioOf(law.reservedSpouse) : 0;
    const onReserve = sum(children.map(branch => Math.min(advances(branch), (net + given) * reserved / children.length)));
    const free = Math.min(net, Math.max(0, (net + given) * (1 - reserved) - (given - onReserve)));

    const legacies = legaciesOf(view, net, free, valueOf);
    const rest = net - amountsOf(legacies);
    const stillFree = free - amountsOf(legacies);
    const partOfRest = (amount: number): number => (rest > 0 ? Math.min(1, Math.max(0, amount) / rest) : 0);

    const choices = partnerChoices(view);
    const choice = choices.find(({ id }) => id === wishes.partner) ?? choices[0];
    // What the will leaves a spouse counts on what the law gives them
    const left = amountsOf(legacies.filter(({ personId }) => personId === PARTNER));
    const quarter = ratioOf(law.spouseWithChildren);
    let full = 0;
    if (choice?.id === 'quarter') full = partOfRest(Math.min(quarter * (rest + left + sum(children.map(advances))) - left, stillFree));
    if (choice?.id === 'quarter_and_usufruct') full = partOfRest(Math.min(quarter * rest, stillFree));
    if (choice?.id === 'everything') full = children.length > 0 ? partOfRest(stillFree) : 1;
    if (choice?.id === 'law') full = Math.max(1 - parents.length * ratioOf(law.eachParent), partOfRest((net + given) * reserved - left));
    const use = choice?.id === 'usufruct' || choice?.id === 'quarter_and_usufruct' ? 1 - full : 0;

    const right = use > 0 ? 'bare' : 'full';
    const others = 1 - full;
    const each = (heirs: readonly FamilyMember[], part: number): InheritedPart[] => heirs.map(({ id }) => ({ personId: id, right, part }));
    const shareOut = (branches: readonly Branch[], part: number): InheritedPart[] => {
        const places = evenOut(rest * part, branches.map(advances));
        return branches.flatMap(({ root, heirs }, index) => heirs.map(({ person, part: own }) =>
            ({ personId: person.id, right, part: partOfRest(places[index] * own), ...(person.id === root.id ? {} : { inPlaceOf: { root, part: own } }) })));
    };
    // Brothers and sisters have nothing next to a spouse
    const siblings = married ? [] : branchesOf('sibling', people);
    const eachParent = siblings.length > 0 ? ratioOf(law.eachParent) : 1 / parents.length;
    const further = [alive('grandparent', people), alive('relative', people)].find(({ length }) => length > 0) ?? [];
    const family = children.length > 0 ? shareOut(children, others)
        : parents.length + siblings.length > 0 ? [...each(parents, others * eachParent), ...shareOut(siblings, others * (1 - parents.length * eachParent))]
            : each(further, others / further.length);
    const parts = ([{ personId: PARTNER, right: 'full', part: full }, { personId: PARTNER, right: 'usufruct', part: use }, ...family] satisfies InheritedPart[]).filter(({ part }) => part > 0);

    const notes: EstateNote[] = [
        ...(legacies.some(({ kept }) => kept < 1) ? [{ key: 'legaciesReduced', tone: 'warning' as const, params: { free: Math.round(free) } }] : []),
        ...(choice?.id === 'nothing' ? [{ key: 'partnerNothing', tone: 'warning' as const }] : []),
        ...(choice?.needsDeed ? [{ key: married ? 'deedNeeded' : 'willNeeded', tone: 'warning' as const }] : []),
        ...(married && children.length > 0 && !partner?.birthDate ? [{ key: 'partnerBirthDateMissing', tone: 'warning' as const }] : []),
        ...(married && children.length + parents.length === 0 && branchesOf('sibling', people).length > 0 ? [{ key: 'siblingsReturn' }] : []),
        ...(rest > 0 && parts.length === 0 ? [{ key: 'noHeir', tone: 'warning' as const }] : []),
        ...(family.length > 0 && further.length > 1 && children.length + parents.length + siblings.length === 0 ? [{ key: 'relativesByDegree' }] : []),
    ];
    return { legacies, parts, notes };
}
