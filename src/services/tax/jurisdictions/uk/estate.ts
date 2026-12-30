/**
 * Inheritance Tax and who inherits, in the United Kingdom (Epic E60 — TGLA-431): what passes to the survivor, what a
 * will or the law gives (England and Wales), then the tax on what is above the thresholds and the gifts of the last seven
 * years (Inheritance Tax Act 1984; Administration of Estates Act 1925, s. 46). Every figure comes from the registry.
 */
import { previousTaxYear, taxYearContaining } from '../../core/taxYear';
import { addYears } from '../../engine/levers';
import { round2 } from '../../engine/report';
import { ageOn } from '../../household/household';
import { registryRules } from '../../registry/loadRegistry';
import { rateAfter, type UkParams } from '../../registry/schema';
import { ESTATE_CHECKER, ESTATE_QUESTIONS } from '../../registry/sources/simulators.mjs';
import {
    isUnited, PARTNER,
    type DeathEstimate, type EstateAsset, type EstateAssetKind, type EstateContractKind, type EstateLine, type EstateNote, type EstateSpec, type EstateView, type FamilyMember, type HeirEstimate, type OfficialCheck, type PartnerOption,
} from '../../estate/estate';
import { alive, branchesOf, sum, type Branch } from '../../estate/family';
import { amountsOf, legaciesOf, linesOf, receiversOf, type Legacy } from '../../estate/sharing';

type Part = { personId: string; part: number };
/** The band of the home is for what they receive of it */
export const CLOSE: ReadonlySet<FamilyMember['relation']> = new Set<FamilyMember['relation']>(['child', 'grandchild', 'great_grandchild']);
/** Property, as HMRC counts it */
const LAND: readonly EstateAssetKind[] = ['home', 'property', 'farmland', 'woodland'];
const RELIEVED: ReadonlySet<EstateAssetKind> = new Set<EstateAssetKind>(['business', 'farmland']);

/** Scotland and Northern Ireland have their own law when there is no will */
const lawKnown = (region: string | undefined): boolean => region !== 'scotland' && region !== 'northern_ireland';

export function partnerChoices({ partner, union, region, people }: EstateView): PartnerOption[] {
    if (!partner) return [];
    if (!isUnited(union)) return [{ id: 'nothing', needsDeed: false }, { id: 'everything', needsDeed: true }];
    const children = branchesOf('child', people).length > 0;
    return [
        ...(lawKnown(region) ? [{ id: 'law' as const, needsDeed: false }] : []),
        // Without children, the law of England and Wales gives everything already
        ...(children || !lawKnown(region) ? [{ id: 'everything' as const, needsDeed: true }] : []),
        ...(children ? [{ id: 'nothing' as const, needsDeed: true }] : []),
    ];
}

/** The family in the order of the law: children, parents, brothers and sisters, grandparents, then the others. */
function familyParts(people: readonly FamilyMember[]): Part[] {
    const byBranch = (branches: readonly Branch[]): Part[] => branches.flatMap(({ heirs }) => heirs.map(({ person, part }) => ({ personId: person.id, part: part / branches.length })));
    const equally = (persons: readonly FamilyMember[]): Part[] => persons.map(({ id }) => ({ personId: id, part: 1 / persons.length }));
    return [byBranch(branchesOf('child', people)), equally(alive('parent', people)), byBranch(branchesOf('sibling', people)), equally(alive('grandparent', people)), equally(alive('relative', people))]
        .find(({ length }) => length > 0) ?? [];
}

/** The part of the rest the law gives a spouse: belongings and a first sum, then half when there are children. */
function partByLaw({ people }: EstateView, rest: number, belongings: number, { estates }: UkParams): number {
    if (branchesOf('child', people).length === 0) return 1;
    const first = belongings + Math.min(rest - belongings, estates.spouseLegacy.value);
    return (first + (rest - first) / 2) / rest;
}

