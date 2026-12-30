/**
 * What an estate pays in France (Epic E60 — TGLA-430): what is owned, what comes off, then each heir's duties from their
 * tie, the gifts of the last fifteen years and the life insurance they receive (CGI, art. 669, 757 B, 764 to 796-0 ter,
 * 990 I). Every figure comes from the registry; formulas are shared with the gifts received (estateDuties.ts).
 */
import { ADULT_AGE, ageOn } from '../../household/household';
import { round2 } from '../../engine/report';
import {
    isUnited, LIQUID_KINDS, PARTNER,
    type DeathEstimate, type EstateAsset, type EstateContract, type EstateContractKind, type EstateLine, type EstateNote, type EstateSpec, type EstateView, type FamilyMember, type HeirEstimate, type OfficialCheck,
} from '../../estate/estate';
import { branchesOf, childrenOf, sum } from '../../estate/family';
import { amountsOf, linesOf, receiversOf } from '../../estate/sharing';
import { registryRules } from '../../registry/loadRegistry';
import { rateAfter, ratioOf, type FrParams } from '../../registry/schema';
import { SUCCESSION_CALCULATOR, successionFields } from '../../registry/sources/simulators.mjs';
import type { GiverTie } from '../../windfall/windfall';
import { frSocialRate } from './levers';
import { DIRECT_LINE, dutiesOnTop, estateAllowance, lifeInsuranceLevy, splitGifts, usedBefore, type CountedGift } from './estateDuties';
import { devolve, partnerChoices } from './heirs';

/** What the one who dies is to each relative: their allowance and their scale */
const TIES: Record<FamilyMember['relation'], GiverTie> = {
    child: 'parent', grandchild: 'grandparent', great_grandchild: 'great_grandparent', parent: 'child', grandparent: 'child',
    sibling: 'sibling', niece_nephew: 'uncle_aunt', relative: 'relative', friend: 'unrelated', charity: 'unrelated',
};
/** Relatives of the partner have no family tie with the one who dies */
const tieOf = (person: FamilyMember | undefined): GiverTie => (!person || person.step ? 'unrelated' : TIES[person.relation]);
export const tieWith = ({ people }: EstateView, personId: string): GiverTie => tieOf(people.find(({ id }) => id === personId));

/** What was given to someone, oldest first */
export const giftsTo = ({ gifts }: EstateView, personId: string): CountedGift[] =>
    gifts.filter(gift => gift.personId === personId).map(({ date, amount, familyCash = false }) => ({ date, amount, familyCash })).sort((a, b) => a.date.localeCompare(b.date));

/** What it used of their allowance and of the family exemption, on the day of the death */
export const usedByGifts = (view: EstateView, personId: string, tie: GiverTie, params: FrParams): ReturnType<typeof usedBefore> => usedBefore(splitGifts(tie, giftsTo(view, personId), params), view.day, params);

/** Money a contract pays to one person: under the rules of what was paid in early, then late */
interface Payout {
    personId: string;
    kind: EstateContractKind;
    early: number;
    late: number;
    /** Paid in late, for that part: gains are not taxed, nor what was lost */
    lateContributions: number;
    /** What they have of their part when a clause shares it: its use, or the rest; and what that is worth */
    right?: 'insuranceUse' | 'insuranceBare';
    of: number;
}

/** Who a contract pays, and what they have of it: the partner's part can be shared with the children, by the age of the partner (CGI, art. 669). */
function sharedBy(contract: EstateContract, view: EstateView, { usufruct }: FrParams): Array<Pick<Payout, 'personId' | 'right' | 'of'> & { share: number }> {
    const { partner, people, day } = view;
    const children = contract.split && partner?.birthDate ? childrenOf(people) : [];
    const use = children.length > 0 ? rateAfter(usufruct.byAge, ageOn(partner?.birthDate ?? day, day)) : 1;
    return receiversOf(contract, view).flatMap(({ personId, share }) => (personId !== PARTNER || children.length === 0 ? [{ personId, share, of: 1 }] : [
        { personId, share: share * use, right: 'insuranceUse', of: use },
        ...children.map(child => ({ personId: child.personId, share: share * (1 - use) * child.part, right: 'insuranceBare' as const, of: 1 - use })),
    ]));
}

