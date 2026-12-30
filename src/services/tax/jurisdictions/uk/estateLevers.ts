/**
 * Ways to pay less Inheritance Tax, worked out for a file (Epic E60 — TGLA-434, TGLA-441): gifts of money or of a
 * property to let, a tenth to a charity, the home left to children, a marriage, and what is only explained, with its
 * figures: gains, ISAs, a business, a home that was sold, pensions from April 2027 (Inheritance Tax Act 1984, s. 3A, 8D,
 * 18 to 21 and Sch. 1A; Taxation of Chargeable Gains Act 1992, s. 17, 62 and 281). Each one is the file as it would be
 * then; `estateWays.ts` says what each is. Every figure comes from the registry.
 */
import { taxYearContaining } from '../../core/taxYear';
import { round2 } from '../../engine/report';
import { isUnited, LIQUID_KINDS, otherSide, shareOf, totalTax, type DeathEstimate, type EstateAsset, type EstateAssetKind, type EstateEstimate, type EstateFile, type EstateGiver, type EstateLever, type EstateLeverContext, type EstateSide } from '../../estate/estate';
import { bestShares, coinKeys, gainIn, gainOf, givingMoney, givingThing, inParts, lessMoney, onceUnited, ownersOf, givenIn, paying, type GivenBy } from '../../estate/estateSavings';
import { sum } from '../../estate/family';
import { amountsOf } from '../../estate/sharing';
import { ADULT_AGE, ageOn } from '../../household/household';
import { registryRules } from '../../registry/loadRegistry';
import type { UkParams } from '../../registry/schema';
import { CLOSE, countedGifts, partnerChoices } from './estate';
import { BUILDINGS, SHARES } from './estateWays';
import { scheduleRateAt } from './taxBands';

type Lever = (context: EstateLeverContext, params: UkParams) => EstateLever[];

/** What a relief lowers, and what gives tax back when it is sold at a loss after a death */
const RELIEVED: ReadonlySet<EstateAssetKind> = new Set<EstateAssetKind>(['business', 'farmland', 'market_shares']);
const CAN_LOSE: ReadonlySet<EstateAssetKind> = new Set([...SHARES, ...BUILDINGS]);

const figure = ({ figures }: DeathEstimate, key: string): number => figures.find(line => line.key === key)?.amount ?? 0;
const deathsOf = ({ file, givers: [{ side }] }: EstateLeverContext, { first, second }: EstateEstimate): Array<{ side: EstateSide; death: DeathEstimate }> =>
    [{ side, death: first }, ...(second && file.partner ? [{ side: otherSide(side), death: second }] : [])];
const giving = (givers: readonly EstateGiver[], amountOf: (giver: EstateGiver) => number): GivenBy[] =>
    givers.map(giver => ({ giver, given: inParts(giver.heirs, amountOf(giver)) })).filter(({ given }) => given.length > 0);

/** Capital Gains Tax on this much gain of one of them, at the higher rate. What is free of it is so once a year, whatever the steps of a plan. */
function taxOnGain({ file, day }: EstateLeverContext, side: EstateSide, gain: number, { capitalGains }: UkParams): number {
    const free = Math.max(0, capitalGains.annualExemptAmount.value - (file.gainsTaxed?.[side] ?? 0));
    return round2(Math.max(0, gain - free) * scheduleRateAt(capitalGains.higherRate, day));
}

/** Gifts that gained count as sales: that tax is due now. Who gives pays it when they have that much beyond what they keep, and it leaves the estate too; else the family has to find it. */
function sold(context: EstateLeverContext, given: EstateFile, sales: ReadonlyArray<{ giver: EstateGiver; gain: number }>, params: UkParams): Pick<EstateLever, 'cost' | 'file'> {
    const taxes = sales.map(({ giver, gain }) => ({ giver, tax: taxOnGain(context, giver.side, gain, params) }));
    const cost = round2(sum(taxes.map(({ tax }) => tax)));
    const gainsTaxed = sales.reduce<NonNullable<EstateFile['gainsTaxed']>>((all, { giver: { side }, gain }) => ({ ...all, [side]: (all[side] ?? 0) + gain }), context.file.gainsTaxed ?? {});
    return { ...(cost > 0 ? { cost } : {}), file: { ...paying(given, taxes.filter(({ giver, tax }) => tax <= giver.liquid)), gainsTaxed } };
}

