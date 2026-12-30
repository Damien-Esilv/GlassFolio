/**
 * Ways to pay less on an estate in France, worked out for a file (Epic E60 — TGLA-434, TGLA-437): gifts within the
 * allowances, a home given without its use, shares of a family company, life insurance, what the partner is left,
 * adoption, an inventory (CGI, art. 669, 751, 757 B, 764, 779, 786, 790 B, 790 G and 990 I). Each one is the file as it
 * would be then; `estateWays.ts` says what each is. Every figure comes from the registry.
 */
import {
    PARTNER, shareOf,
    type EstateAsset, type EstateAssetKind, type EstateFile, type EstateGiven, type EstateGiver, type EstateLever, type EstateLeverContext, type EstateSide, type EstateView, type FamilyMember,
} from '../../estate/estate';
import { bestShares, coinKeys, gainIn, givingMoney, givingThing, inParts, lessMoney, onceUnited, ownersOf, givenIn, paying, within, withGifts, type GivenBy } from '../../estate/estateSavings';
import { childrenOf, sum } from '../../estate/family';
import { amountsOf, receiversOf } from '../../estate/sharing';
import { ADULT_AGE, ageOn } from '../../household/household';
import { registryRules } from '../../registry/loadRegistry';
import { rateAfter, type FrParams } from '../../registry/schema';
import { giftsTo, payoutsOf, reliefOn, tieWith, usedByGifts } from './estate';
import { addGift, familyCashOn, giftAllowance, instalmentsOf } from './estateDuties';
import { partnerChoices } from './heirs';
import { scaleTax } from './incomeTax';
import { frFlatTaxRate } from './levers';

type Lever = (context: EstateLeverContext, params: FrParams) => EstateLever[];

/** Land and buildings, whose deeds are taxed */
const isLand = (kind: EstateAssetKind): boolean => ['home', 'property', 'farmland', 'woodland'].includes(kind);

const making = (givers: readonly EstateGiver[], given: (giver: EstateGiver) => GivenBy['given']): GivenBy[] =>
    givers.map(giver => ({ giver, given: given(giver) })).filter(gift => gift.given.length > 0);

/** Living relatives of the one who gives */
const relatives = ({ people }: EstateView, relations: ReadonlyArray<FamilyMember['relation']>): FamilyMember[] =>
    people.filter(({ relation, step, deceased }) => relations.includes(relation) && !step && !deceased);

const allowanceLeft = ({ view }: EstateGiver, personId: string, params: FrParams): number => {
    const tie = tieWith(view, personId);
    return Math.max(0, giftAllowance(tie, params) - usedByGifts(view, personId, tie, params).allowance);
};

/** What each heir can still be given without tax */
const freeForHeirs = (giver: EstateGiver, params: FrParams): EstateGiven[] => giver.heirs.map(({ personId }) => ({ personId, amount: allowanceLeft(giver, personId, params) }));

/** Allowances are used again after this long */
const renewed = ({ gifts }: FrParams): EstateLever['after'] => ({ count: gifts.renewalAfter.value, unit: 'years' });

const freeGifts = (givers: readonly EstateGiver[], params: FrParams): GivenBy[] => making(givers, giver => within(freeForHeirs(giver, params), giver.liquid));

const allowance: Lever = ({ file, day, givers }, params) => {
    const gifts = freeGifts(givers, params);
    return gifts.length === 0 ? [] : [{ id: 'allowance', ...givenIn(gifts), after: renewed(params), file: givingMoney(file, gifts, { date: day }) }];
};

/** Who receives an investment, or coins, starts from its value on that day: the gain before it is never taxed (CGI, art. 150-0 D, 1 and 150 VH bis). */
const giveGains: Lever = ({ givers }, params) => {
    const gifts = freeGifts(givers.map(giver => ({ ...giver, invested: giver.invested.filter(({ kind }) => kind !== 'tax_free') })).map(giver => ({ ...giver, liquid: Math.min(giver.liquid, sum(giver.invested.map(({ value }) => value))) })), params);
    const gain = sum(gifts.map(({ giver, given }) => gainIn(giver.invested, amountsOf(given))));
    return gain <= 0 ? [] : [{ id: 'giveGains', here: { amount: sum(gifts.map(({ given }) => amountsOf(given))), gain }, avoids: Math.round(gain * frFlatTaxRate(params)) }];
};