/** Why someone pays nothing, if they do not */
type Exempt = (personId: string) => 'partner' | 'charity' | undefined;
const exemptIn = ({ people, union }: EstateView): Exempt => personId =>
    (personId === PARTNER ? isUnited(union) ? 'partner' : undefined : people.find(({ id }) => id === personId)?.relation === 'charity' ? 'charity' : undefined);

interface CountedGift {
    personId: string;
    date: string;
    /** What counts, once the exemptions are used */
    counted: number;
}

/**
 * What counts of the gifts of the seven years before the death. A tax year exempts a sum, the oldest gift first, then
 * what the year before left of its own; a small gift to someone who had nothing else is exempt besides.
 */
export function countedGifts(view: EstateView, { estates, gifts: rules }: UkParams): { given: CountedGift[]; exemptionLeft: number } {
    const exempt = exemptIn(view);
    const made = view.gifts.filter(({ personId }) => !exempt(personId)).map(gift => ({ ...gift, year: taxYearContaining('UK', gift.date) })).sort((a, b) => a.date.localeCompare(b.date));
    const yearly = estates.annualExemption.value;
    const today = taxYearContaining('UK', view.day);
    const unused = new Map<string, number>();
    let left: number | null = null;
    const given = [...new Set(made.map(({ year }) => year))].flatMap(year => {
        const ofYear = made.filter(gift => gift.year === year);
        const large = ofYear.filter(({ personId }) => amountsOf(ofYear.filter(gift => gift.personId === personId)) > estates.smallGift.value);
        let own = yearly;
        let carried = unused.get(previousTaxYear('UK', year)) ?? yearly;
        const counted = [...new Set(large.map(({ date }) => date))].flatMap(day => {
            const ofDay = large.filter(({ date }) => date === day);
            const given = amountsOf(ofDay);
            const free = Math.min(given, own + carried);
            carried -= Math.max(0, free - own);
            own = Math.max(0, own - free);
            return ofDay.map(({ personId, date, amount }) => ({ personId, date, counted: amount * (1 - free / given) }));
        });
        unused.set(year, own);
        if (year === today) left = own + carried;
        return counted;
    }).filter(({ date, counted }) => counted > 0 && date <= view.day && addYears(date, rules.forgottenAfter.value) > view.day);
    return { given, exemptionLeft: left ?? yearly + (unused.get(previousTaxYear('UK', today)) ?? yearly) };
}

/** The gifts use the threshold first, the oldest one before the others; what is above it pays less with time. */
function taxGifts(given: readonly CountedGift[], threshold: number, { estates }: UkParams, day: string) {
    let left = threshold;
    const taxed = given.map(gift => {
        const above = Math.max(0, gift.counted - left);
        left = Math.max(0, left - gift.counted);
        const rate = rateAfter(estates.giftTaper, ageOn(gift.date, day));
        return { ...gift, above, rate, tax: round2(above * rate) };
    }).filter(({ above }) => above > 0);
    return { taxed, left };
}

/** Business and farm property up to a limit, then for a part of it; shares of a market such as AIM for a part. */
function reliefsOn(held: ReadonlyArray<{ kind: EstateAssetKind; net: number }>, { estates }: UkParams) {
    const business = sum(held.filter(({ kind }) => RELIEVED.has(kind)).map(({ net }) => net));
    const cap = estates.fullReliefCap?.value ?? Number.POSITIVE_INFINITY;
    const above = Math.max(0, business - cap);
    const rate = business > 0 ? (business - above + above * (estates.reliefAboveCap?.value ?? 0)) / business : 0;
    return { capped: above > 0 ? cap : null, rateOf: (kind: EstateAssetKind | undefined): number => (kind && RELIEVED.has(kind) ? rate : kind === 'market_shares' ? estates.marketSharesRelief.value : 0) };
}