/** The gain in a gift: money goes first, then investments */
const gainGiven = ({ savings, invested }: EstateGiver, amount: number): number => gainIn(invested, Math.max(0, amount - savings));

/** What can be given out of this much when the tax on its gains comes out of it too. A smaller gift lowers that tax, by less each time: this many rounds settle it, never above. */
const ROUNDS = 21;
const netOfTax = (context: EstateLeverContext, giver: EstateGiver, amount: number, params: UkParams): number =>
    Array.from({ length: ROUNDS }).reduce<number>(gift => amount - taxOnGain(context, giver.side, gainGiven(giver, gift), params), amount);

/** Gifts of money, then of investments, and the file once they are made. */
function given(context: EstateLeverContext, gifts: readonly GivenBy[], params: UkParams): Pick<EstateLever, 'given' | 'from' | 'cost' | 'file'> {
    const sales = gifts.map(({ giver, given: parts }) => ({ giver, gain: gainGiven(giver, amountsOf(parts)) }));
    return { ...givenIn(gifts), ...sold(context, givingMoney(context.file, gifts, { date: context.day }), sales, params) };
}

/** What the law forgets of a gift, once this long has passed */
const forgotten = ({ gifts }: UkParams): EstateLever['after'] => ({ count: gifts.forgottenAfter.value, unit: 'years' });

const annual: Lever = (context, params) => {
    const gifts = giving(context.givers, giver => Math.min(netOfTax(context, giver, giver.liquid, params), countedGifts(giver.view, params).exemptionLeft));
    return gifts.length === 0 ? [] : [{ id: 'annual', ...given(context, gifts, params) }];
};

/** As much as is taxed when they have it, a pound over rather than a penny short */
const sevenYears: Lever = (context, params) => {
    const { givers } = context;
    const after = forgotten(params);
    const taxed = sum(deathsOf(context, context.deathsIn(after)).map(({ death }) => figure(death, 'taxedAt')));
    const liquid = sum(givers.map(giver => giver.liquid));
    const useful = liquid > taxed ? taxed / liquid : 1;
    const gifts = giving(givers, giver => {
        const [most, enough] = [1, useful].map(part => netOfTax(context, giver, giver.liquid * part, params));
        return Math.min(most, Math.ceil(enough - 1e-6));
    });
    return gifts.length === 0 ? [] : [{ id: 'sevenYears', ...given(context, gifts, params), after }];
};

const toLet = ({ assets }: EstateFile): EstateAsset[] => assets.filter(({ kind }) => kind === 'property');

/** A property to let given for good, with its rents and its loan, to heirs who are of age: nobody else can own one. */
const letGift: Lever = (context, params) => {
    const { file, day } = context;
    return toLet(file).flatMap((asset): EstateLever[] => {
        const loans = file.debts.filter(({ assetId }) => assetId === asset.id);
        const left = { ...file, debts: file.debts.filter(debt => !loans.includes(debt)) };
        const owners = ownersOf(context, asset);
        const gifts = giving(owners, ({ side }) => (asset.value - amountsOf(loans)) * shareOf(asset, file, side));
        const isOfAge = (personId: string): boolean => file.people.some(({ id, birthDate }) => id === personId && (!birthDate || ageOn(birthDate, day) >= ADULT_AGE));
        if (gifts.length < owners.length || !gifts.every(gift => gift.given.every(({ personId }) => isOfAge(personId)))) return [];
        const sale = sold(context, givingThing(left, asset, gifts, { date: day }), owners.map(giver => ({ giver, gain: gainOf(asset, file, giver.side) })), params);
        const said: Pick<EstateLever, 'say' | 'here'> = asset.gain === undefined ? { say: 'unknown', here: {} } : sale.cost ? { here: { gain: asset.gain } } : {};
        return [{ id: 'letGift', about: [asset.id], ...said, ...givenIn(gifts), ...sale, after: forgotten(params) }];
    });
};