/** Descendants; nieces and nephews only without any (CGI, art. 790 G). Those under age have to wait. */
export function familyOf(view: EstateView): FamilyMember[] {
    const below = relatives(view, ['child', 'grandchild', 'great_grandchild']);
    return below.length > 0 ? below : relatives(view, ['niece_nephew']);
}
const familyReceivers = ({ view }: EstateGiver): FamilyMember[] => familyOf(view).filter(({ birthDate }) => !birthDate || ageOn(birthDate, view.day) >= ADULT_AGE);

const familyCash: Lever = ({ file, day, givers }, params) => {
    const { limit, beforeAge } = familyCashOn(day, params);
    const gifts = making(givers.filter(({ view }) => !view.birthDate || ageOn(view.birthDate, day) < beforeAge), giver => within(
        familyReceivers(giver).map(({ id }) => ({ personId: id, amount: Math.max(0, limit - usedByGifts(giver.view, id, tieWith(giver.view, id), params).familyCash) })), giver.savings,
    ));
    return gifts.length === 0 ? [] : [{
        id: 'familyCash', ...givenIn(gifts), ...(limit > params.gifts.familyCash.value ? { here: { raised: limit } } : {}), file: givingMoney(file, gifts, { date: day, familyCash: true }),
    }];
};

/** Taxed at a rate of their own, that who gives can pay, and never recalled: nothing of them is left in the file. */
const reducedGift: Lever = ({ file, givers }, { reducedGifts }) => {
    if (!reducedGifts) return [];
    const { limit, rate } = reducedGifts;
    const gifts = making(givers, giver => within(familyReceivers(giver).map(({ id }) => ({ personId: id, amount: limit.value })), giver.savings / (1 + rate.value)));
    const taxes = gifts.map(({ giver, given }) => ({ giver, tax: Math.round(amountsOf(given) * rate.value) }));
    return gifts.length === 0 ? [] : [{
        id: 'reducedGift', ...givenIn(gifts), cost: sum(taxes.map(({ tax }) => tax)),
        file: paying(gifts.reduce((current, { giver, given }) => lessMoney(current, giver, amountsOf(given)), file), taxes),
    }];
};

const grandchildren: Lever = ({ file, day, givers }, params) => {
    const gifts = making(givers, giver => within(relatives(giver.view, ['grandchild', 'great_grandchild']).filter(({ id }) => !giver.heirs.some(({ personId }) => personId === id))
        .map(({ id }) => ({ personId: id, amount: allowanceLeft(giver, id, params) })), giver.liquid));
    return gifts.length === 0 ? [] : [{ id: 'grandchildren', ...givenIn(gifts), file: givingMoney(file, gifts, { date: day }) }];
};

/** What a deed of gift costs: the notaire on all of the value, then the land taxes on what is given of a property (Code de commerce, art. A444-67; CGI, art. 791 and 1647) */
const deedFees = (kind: EstateAssetKind, whole: number, given: number, { notary }: FrParams): Pick<EstateLever, 'fees'> => {
    if (!notary) return {};
    const { givenMoney, givenProperty, landTax, landTaxCollection, landRegister } = notary;
    return { fees: Math.round(isLand(kind) ? scaleTax(whole, givenProperty.value) + given * (landTax.value * (1 + landTaxCollection.value) + landRegister.value) : scaleTax(whole, givenMoney.value)) };
};