/** What the one who dies held of each thing, less the loan on it, and what becomes of it. */
function holdings(view: EstateView) {
    const owed = view.debts.filter(({ insured }) => !insured).map(debt => ({ ...debt, amount: debt.amount * debt.part }));
    const held = view.assets.filter(({ part }) => part > 0).map(asset => {
        const gross = asset.value * asset.part;
        return { ...asset, gross, net: gross - Math.min(gross, amountsOf(owed.filter(({ assetId }) => assetId === asset.id))) };
    });
    // What is owned together goes to the survivor, unless a will has a share of it
    const willed = new Set(legaciesOf(view, 0, 0, () => 0).map(({ assetId }) => assetId));
    const together = held.filter(({ id, partnerPart }) => partnerPart > 0 && !willed.has(id));
    const debts = amountsOf(owed);
    const alone = sum(held.map(({ gross }) => gross)) - debts - sum(together.map(({ net }) => net));
    // Debts that nothing else can pay come out of it
    const shared = sum(together.map(({ net }) => net));
    const shortfall = Math.min(shared, Math.max(0, -alone));
    const spared = shared > 0 ? 1 - shortfall / shared : 1;
    return { owed, held, debts, joint: together.map(asset => ({ ...asset, net: asset.net * spared })), sole: held.filter(asset => !together.includes(asset)), alone: Math.max(0, alone), shortfall };
}