/** Who each contract pays; what pays nobody joins the estate. */
export function payoutsOf(view: EstateView, params: FrParams): { payouts: Payout[]; joined: number; notes: EstateNote[] } {
    const { contracts, birthDate, day } = view;
    const limit = params.lifeInsurance.premiumsBeforeAge.value;
    const old = birthDate !== undefined && ageOn(birthDate, day) >= limit;
    const payouts: Payout[] = [];
    let joined = 0;
    for (const contract of contracts) {
        const { kind, value, contributions, lateContributions = 0 } = contract;
        const receivers = kind === 'pension_account' ? [] : sharedBy(contract, view, params);
        if (receivers.length === 0) joined += value;
        const paidLate = old ? kind === 'pension' ? value : Math.min(lateContributions, contributions ?? value) : 0;
        const paid = kind === 'pension' ? value : Math.max(contributions ?? value, paidLate);
        const late = paid > 0 ? value * paidLate / paid : 0;
        payouts.push(...receivers.map(({ share, ...who }) => ({ ...who, kind, early: (value - late) * share, late: late * share, lateContributions: Math.min(paidLate, late) * share })));
    }
    return {
        payouts, joined,
        notes: [
            ...(contracts.length > 0 && birthDate === undefined ? [{ key: 'birthDateMissing', tone: 'warning' as const, params: { age: limit } }] : []),
            ...(contracts.some(({ kind }) => kind === 'pension_account') ? [{ key: 'pensionAccount' }] : []),
        ],
    };
}

/** How what contracts pay is told, in this order: `estate:received.<key>` */
const PAID = ['lifeInsurance', 'insuranceUse', 'insuranceBare', 'pension'] as const;

/** The spouse, or a child under age or disabled, lived in the main home too: it counts for less (CGI, art. 764 bis). */
function homeStillLivedIn({ partner, union, people, day }: EstateView): boolean {
    const united = isUnited(union) && partner !== null;
    return united || people.some(({ relation, step, deceased, livesElsewhere, disabled, birthDate }) =>
        relation === 'child' && !step && !deceased && !livesElsewhere && (disabled || (birthDate !== undefined && ageOn(birthDate, day) < ADULT_AGE)));
}

/** Part the duties leave out of a family business, of land on a long lease or of managed woods, once committed (CGI, art. 787 B and C, 793 and 793 bis) */
export function reliefOn({ kind, committed }: Pick<EstateAsset, 'kind' | 'committed'>, { reliefs }: FrParams): number {
    if (!committed || !reliefs) return 0;
    return kind === 'business' ? reliefs.business.value : kind === 'farmland' ? reliefs.farmland.value : kind === 'woodland' ? ratioOf(reliefs.woodland) : 0;
}

function exemptionOf(personId: string, person: FamilyMember | undefined, view: EstateView): string | undefined {
    if (personId === PARTNER) return isUnited(view.union) ? 'partner' : undefined;
    if (person?.relation === 'charity') return 'charity';
    return person?.relation === 'sibling' && person.spared && !person.step ? 'sibling' : undefined;
}