/** A tenth of what is above the threshold, the band of the home put aside (IHTM45009); in the will of whoever's death pays. */
const charity: Lever = (context, { estates: { charityShare } }) => {
    const { file, taxOf, deaths } = context;
    const known = file.people.find(({ relation }) => relation === 'charity');
    const id = known?.id ?? 'charity';
    const left = deathsOf(context, deaths).filter(({ death }) => death.tax > 0).map(({ side, death }) => {
        const already = -figure(death, 'toCharity');
        return { side, amount: Math.ceil(charityShare.value * (figure(death, 'taxedAt') - figure(death, 'homeBand') + already) - already) };
    }).filter(({ amount }) => amount > 0);
    if (left.length === 0) return [];
    const willed = left.reduce<EstateFile>((current, { side, amount }) => {
        const wish = current.wishes[side] ?? {};
        return { ...current, wishes: { ...current.wishes, [side]: { ...wish, legacies: [...(wish.legacies ?? []), { id: `charity-${side}`, personId: id, amount }] } } };
    }, known ? file : { ...file, people: [...file.people, { id, name: '', relation: 'charity' }] });
    const amount = sum(left.map(legacy => legacy.amount));
    // What the others lose or gain: completing a legacy can cost less than the tax it saves
    const less = round2(amount - totalTax(deaths) + taxOf(willed));
    const said: Pick<EstateLever, 'say' | 'here'> = less < 0 ? { say: 'complete', here: { amount, more: -less } } : { here: { amount, less } };
    return [{ id: 'charity', ...said, away: amount, file: willed }];
};

/** A will that leaves the home to someone else loses the band children give it. */
const home: Lever = ({ file, givers }) => {
    const homes = new Set(file.assets.filter(({ kind }) => kind === 'home').map(({ id }) => id));
    const kept = givers.filter(({ view }) => view.people.some(({ relation, step, deceased }) => CLOSE.has(relation) && !step && !deceased)).flatMap(({ side, view }) => {
        const { legacies = [] } = file.wishes[side] ?? {};
        const close = legacies.filter(({ assetId, personId }) => !assetId || !homes.has(assetId) || view.people.some(({ id, relation }) => id === personId && CLOSE.has(relation)));
        return close.length < legacies.length ? [[side, { ...file.wishes[side], legacies: close }] as const] : [];
    });
    return kept.length === 0 ? [] : [{ id: 'home', here: {}, file: { ...file, wishes: { ...file.wishes, ...Object.fromEntries(kept) } } }];
};

const union: Lever = ({ file }) => {
    const united = onceUnited(file);
    return united ? [{ id: 'ukUnion', protects: true, file: united }] : [];
};

const will: Lever = context => {
    const [best] = bestShares(context, partnerChoices(context.givers[0].view));
    return best ? [{ id: 'ukWill', choice: best.option.id, decides: 'partnerShare', protects: context.file.aims?.first === 'partner', file: best.file }] : [];
};

/** The same estate once unused pensions count. */
const pensions: Lever = ({ file, day, deaths, taxOf }, { estates: { pensionsCount: { start } } }) => {
    const more = day < start && file.contracts.some(({ kind }) => kind === 'pension') ? round2(taxOf(file, start) - totalTax(deaths)) : 0;
    return more > 0 ? [{ id: 'pensions', here: { more } }] : [];
};