function estimate(view: EstateView): DeathEstimate {
    const { params } = registryRules('UK', taxYearContaining('UK', view.day));
    const { estates, gifts: rules } = params;
    const persons = new Map(view.people.map(person => [person.id, person]));
    const exempt = exemptIn(view);

    const { owed, held, debts, joint, sole, alone, shortfall } = holdings(view);
    const { capped, rateOf } = reliefsOn(held, params);
    const payouts = view.contracts.flatMap(contract => receiversOf(contract, view).map(({ personId, share }) => ({ personId, kind: contract.kind, amount: contract.value * share })));
    const joined = sum(view.contracts.filter(contract => receiversOf(contract, view).length === 0).map(({ value }) => value));
    const pensionsCount = view.day >= estates.pensionsCount.start;
    const counts = ({ kind }: { kind: EstateContractKind }): boolean => kind === 'pension' && pensionsCount;
    const owned = sum(held.map(({ gross }) => gross)) + joined;
    const net = alone + joined;

    // Things and sums the will leaves come first; a share of the estate is one of each thing in the pool, like the rest
    const assetOf = (id: string | undefined) => sole.find(asset => asset.id === id);
    const legacies = legaciesOf(view, net, net, id => assetOf(id)?.net ?? 0);
    const isShare = ({ assetId, share }: Legacy): boolean => share !== undefined && !assetId;
    const sums = legacies.filter(legacy => !legacy.assetId && !isShare(legacy));
    const rest = net - amountsOf(legacies);
    const pool = rest + amountsOf(legacies.filter(isShare));
    const leftOut = (id: string): number => Math.min(1, sum(legacies.filter(({ assetId }) => assetId === id).map(({ kept }) => kept)));
    const inPool = sole.map(asset => ({ ...asset, net: asset.net * (1 - leftOut(asset.id)) }));
    const ofPool = (filter: (asset: EstateAsset) => boolean): number => Math.min(pool, sum(inPool.filter(filter).map(asset => asset.net)));
    const poolTaxed = Math.max(0, pool - sum(inPool.map(asset => asset.net * rateOf(asset.kind))));

    const choices = partnerChoices(view);
    const choice = choices.find(({ id }) => id === view.wishes.partner) ?? choices[0];
    const toPartner = rest <= 0 ? 0 : choice?.id === 'law' ? partByLaw(view, rest, ofPool(({ kind }) => kind === 'movables'), params) : choice?.id === 'everything' ? 1 : 0;
    const parts = [{ personId: PARTNER, part: toPartner }, ...(rest > 0 ? familyParts(view.people).map(({ personId, part }) => ({ personId, part: part * (1 - toPartner) })) : [])].filter(({ part }) => part > 0);

    const isHome = ({ kind }: Pick<EstateAsset, 'kind'>): boolean => kind === 'home';
    const receipts = [PARTNER, ...persons.keys()].map(personId => {
        const willed = legacies.filter(legacy => legacy.personId === personId);
        const things = willed.flatMap(legacy => { const asset = assetOf(legacy.assetId); return asset ? [{ kind: asset.kind, net: legacy.amount }] : []; }).concat(personId === PARTNER ? joint : []);
        const ofRest = rest * sum(parts.filter(part => part.personId === personId).map(({ part }) => part));
        const poolPart = pool > 0 ? (ofRest + amountsOf(willed.filter(isShare))) / pool : 0;
        const paid = payouts.filter(payout => payout.personId === personId);
        return {
            personId, poolPart,
            received: linesOf([
                { key: 'joint', amount: personId === PARTNER ? sum(joint.map(asset => asset.net)) : 0 }, { key: 'legacy', amount: amountsOf(willed) }, { key: 'full', amount: ofRest },
                { key: 'pension', amount: amountsOf(paid.filter(({ kind }) => kind === 'pension')) }, { key: 'lifeInsurance', amount: amountsOf(paid.filter(({ kind }) => kind !== 'pension')) },
            ]),
            taxable: sum(things.map(thing => thing.net * (1 - rateOf(thing.kind)))) + amountsOf(sums.filter(legacy => legacy.personId === personId)) + poolPart * poolTaxed + amountsOf(paid.filter(counts)),
            home: sum(things.filter(isHome).map(thing => thing.net)) + poolPart * ofPool(isHome),
        };
    });
    const taxableOf = (reason: string | undefined): number => sum(receipts.filter(({ personId }) => exempt(personId) === reason).map(({ taxable }) => taxable));
    const chargeable = taxableOf(undefined);
    const charity = taxableOf('charity');

    const { given } = countedGifts(view, params);
    const { taxed: taxedGifts, left: threshold } = taxGifts(given, rules.estateThreshold.value * (1 + (view.unusedBands?.threshold ?? 0)), params, view.day);
    // The band of the home covers what children and grandchildren receive of it; a step-child is one after a union only
    const wasUnited = view.union !== 'single' && view.union !== 'cohabiting';
    const closeHome = sum(receipts.filter(({ personId }) => { const person = persons.get(personId); return person && CLOSE.has(person.relation) && (!person.step || wasUnited); }).map(({ home }) => home));
    const homes = held.filter(isHome);
    const pensions = amountsOf(payouts.filter(counts));
    const taper = Math.max(0, owned - debts + pensions - estates.residenceTaperAbove.value) * estates.residenceTaperRate.value;
    const homeBand = Math.max(0, estates.residenceBand.value * (1 + (view.unusedBands?.home ?? 0)) - taper);
    const usedBand = Math.min(homeBand, closeHome, chargeable);
    const usedThreshold = Math.min(threshold, chargeable - usedBand);
    const taxed = chargeable - usedBand - usedThreshold;
    const generous = charity > 0 && round2(charity) >= round2(estates.charityShare.value * (Math.max(0, chargeable - threshold) + charity));
    const rate = (generous ? estates.charityRate : rules.estateRate).value;
    const tax = round2(taxed * rate);

    const heirs = receipts.flatMap(({ personId, received, taxable }): HeirEstimate[] => {
        const reason = exempt(personId);
        const onGifts = taxedGifts.filter(gift => gift.personId === personId);
        if (received.length + onGifts.length === 0) return [];
        const own = !reason && chargeable > 0 ? round2(tax * taxable / chargeable) : 0;
        const steps: EstateLine[] = [
            { key: 'base', amount: taxable }, { key: 'estateTax', amount: own, params: { rate } },
            ...onGifts.flatMap(({ above, date, rate: byTime, tax: onIt }): EstateLine[] => [{ key: 'giftTaxed', amount: above, params: { date } }, { key: 'giftTax', amount: onIt, params: { rate: byTime } }]),
        ];
        return [{ personId, received, steps: linesOf(steps), ...(reason ? { exempt: reason } : {}), total: round2(amountsOf(received)), tax: round2(own + amountsOf(onGifts.map(gift => ({ amount: gift.tax })))) }];
    });

    // What the survivor has of each thing; sums of money left by the will make their part worth that much less
    const partner = receipts.find(({ personId }) => personId === PARTNER);
    const mine = partner?.poolPart ?? 0;
    const partOf = (id: string): number => (joint.some(asset => asset.id === id) ? 1
        : sum(legacies.filter(({ personId, assetId }) => personId === PARTNER && assetId === id).map(({ kept }) => kept)) + mine * (1 - leftOut(id)));
    const cash = mine * (joined - amountsOf(sums)) + amountsOf(sums.filter(({ personId }) => personId === PARTNER)) + amountsOf(payouts.filter(({ personId }) => personId === PARTNER))
        - (heirs.find(({ personId }) => personId === PARTNER)?.tax ?? 0) - shortfall;
    const known = new Set(heirs.map(({ personId }) => personId));
    const warning = (when: boolean, key: string, params?: EstateNote['params']): EstateNote[] => (when ? [{ key, tone: 'warning', ...(params ? { params } : {}) }] : []);
    const info = (when: boolean, key: string, params?: EstateNote['params']): EstateNote[] => (when ? [{ key, ...(params ? { params } : {}) }] : []);
    return {
        figures: [
            { key: 'owned', amount: round2(owned) },
            ...linesOf([
                { key: 'pensions', amount: pensions }, { key: 'debts', amount: -debts }, { key: 'relief', amount: -sum(held.map(asset => asset.net * rateOf(asset.kind))) },
                { key: 'toPartner', amount: -taxableOf('partner') }, { key: 'toCharity', amount: -charity }, { key: 'homeBand', amount: -usedBand }, { key: 'threshold', amount: -usedThreshold },
            ]),
            { key: 'taxedAt', amount: round2(taxed), params: { rate } },
            ...linesOf([{ key: 'gifts', amount: sum(given.map(({ counted }) => counted)) }, { key: 'outside', amount: amountsOf(payouts.filter(payout => !counts(payout))) }]),
        ],
        heirs,
        total: round2(sum(heirs.map(({ total }) => total))),
        tax: round2(tax + sum(taxedGifts.map(gift => gift.tax))),
        notes: [
            ...warning(owned < debts, 'debtsExceed'),
            ...warning(!lawKnown(view.region), 'regionLaw'),
            ...warning(legacies.some(({ kept }) => kept < 1), 'legaciesReduced', { free: Math.round(net) }),
            ...warning(choice?.id === 'nothing' && !choice.needsDeed, 'partnerNothing'),
            ...warning(Boolean(choice?.needsDeed), 'willNeeded'),
            ...warning(rest > 0 && parts.length === 0, 'noHeir'),
            ...warning(view.people.some(({ id, relation, step, deceased }) => relation === 'child' && step && !deceased && !known.has(id)), 'stepChildren'),
            ...info(joint.length > 0, 'jointPasses'),
            ...warning(sole.some(({ partnerPart }) => partnerPart > 0), 'ownedInShares'),
            ...info(taper > 0 && held.some(isHome), 'homeBandTapered', { above: estates.residenceTaperAbove.value }),
            ...info(generous && taxed > 0, 'charityRate', { rate }),
            ...info(capped !== null, 'reliefCap', { cap: capped ?? 0 }),
            ...warning(!pensionsCount && payouts.some(({ kind }) => kind === 'pension'), 'pensionsWillCount', { date: estates.pensionsCount.start }),
            ...info(tax > 0 && heirs.filter(heir => !heir.exempt && heir.total > 0).length > 1, 'taxShared'),
        ],
        survivor: {
            parts: Object.fromEntries([...held.map(({ id }) => [id, partOf(id)] as const), ...owed.map(({ id, assetId }) => [id, assetId && held.some(asset => asset.id === assetId) ? partOf(assetId) : mine] as const)]),
            cash: round2(cash),
        },
        ...(closeHome > 0 ? { homeToFamily: round2(closeHome / sum(homes.map(home => home.net)) * sum(homes.map(home => home.gross))) } : {}),
        ...(view.partner && isUnited(view.union) ? { unusedBands: { threshold: Math.min(1, (threshold - usedThreshold) / rules.estateThreshold.value), home: Math.min(1, (homeBand - usedBand) / estates.residenceBand.value) } } : {}),
    };
}