function estimate(view: EstateView): DeathEstimate {
    const { params } = registryRules('FR', view.day.slice(0, 4));
    const { estates, gifts, usufruct, reliefs } = params;
    const { payouts, joined, notes: contractNotes } = payoutsOf(view, params);

    // What is owned, for what it is worth, then for what the duties count
    const homeRate = homeStillLivedIn(view) ? estates.mainResidenceReduction.value : 0;
    const assetOf = (id: string | undefined) => view.assets.find(asset => asset.id === id);
    const worthOf = (assets: EstateView['assets'], rate: (asset: EstateAsset) => number = () => 1): number => sum(assets.map(asset => asset.value * asset.part * rate(asset)));
    const reliefOf = (asset: EstateAsset | undefined): number => (asset ? reliefOn(asset, params) : 0);
    const owned = worthOf(view.assets) + joined;
    const homeReduction = homeRate * worthOf(view.assets.filter(({ kind }) => kind === 'home'));
    const relief = worthOf(view.assets, reliefOf);
    const inventory = view.assets.some(({ kind, part }) => kind === 'movables' && part > 0);
    const movables = inventory ? 0 : (owned - homeReduction - relief) * estates.movablesFlatRate.value;
    // A loan on something partly exempt only comes off for the part that is taxed (CGI, art. 769)
    const owed = view.debts.filter(({ insured }) => !insured).map(({ assetId, amount, part }) => ({ assetId, amount: amount * part, taxed: amount * part * (1 - reliefOf(assetOf(assetId))) }));
    const debts = amountsOf(owed);
    const deducted = sum(owed.map(debt => debt.taxed));
    const funeral = owned > 0 ? estates.funeralCosts.value : 0;
    const net = Math.max(0, owned - debts - funeral);
    const taxed = Math.max(0, owned - homeReduction - relief + movables - deducted - funeral);

    const { legacies, parts, notes } = devolve(view, net, id => worthOf(view.assets.filter(asset => asset.id === id)), params);
    const spared = (id: string | undefined): number => { const asset = assetOf(id); return asset?.kind === 'home' ? homeRate : reliefOf(asset); };
    const left = legacies.map(legacy => ({ ...legacy, taxed: legacy.share !== undefined ? legacy.share * legacy.kept * taxed : legacy.amount * (1 - spared(legacy.assetId)) }));
    // What the will does not leave of each thing goes with the rest
    const inRest = (id: string): number => 1 - Math.min(1, sum(legacies.filter(({ assetId }) => assetId === id).map(({ kept }) => kept)));
    const isLand = (asset: EstateAsset | undefined): boolean => asset?.kind === 'farmland' && reliefOf(asset) > 0;
    const land = worthOf(view.assets.filter(isLand), ({ id }) => inRest(id));
    const rest = net - sum(left.map(({ amount }) => amount));
    const restTaxed = Math.max(0, taxed - sum(left.map(legacy => legacy.taxed)));
    const use = view.partner?.birthDate ? rateAfter(usufruct.byAge, ageOn(view.partner.birthDate, view.day)) : 0;
    const worth = { full: 1, usufruct: use, bare: 1 - use };

    // The allowance on what was paid into life insurance late is shared between those who are taxed on it
    const persons = new Map(view.people.map(person => [person.id, person]));
    const exempt = (personId: string): string | undefined => exemptionOf(personId, persons.get(personId), view);
    const lateTaxed = sum(payouts.filter(({ personId }) => !exempt(personId)).map(({ lateContributions, of }) => lateContributions / of));
    const lateFree = lateTaxed > 0 ? Math.min(1, estates.lateContributionsAllowance.value / lateTaxed) : 0;
    const severalSiblings = branchesOf('sibling', view.people).length > 1;

    const heirs = [PARTNER, ...persons.keys()].flatMap((personId): HeirEstimate[] => {
        const person = persons.get(personId);
        const own = parts.filter(part => part.personId === personId);
        const willed = left.filter(legacy => legacy.personId === personId);
        const paid = payouts.filter(payout => payout.personId === personId);
        const received = linesOf([
            ...own.map(({ right, part }) => ({ key: right, amount: part * rest * worth[right] })),
            { key: 'legacy', amount: sum(willed.map(({ amount }) => amount)) },
            ...PAID.map(key => ({ key, amount: sum(paid.filter(({ kind, right }) => (right ?? (kind === 'pension' ? 'pension' : 'lifeInsurance')) === key).map(({ early, late }) => early + late)) })),
        ]);
        if (received.length === 0) return [];
        const total = round2(sum(received.map(({ amount }) => amount)));
        const byLaw = sum(own.map(({ right, part }) => part * restTaxed * worth[right]));
        const byWill = sum(willed.map(legacy => legacy.taxed));
        // Above a limit for each one, land is exempt for less
        const lands = sum(own.map(({ right, part }) => part * land * worth[right])) + amountsOf(willed.filter(({ assetId }) => isLand(assetOf(assetId))));
        const landAbove = reliefs ? Math.max(0, lands - reliefs.farmlandLimit.value) * (reliefs.farmland.value - reliefs.farmlandAbove.value) : 0;
        const reason = exempt(personId);
        if (reason) return [{ personId, received, steps: linesOf([{ key: 'base', amount: byLaw + byWill }]), exempt: reason, total, tax: 0 }];

        const late = sum(paid.map(({ lateContributions }) => lateContributions));
        const lateNet = late * (1 - lateFree);
        const tie = tieOf(person);
        const used = usedByGifts(view, personId, tie, params);
        const mine = { tie, allowance: estateAllowance(tie, used.allowance, params), taxed: used.taxable };
        // In the place of someone who died: what is left of their allowance, shared, for what the law gives; one's own for the rest
        const place = own.find(({ inPlaceOf }) => inPlaceOf)?.inPlaceOf;
        const standsIn = place !== undefined && (place.root.relation === 'child' || severalSiblings);
        const rootTie = tieOf(place?.root);
        const counts = standsIn
            ? [{ ...mine, base: byLaw + landAbove, tie: rootTie, allowance: estateAllowance(rootTie, usedByGifts(view, place.root.id, rootTie, params).allowance, params) * place.part, apart: false }, { ...mine, base: byWill + lateNet, apart: true }]
            : [{ ...mine, base: byLaw + landAbove + byWill + lateNet, apart: false }];
        let disabled = (personId === PARTNER ? view.partner : person)?.disabled ? gifts.disabledAllowance.value : 0;
        const steps: EstateLine[] = [{ key: 'base', amount: byLaw + byWill }, { key: 'farmlandAbove', amount: landAbove, params: { limit: reliefs?.farmlandLimit.value ?? 0 } }, { key: 'lateContributions', amount: late }, { key: 'lateAllowance', amount: lateNet - late }];
        let tax = 0;
        for (const { base, tie: scale, allowance, taxed: before, apart } of counts) {
            const free = Math.min(base, allowance);
            const more = Math.min(base - free, disabled);
            disabled -= more;
            const taxable = base - free - more;
            const duty = dutiesOnTop(scale, before, taxable, params);
            tax += duty;
            steps.push({ key: apart ? 'ownAllowance' : 'allowance', amount: -free }, { key: 'disabledAllowance', amount: -more }, { key: 'taxable', amount: taxable }, { key: 'duty', amount: duty });
        }
        const early = sum(paid.map(payout => payout.early));
        // Someone who only has a part of a contract has the same part of the allowance
        const whole = params.lifeInsurance.deathAllowancePerBeneficiary.value;
        const levy = lifeInsuranceLevy(early, 0, params, Math.min(1, sum(paid.filter(({ right }) => !right).map(payout => payout.early)) / whole + (paid.find(({ right }) => right)?.of ?? 1)));
        steps.push({ key: 'insurance', amount: early }, { key: 'insuranceAllowance', amount: -levy.allowance }, { key: 'insuranceTaxable', amount: levy.taxable }, { key: 'insuranceDuty', amount: levy.duty });
        return [{ personId, received, steps: linesOf(steps), ...(standsIn ? { standsIn } : {}), total, tax: tax + levy.duty }];
    });

    const partner = heirs.find(({ personId }) => personId === PARTNER);
    const partnerLegacies = left.filter(({ personId }) => personId === PARTNER);
    // The survivor has a part of each home, business or piece of land, with the loan on it; the rest of what they own outright is money
    const outright = sum(parts.filter(({ personId, right }) => personId === PARTNER && right === 'full').map(({ part }) => part));
    const things = view.assets.filter(({ kind, part }) => !LIQUID_KINDS.has(kind) && kind !== 'movables' && part > 0);
    const onThings = view.debts.filter(({ assetId, insured }) => !insured && things.some(({ id }) => id === assetId));
    const cash = outright * (rest - worthOf(things, ({ id }) => inRest(id)) + sum(onThings.map(({ amount, part }) => amount * part))) + amountsOf(partnerLegacies.filter(({ assetId }) => !assetId))
        + sum(payouts.filter(({ personId, right }) => personId === PARTNER && !right).map(({ early, late }) => early + late)) - (partner?.tax ?? 0);
    const inFamily = heirs.every(({ personId, exempt: reason }) => reason === 'partner' || DIRECT_LINE.has(tieOf(persons.get(personId))));
    const declaredAbove = (inFamily ? estates.undeclaredFamily : estates.undeclaredOthers).value;
    const received = new Set(heirs.map(({ personId }) => personId));
    const planGain = sum(view.assets.filter(({ kind }) => kind === 'tax_free').map(({ gain = 0, part }) => gain * part));
    return {
        figures: [
            { key: 'owned', amount: round2(owned) },
            ...linesOf([
                { key: 'homeReduction', amount: -homeReduction, params: { rate: homeRate } }, { key: 'relief', amount: -relief }, { key: 'movables', amount: movables, params: { rate: estates.movablesFlatRate.value } },
                { key: 'debts', amount: -deducted }, { key: 'funeral', amount: -funeral },
            ]),
            { key: 'taxed', amount: round2(taxed) },
            ...linesOf([{ key: 'outside', amount: sum(payouts.map(({ early, late }) => early + late)) }]),
        ],
        heirs,
        total: round2(sum(heirs.map(({ total }) => total))),
        tax: sum(heirs.map(({ tax }) => tax)),
        notes: [
            ...(debts > 0 && owned < debts + funeral ? [{ key: 'debtsExceed', tone: 'warning' as const }] : []),
            ...notes,
            ...(view.people.some(({ id, relation, step, deceased }) => relation === 'child' && step && !deceased && !received.has(id)) ? [{ key: 'stepChildren', tone: 'warning' as const }] : []),
            ...contractNotes,
            ...(deducted < debts ? [{ key: 'reliefDebts' }] : []),
            ...(!reliefs && view.assets.some(({ committed, part }) => committed && part > 0) ? [{ key: 'reliefUnknown', tone: 'warning' as const }] : []),
            ...(planGain > 0 ? [{ key: 'planCloses', params: { amount: round2(planGain * frSocialRate(params, 'csgCapitalGains')) } }] : []),
            ...(owned > 0 && heirs.length > 0 && owned - homeReduction - relief + movables < declaredAbove ? [{ key: 'noDeclaration', params: { threshold: declaredAbove } }] : []),
        ],
        survivor: {
            parts: Object.fromEntries([
                ...view.assets.map(({ id }) => [id, sum(partnerLegacies.filter(({ assetId }) => assetId === id).map(({ kept }) => kept)) + (things.some(thing => thing.id === id) ? outright * inRest(id) : 0)] as const),
                ...onThings.map(({ id }) => [id, outright] as const),
            ].filter(([, part]) => part > 0)),
            cash: round2(cash),
        },
    };
}