/** A death wipes out what a gift or a sale would tax (Taxation of Chargeable Gains Act 1992, s. 62). */
const keepGains: Lever = (context, params) => {
    const { file, givers } = context;
    const gains = givers.map(({ side, invested }) => ({ side, gain: sum([...invested.map(({ gain }) => gain), ...toLet(file).map(asset => gainOf(asset, file, side))]) }));
    const avoids = round2(sum(gains.map(({ side, gain }) => taxOnGain(context, side, gain, params))));
    return avoids > 0 ? [{ id: 'keepGains', here: { gain: sum(gains.map(({ gain }) => gain)) }, avoids, whileKept: true }] : [];
};

const ownedBy = (file: EstateFile, side: EstateSide, kinds: ReadonlySet<EstateAssetKind>): number =>
    sum(file.assets.filter(({ kind }) => kinds.has(kind)).map(asset => asset.value * shareOf(asset, file, side)));

const isaSpouse: Lever = ({ file, givers: [{ side }] }) => {
    const amount = isUnited(file.union) ? ownedBy(file, side, new Set<EstateAssetKind>(['tax_free'])) : 0;
    return amount > 0 ? [{ id: 'isaSpouse', here: { amount } }] : [];
};

const juniorIsa: Lever = ({ file, day, deaths, givers }, { isa }) => {
    const young = file.people.filter(({ relation, birthDate, deceased }) => CLOSE.has(relation) && !deceased && birthDate && ageOn(birthDate, day) < ADULT_AGE);
    return young.length > 0 && totalTax(deaths) > 0 && givers.some(({ liquid }) => liquid > 0) ? [{ id: 'juniorIsa', here: { amount: young.length * isa.juniorAllowance.value } }] : [];
};

/** What a relief avoids as long as the business, the land or the shares are kept. */
const ukBusiness: Lever = ({ file, deaths, taxOf }) => {
    const sold = file.assets.map((asset): EstateAsset => (RELIEVED.has(asset.kind) ? { ...asset, kind: 'other' } : asset));
    const saved = round2(taxOf({ ...file, assets: sold }) - totalTax(deaths));
    return saved > 0 ? [{ id: 'ukBusiness', here: { saved } }] : [];
};

/** The band of a home that was sold or given, at the most: as if part of their money were still a home left to their children. */
const downsizing: Lever = ({ file, givers, deaths, taxOf }, { estates: { residenceBand } }) => {
    if (file.assets.some(({ kind }) => kind === 'home')) return [];
    const former = givers.reduce((current, giver) => {
        const value = Math.min(ownedBy(file, giver.side, LIQUID_KINDS), residenceBand.value * givers.length);
        const home: EstateAsset = { id: `former-${giver.side}`, kind: 'home', label: '', value, owner: giver.side };
        return lessMoney({ ...current, assets: [...current.assets, home] }, giver, value);
    }, file);
    const most = round2(totalTax(deaths) - taxOf(former));
    return most > 0 ? [{ id: 'downsizing', here: { most } }] : [];
};

/** What is sold for less soon after a death is taxed on that price: an example, a tenth less. */
const lossRelief: Lever = ({ file, deaths, taxOf }) => {
    const lowered = file.assets.map((asset): EstateAsset => (CAN_LOSE.has(asset.kind) ? { ...asset, value: asset.value - asset.value / 10 } : asset));
    const saved = round2(totalTax(deaths) - taxOf({ ...file, assets: lowered }));
    return saved > 0 ? [{ id: 'lossRelief', here: { saved } }] : [];
};

const incomeGifts: Lever = ({ deaths }) => (totalTax(deaths) > 0 ? [{ id: 'incomeGifts' }] : []);

const LEVERS: readonly Lever[] = [annual, sevenYears, letGift, charity, home, union, will, pensions, keepGains, isaSpouse, juniorIsa, ukBusiness, downsizing, coinKeys, lossRelief, incomeGifts];

export function ukEstateLevers(context: EstateLeverContext): EstateLever[] {
    const { params } = registryRules('UK', taxYearContaining('UK', context.day));
    return LEVERS.flatMap(lever => lever(context, params));
}