/** Things given by a deed to those who would inherit them; `taxable`: the part the duties count, now. Who gives pays them when they have the money: it is no gift. */
function deedOf(context: EstateLeverContext, asset: EstateAsset, params: FrParams, taxable: (giver: EstateGiver) => number, duties: (due: number) => number = due => due) {
    const { file, day } = context;
    const owners = ownersOf(context, asset);
    if (owners.some(({ view, heirs }) => !view.birthDate || heirs.length === 0 || heirs.some(({ personId }) => personId === PARTNER))) return null;
    const gifts = making(owners, giver => inParts(giver.heirs, asset.value * shareOf(asset, file, giver.side) * taxable(giver)));
    const taxes = gifts.map(({ giver, given }) => ({ giver, tax: sum(given.map(({ personId, amount }) =>
        duties(addGift(tieWith(giver.view, personId), giftsTo(giver.view, personId), { date: day, amount, familyCash: false }, params).duty))) }));
    const cost = sum(taxes.map(({ tax }) => tax));
    const value = sum(gifts.map(({ given }) => amountsOf(given)));
    const given = givingThing(file, asset, gifts, { date: day });
    return { gifts, value, lever: { about: [asset.id], ...(cost > 0 ? { cost } : {}), file: paying(given, taxes.filter(({ giver, tax }) => tax <= giver.savings)) } };
}

/** Something given without its use: only the bare ownership is taxed, now; the use ends without any tax. */
const bareOf = (id: string, kinds: readonly EstateAssetKind[]): Lever => (context, params) => {
    const { file, day } = context;
    const { byAge, givenBefore } = params.usufruct;
    return file.assets.filter(({ kind, value }) => kinds.includes(kind) && value > 0).flatMap((asset): EstateLever[] => {
        const deed = deedOf(context, asset, params, ({ view }) => 1 - rateAfter(byAge, ageOn(view.birthDate ?? day, day)));
        return deed ? [{ id, ...deed.lever, ...givenIn(deed.gifts), after: { count: givenBefore.value, unit: 'months' }, here: { value: deed.value }, ...deedFees(asset.kind, asset.value, deed.value, params) }] : [];
    });
};

/** What the duties leave out of a business, of land or of woods once the family commits: the most it can save, as they decide. */
const committing = (id: string, kind: EstateAssetKind): Lever => ({ file }, params) => {
    const about = file.assets.filter(asset => asset.kind === kind && asset.value > 0 && !asset.committed && reliefOn({ kind, committed: true }, params) > 0).map(asset => asset.id);
    return about.length === 0 ? [] : [{ id, about, upTo: true, file: { ...file, assets: file.assets.map(asset => (about.includes(asset.id) ? { ...asset, committed: true } : asset)) } }];
};

/** A business given outright before an age: what the commitment leaves to tax pays half of the duties (CGI, art. 790). */
const businessGift: Lever = (context, params) => {
    const { reliefs } = params;
    const { file, day, givers } = context;
    if (!reliefs || givers.some(({ view }) => !view.birthDate || ageOn(view.birthDate, day) >= reliefs.businessGiftBeforeAge.value)) return [];
    return file.assets.filter(({ kind, value }) => kind === 'business' && value > 0).flatMap((asset): EstateLever[] => {
        const deed = deedOf(context, asset, params, () => 1 - reliefs.business.value, due => Math.round(due * (1 - reliefs.businessGift.value)));
        if (!deed) return [];
        const { given, from } = givenIn(deed.gifts);
        return [{ id: 'businessGift', ...deed.lever, upTo: true, from, given: given.map(({ personId, amount }) => ({ personId, amount: Math.round(amount / (1 - reliefs.business.value)) })), ...deedFees(asset.kind, asset.value, 0, params) }];
    });
};

const payLater: Lever = ({ givers: [{ view }], deaths: { first } }, params) => (first.tax > 0 ? [{ id: 'payLater', here: instalmentsOf(first.tax, view, params) }] : []);

/**
 * Properties to let brought into a company, whose shares are given within the allowances. Whoever pays their loans goes
 * on doing so, and gives no more than what is left once they are paid: a company that takes a loan over is taxed on it.
 * The main home would lose its reduction there, and what a will leaves to someone stays theirs.
 */