/** The calculator of service-public.gouv.fr for each heir who pays; it knows neither gifts, nor life insurance, nor those who take someone's place. */
function official({ day, partner, people }: EstateView, { heirs }: DeathEstimate): OfficialCheck {
    const { params } = registryRules('FR', day.slice(0, 4));
    const forms = heirs.filter(({ exempt, standsIn }) => !exempt && !standsIn).flatMap(({ personId, steps }) => {
        const person = people.find(({ id }) => id === personId);
        const tie = tieOf(person);
        const disabled = Boolean((personId === PARTNER ? partner : person)?.disabled);
        const amount = round2(amountsOf(steps.filter(({ key }) => key === 'base' || key === 'farmlandAbove')));
        const taxable = Math.max(0, amount - estateAllowance(tie, 0, params) - (disabled ? params.gifts.disabledAllowance.value : 0));
        const result = dutiesOnTop(tie, 0, taxable, params);
        return result > 0 ? [{ personId, amount, result, fields: successionFields({ heir: !person || person.step ? 'friend' : person.relation, disabled, amount, day }) }] : [];
    });
    return { url: SUCCESSION_CALCULATOR, ...(forms.length > 0 ? { forms } : {}) };
}

export const frEstate: Omit<EstateSpec, 'kinds' | 'ways' | 'levers' | 'dates' | 'tasks'> = {
    regimes: ['community', 'separation', 'universal'],
    assetKinds: ['home', 'property', 'savings', 'investments', 'tax_free', 'crypto', 'business', 'farmland', 'woodland', 'movables', 'other'],
    assetQuestions: { investments: 'gain', tax_free: 'gain', crypto: 'gain', business: 'committed', farmland: 'committed', woodland: 'committed' },
    // A gift wipes out a gain, and a plan has to be closed first
    givenFirst: ({ kind, value, gain = 0 }) => (kind === 'tax_free' ? 1 : -gain / value),
    accountAssets: { PEA: 'tax_free' },
    contractKinds: ['life_insurance', 'pension', 'pension_account'],
    contractAccounts: { ASSURANCE_VIE: 'life_insurance', PER: 'pension' },
    objects: 'other',
    questions: ['disabled', 'livesElsewhere', 'spared', 'familyCash', 'extra', 'contributions', 'split'],
    words: ['allowance', 'gift', 'usufruct', 'reserve', 'spouseDeed', 'insurance', 'company', 'notary'],
    questionParams: day => {
        const { gifts, lifeInsurance, estates } = registryRules('FR', day.slice(0, 4)).params;
        return { giftYears: gifts.renewalAfter.value, lateAge: lifeInsurance.premiumsBeforeAge.value, togetherYears: estates.siblingLivedTogether.value, siblingAge: estates.siblingOlderThan.value };
    },
    lateAge: day => registryRules('FR', day.slice(0, 4)).params.lifeInsurance.premiumsBeforeAge.value,
    partnerChoices,
    estimate,
    official,
};