/** What HMRC's own questions ask, in their order and in whole pounds. They give the value of the estate, not the tax. */
function official(view: EstateView, { heirs, homeToFamily = 0 }: DeathEstimate): OfficialCheck {
    const { params } = registryRules('UK', taxYearContaining('UK', view.day));
    const pensionsCount = view.day >= params.estates.pensionsCount.start;
    const pounds = (amounts: readonly number[]): number => Math.round(sum(amounts));
    const owned = (kinds: readonly EstateAssetKind[]): number => pounds(view.assets.filter(({ kind }) => kinds.includes(kind)).map(({ value, part }) => value * part));
    // A contract that pays nobody is in the estate, and so is a pension once the law counts it
    const counted = view.contracts.filter(contract => (contract.kind === 'pension' && pensionsCount) || receiversOf(contract, view).length === 0);
    const land = new Set(view.assets.filter(({ kind }) => LAND.includes(kind)).map(({ id }) => id));
    const owed = (onLand: boolean): number => pounds(view.debts.filter(({ insured, assetId }) => !insured && land.has(assetId ?? '') === onLand).map(({ amount, part }) => amount * part));
    const exempt = exemptIn(view);
    const isCounted = ({ key }: EstateLine): boolean => key !== 'lifeInsurance' && (key !== 'pension' || pensionsCount);
    const left = (reason: 'partner' | 'charity'): number => pounds(heirs.filter(({ personId }) => exempt(personId) === reason).flatMap(({ received }) => received.filter(isCounted).map(({ amount }) => amount)));

    const values: Record<string, number> = {
        property: owned(LAND), homeToFamily: Math.round(homeToFamily), money: owned(['savings']), belongings: owned(['movables']), shares: owned(['investments', 'tax_free', 'business', 'market_shares']),
        other: owned(['crypto', 'other']) + pounds(counted.map(({ value }) => value)),
        mortgages: owed(true), debts: owed(false), gifts: pounds(countedGifts(view, params).given.map(gift => gift.counted)),
        unused: Math.round((view.unusedBands?.threshold ?? 0) * params.gifts.estateThreshold.value), partner: left('partner'), charity: left('charity'),
    };
    const net = values.property + values.money + values.belongings + values.shares + values.other + values.gifts - values.mortgages - values.debts;
    const allToPartner = values.partner > 0 && values.partner >= net;
    return {
        url: ESTATE_CHECKER,
        answers: ESTATE_QUESTIONS.flatMap(({ key, say }): NonNullable<OfficialCheck['answers']> => {
            if (key === 'day') return [{ key, value: view.day }];
            if (!key || !values[key]) return [];
            return [key === 'partner' && allToPartner ? { key: 'allToPartner', say: 'yes' } : { key, ...(say ? { say } : {}), value: values[key] }];
        }),
        result: Math.max(0, net - values.unused - values.partner - values.charity),
    };
}

export const ukEstate: Omit<EstateSpec, 'kinds' | 'ways' | 'levers' | 'dates' | 'tasks'> = {
    regimes: [],
    assetKinds: ['home', 'property', 'savings', 'investments', 'tax_free', 'crypto', 'business', 'farmland', 'woodland', 'market_shares', 'movables', 'other'],
    assetQuestions: { investments: 'gain', crypto: 'gain', property: 'gain' },
    // Giving is selling: the least gain first
    givenFirst: ({ value, gain = 0 }) => gain / value,
    accountAssets: { ISA: 'tax_free', LISA: 'tax_free' },
    contractKinds: ['pension', 'life_insurance'],
    contractAccounts: { SIPP: 'pension' },
    objects: 'movables',
    questions: ['spouseLegacy', 'unusedBands'],
    words: ['estate', 'executor', 'probate', 'threshold', 'trust', 'solicitor'],
    questionParams: day => ({ giftYears: registryRules('UK', taxYearContaining('UK', day)).params.gifts.forgottenAfter.value }),
    partnerChoices,
    estimate,
    official,
};