const company: Lever = ({ file, day, givers }, params) => {
    const willed = new Set(Object.values(file.wishes).flatMap(({ legacies = [] }) => legacies.map(({ assetId }) => assetId)));
    const brought = file.assets.filter(({ id, kind, value }) => kind === 'property' && value > 0 && !willed.has(id));
    const worthTo = (side: EstateSide): number => sum(brought.map(asset => asset.value * shareOf(asset, file, side)));
    const owedBy = (side: EstateSide): number => sum(file.debts.filter(({ assetId }) => brought.some(({ id }) => id === assetId)).map(debt => debt.amount * shareOf(debt, file, side)));
    const gifts = making(givers.filter(({ heirs }) => heirs.every(({ personId }) => personId !== PARTNER)), giver => within(freeForHeirs(giver, params), Math.max(0, worthTo(giver.side) - owedBy(giver.side))));
    if (gifts.length === 0) return [];
    const kept = givers.map(({ side }): EstateAsset => ({
        id: `company-${side}`, kind: 'other', label: '', owner: side, value: worthTo(side) - sum(gifts.filter(({ giver }) => giver.side === side).map(({ given }) => amountsOf(given))),
    }));
    return [{
        id: 'company', ...givenIn(gifts), after: renewed(params),
        file: withGifts({ ...file, assets: [...file.assets.filter(asset => !brought.includes(asset)), ...kept.filter(({ value }) => value > 0)] }, gifts, { date: day }),
    }];
};

/** Money moved into a contract that names the heirs. */
const insured = (file: EstateFile, gifts: readonly GivenBy[], late: boolean): EstateFile => gifts.reduce((current, { giver, given }) => {
    const value = amountsOf(given);
    return {
        ...lessMoney(current, giver, value),
        contracts: [...current.contracts, {
            id: `insured-${giver.side}`, kind: 'life_insurance' as const, label: '', holder: giver.side, value, contributions: value, ...(late ? { lateContributions: value } : {}),
            beneficiaries: given.map(({ personId, amount }) => ({ personId, share: amount / value })),
        }],
    };
}, file);

/** What each heir can still receive from contracts without the levy (CGI, art. 990 I) */
function freeOfLevy({ view, heirs }: EstateGiver, params: FrParams): GivenBy['given'] {
    const { payouts } = payoutsOf(view, params);
    return heirs.map(({ personId }) => ({ personId, amount: Math.max(0, params.lifeInsurance.deathAllowancePerBeneficiary.value - sum(payouts.filter(payout => payout.personId === personId).map(({ early }) => early))) }));
}

const insurance: Lever = ({ file, day, givers }, params) => {
    const isOld = ({ view }: EstateGiver): boolean => view.birthDate !== undefined && ageOn(view.birthDate, day) >= params.lifeInsurance.premiumsBeforeAge.value;
    const early = making(givers.filter(giver => giver.view.birthDate && !isOld(giver)), giver => within(freeOfLevy(giver, params), giver.savings));
    const late = making(givers.filter(isOld), ({ view, heirs, savings }) => {
        const used = sum(payoutsOf(view, params).payouts.filter(({ personId }) => personId !== PARTNER).map(({ lateContributions }) => lateContributions));
        return inParts(heirs, Math.min(savings, Math.max(0, params.estates.lateContributionsAllowance.value - used)));
    });
    return [
        ...(early.length > 0 ? [{ id: 'insuranceEarly', ...givenIn(early), file: insured(file, early, false) }] : []),
        ...(late.length > 0 ? [{ id: 'insuranceLate', ...givenIn(late), file: insured(file, late, true) }] : []),
    ];
};

/** Contracts that pay the spouse: the heirs named for what they can have free of the levy, the spouse for the rest. */
const nameHeirs: Lever = ({ file, givers }, params) => {
    const named = new Map<string, NonNullable<EstateFile['contracts'][number]['beneficiaries']>>();
    for (const giver of givers) {
        let free = freeOfLevy(giver, params);
        for (const contract of giver.view.contracts.filter(({ kind, value, split }) => kind !== 'pension_account' && value > 0 && !split)) {
            const receivers = receiversOf(contract, giver.view);
            const theirs = contract.value * (receivers.find(({ personId }) => personId === PARTNER)?.share ?? 0);
            const given = within(free, theirs);
            if (given.length === 0) continue;
            free = free.map(({ personId, amount }) => ({ personId, amount: amount - amountsOf(given.filter(gift => gift.personId === personId)) }));
            named.set(contract.id, [
                ...receivers.filter(({ personId }) => personId !== PARTNER), { personId: PARTNER, share: (theirs - amountsOf(given)) / contract.value },
                ...given.map(({ personId, amount }) => ({ personId, share: amount / contract.value })),
            ]);
        }
    }
    return named.size === 0 ? [] : [{ id: 'nameHeirs', file: { ...file, contracts: file.contracts.map(contract => ({ ...contract, ...(named.has(contract.id) ? { beneficiaries: named.get(contract.id) } : {}) })) } }];
};

/** The spouse has the use of the money, and the children the rest: it is not in the estate of the second one who dies. */
const splitClause: Lever = ({ file, givers }) => {
    const shared = givers.filter(({ view }) => view.partner?.birthDate && childrenOf(view.people).length > 0).flatMap(({ view }) =>
        view.contracts.filter(contract => contract.kind !== 'pension_account' && !contract.split && contract.value > 0 && receiversOf(contract, view).some(({ personId }) => personId === PARTNER)).map(({ id }) => id));
    return shared.length === 0 ? [] : [{ id: 'splitClause', file: { ...file, contracts: file.contracts.map(contract => (shared.includes(contract.id) ? { ...contract, split: true } : contract)) } }];
};

/** A civil partner has nothing without a will (Code civil, art. 515-6): worth saying whatever it saves. */
const partnerShare: Lever = context => {
    const married = context.file.union === 'married';
    return bestShares(context, partnerChoices(context.givers[0].view)).map(({ option, file }) => ({
        id: married ? option.needsDeed ? 'spouseDeed' : 'spouseShare' : 'civilWill', choice: option.id, decides: 'partnerShare', protects: !married || file.aims?.first === 'partner', file,
    }));
};

const union: Lever = ({ file }) => {
    const united = onceUnited(file, 'separation');
    return united ? [{ id: 'union', protects: true, file: united }] : [];
};

/** Everything goes to the survivor, outside the estate (Code civil, art. 1524 and 1526): it protects them at the children's expense, so only for a couple who asks for it. */
const universal: Lever = ({ file }) => (file.aims?.first === 'partner' && file.union === 'married' && file.regime !== 'universal' ? [{ id: 'universal', decides: 'partnerShare', protects: true, file: { ...file, regime: 'universal' } }] : []);

/** The child of a spouse, once adopted, inherits and is taxed like the others (CGI, art. 786, 1°). */
const adoption: Lever = ({ file }) => {
    const adopted = file.union === 'married' ? file.people.filter(({ relation, of = 'main', deceased }) => relation === 'child' && of !== 'both' && !deceased).map(({ id }) => id) : [];
    return adopted.length === 0 ? [] : [{ id: 'adoption', about: adopted, file: { ...file, people: file.people.map(person => (adopted.includes(person.id) ? { ...person, of: 'both' } : person)) } }];
};

/** Without an inventory, furniture is a part of everything else: what it really is worth is not known here. */
const inventory: Lever = ({ file, deaths: { first, second } }) => {
    const amount = sum([first, second].flatMap(death => death?.figures.filter(({ key }) => key === 'movables').map(line => line.amount) ?? []));
    return amount <= 0 ? [] : [{ id: 'inventory', upTo: true, here: { amount }, file: { ...file, assets: [...file.assets, { id: 'inventory', kind: 'movables', label: '', value: 0, owner: file.partner ? 'both' : 'main' }] } }];
};

const LEVERS: readonly Lever[] = [
    allowance, familyCash, reducedGift, grandchildren, bareOf('bare', ['home', 'property']), company, insurance, nameHeirs, partnerShare, union, universal, adoption, inventory,
    giveGains, bareOf('barePortfolio', ['investments']), splitClause, committing('business', 'business'), businessGift, committing('lease', 'farmland'), committing('forest', 'woodland'), coinKeys, payLater,
];

export function frEstateLevers(context: EstateLeverContext): EstateLever[] {
    const { params } = registryRules('FR', context.day.slice(0, 4));
    return LEVERS.flatMap(lever => lever(context, params));
}
