/**
 * Money received once, in France (Epic E59 — TGLA-390): gifts and estates have their own duties, worked out from the tie
 * with the giver and what they gave over the last fifteen years; winnings by chance are not income; belongings sold are
 * taxed above a price. Every figure comes from the registry.
 */
import { legalSource as law, registryRules } from '../../registry/loadRegistry';
import type { FrParams, FrRegistryEntry } from '../../registry/schema';
import { addMonths } from '../../engine/levers';
import { ADULT_AGE, ageOn, SELF_ID } from '../../household/household';
import { sameGiver, type GiverTie, type Windfall, type WindfallAdvice, type WindfallNote, type WindfallQuestion, type WindfallSpec } from '../../windfall/windfall';
import { addGift, DIRECT_LINE, dutiesOnTop, estateAllowance, familyCashOn, lifeInsuranceLevy, splitGifts, usedBefore, type CountedGift } from './estateDuties';

const GIFTS: ReadonlySet<Windfall['kind']> = new Set<Windfall['kind']>(['cash_gift', 'goods_gift']);
/** Those who can make the exempt family gift of money; an uncle or aunt only without children of their own */
const FAMILY_GIVERS: ReadonlySet<GiverTie> = new Set<GiverTie>(['parent', 'grandparent', 'great_grandparent', 'uncle_aunt']);

const round2 = (value: number): number => Math.round(value * 100) / 100 + 0;
const tieOf = (windfall: Pick<Windfall, 'tie'>): GiverTie => windfall.tie ?? 'unrelated';
const before = (one: Windfall, other: Windfall): boolean => one.date < other.date || (one.date === other.date && one.id < other.id);

const familyGiver = (windfall: Partial<Windfall>): boolean =>
    windfall.kind === 'cash_gift' && FAMILY_GIVERS.has(windfall.tie ?? 'unrelated') && !(windfall.tie === 'uncle_aunt' && windfall.giverHasChildren);

type BirthDates = Readonly<Record<string, string>>;

/** Gifts of one giver, oldest first: which ones had the family exemption depends on who gave and who received. */
const counted = (gifts: readonly Windfall[], birthDates: BirthDates, params: FrParams): CountedGift[] =>
    [...gifts].sort((a, b) => (before(a, b) ? -1 : 1)).map(gift => {
        const birthDate = birthDates[gift.memberId ?? SELF_ID];
        const underAge = Boolean(birthDate && ageOn(birthDate, gift.date) < ADULT_AGE);
        return { date: gift.date, amount: gift.amount, familyCash: familyGiver(gift) && !(gift.giverAged && Number.isFinite(familyCashOn(gift.date, params).beforeAge)) && !underAge };
    });

const isGift = (windfall: Windfall): boolean => GIFTS.has(windfall.kind) && !windfall.occasion;
const figures = (items: Readonly<Record<string, number>>): WindfallAdvice['figures'] =>
    Object.entries(items).filter(([, amount]) => amount > 0).map(([key, amount]) => ({ key, amount: round2(amount) }));

function historyNotes(windfall: Windfall, count: number, duty: number, params: FrParams): WindfallNote[] {
    return [
        ...(count > 0 ? [{ key: 'earlierGifts', params: { count, years: params.gifts.renewalAfter.value } }] : []),
        ...(!windfall.from && tieOf(windfall) !== 'spouse' ? [{ key: 'nameGiver' }] : []),
        ...(duty > 0 ? [{ key: 'disabledAllowance', params: { allowance: params.gifts.disabledAllowance.value } }] : []),
    ];
}

function adviseGift(windfall: Windfall, others: readonly Windfall[], entry: FrRegistryEntry, birthDates: BirthDates): WindfallAdvice {
    const { params } = entry;
    if (windfall.occasion) return { verdict: { key: 'present', tone: 'positive' }, figures: [], notes: [{ key: 'presentValue' }], ...law(entry, 'don-manuel') };
    const earlier = others.filter(other => isGift(other) && sameGiver(windfall, other) && before(other, windfall));
    const [gift] = counted([windfall], birthDates, params);
    const { split, used, duty } = addGift(tieOf(windfall), counted(earlier, birthDates, params), gift, params);
    return {
        verdict: duty > 0 ? { key: 'giftDuty', tone: 'warning' } : { key: 'giftNoDuty', tone: 'positive' },
        duty,
        figures: figures({ familyCash: split.familyCash, allowance: split.allowance, taxable: split.taxable, left: split.left }),
        declare: split.familyCash > 0
            ? { key: 'familyGift', by: addMonths(windfall.date, params.gifts.familyCashDeclaredWithin.value) }
            : { key: 'gift' },
        notes: [
            ...historyNotes(windfall, used.count, duty, params),
            ...(duty > 0 && windfall.amount > params.gifts.deferrableAbove.value ? [{ key: 'deferrable', params: { threshold: params.gifts.deferrableAbove.value } }] : []),
            ...(windfall.kind === 'goods_gift' ? [{ key: 'propertyByNotary' }] : []),
        ],
        ...law(entry, split.familyCash > 0 ? 'don-familial' : 'don-manuel'),
    };
}

function adviseEstate(windfall: Windfall, others: readonly Windfall[], entry: FrRegistryEntry, birthDates: BirthDates): WindfallAdvice {
    const { params } = entry;
    const tie = tieOf(windfall);
    const family = DIRECT_LINE.has(tie) || tie === 'spouse';
    const threshold = (family ? params.estates.undeclaredFamily : params.estates.undeclaredOthers).value;
    const declare: WindfallAdvice['declare'] = {
        key: 'estate',
        ...(windfall.deathDate ? { by: addMonths(windfall.deathDate, params.estates.declaredWithin.value) } : {}),
        params: { threshold },
    };
    if (tie === 'spouse') return { verdict: { key: 'estateSpouse', tone: 'positive' }, duty: 0, figures: [], declare, notes: [], ...law(entry, 'successions') };
    const day = windfall.deathDate ?? windfall.date;
    const gifts = others.filter(other => isGift(other) && sameGiver(windfall, other) && other.date <= day);
    const used = usedBefore(splitGifts(tie, counted(gifts, birthDates, params), params), day, params);
    const allowance = Math.min(windfall.amount, estateAllowance(tie, used.allowance, params));
    const taxable = windfall.amount - allowance;
    const duty = dutiesOnTop(tie, used.taxable, taxable, params);
    return {
        verdict: duty > 0 ? { key: 'estateDuty', tone: 'warning' } : { key: 'estateNoDuty', tone: 'positive' },
        duty,
        figures: figures({ allowance, taxable }),
        declare,
        notes: [...historyNotes(windfall, used.count, duty, params), ...(tie === 'sibling' && duty > 0 ? [{ key: 'siblingExemption' }] : []), { key: 'estateByNotary' }],
        ...law(entry, 'successions'),
    };
}

function adviseLifeInsurance(windfall: Windfall, others: readonly Windfall[], entry: FrRegistryEntry): WindfallAdvice {
    const { params } = entry;
    const reference = law(entry, 'assurance-vie-deces');
    if (tieOf(windfall) === 'spouse') return { verdict: { key: 'estateSpouse', tone: 'positive' }, duty: 0, figures: [], notes: [], ...reference };
    if (windfall.lateContributions) {
        return {
            verdict: { key: 'lifeInsuranceLate', tone: 'neutral', params: { allowance: params.estates.lateContributionsAllowance.value } },
            figures: [], declare: { key: 'lateLifeInsurance' }, notes: [], ...reference,
        };
    }
    const received = others
        .filter(other => other.kind === 'life_insurance' && !other.lateContributions && sameGiver(windfall, other) && before(other, windfall))
        .reduce((sum, { amount }) => sum + amount, 0);
    const { allowance, taxable, duty } = lifeInsuranceLevy(windfall.amount, received, params);
    return {
        verdict: duty > 0 ? { key: 'lifeInsuranceDuty', tone: 'warning' } : { key: 'lifeInsuranceNoDuty', tone: 'positive' },
        duty,
        figures: figures({ allowance, taxable }),
        notes: [{ key: 'insurerWithholds' }],
        ...reference,
    };
}

function adviseSale(windfall: Windfall, entry: FrRegistryEntry): WindfallAdvice {
    const { movables } = entry.params;
    const reference = law(entry, 'objets-precieux');
    const threshold = movables.objectsExemptionThreshold.value;
    const goods = windfall.goods ?? 'everyday';
    if (goods === 'everyday') return { verdict: { key: 'saleEveryday', tone: 'positive' }, figures: [], notes: [], ...reference };
    if (goods !== 'metal' && windfall.amount <= threshold) return { verdict: { key: 'saleSmall', tone: 'positive', params: { threshold } }, figures: [], notes: [], ...reference };
    const by = addMonths(windfall.date, movables.declaredWithin.value);
    if (goods === 'other') return { verdict: { key: 'saleGain', tone: 'warning', params: { rate: movables.gainsIncomeTax.value, years: movables.exemptAfter.value } }, figures: [], declare: { key: 'otherSale', by }, notes: [{ key: 'trackedAsset' }], ...reference };
    const rate = (goods === 'metal' ? movables.metalsFlatTax : movables.objectsFlatTax).value + movables.flatTaxCrds.value;
    return {
        verdict: { key: 'salePrecious', tone: 'warning', params: { rate } },
        duty: round2(windfall.amount * rate),
        figures: [],
        declare: { key: 'preciousSale', by },
        notes: [{ key: 'saleOption', params: { years: movables.exemptAfter.value } }, { key: 'trackedAsset' }],
        ...reference,
    };
}

function adviseLoan(windfall: Windfall, entry: FrRegistryEntry): WindfallAdvice {
    const threshold = entry.params.privateLoans.declaredAbove.value;
    const interest = windfall.kind === 'loan_repaid' ? windfall.interest ?? 0 : 0;
    return {
        verdict: windfall.kind === 'loan_received'
            ? { key: 'loanReceived', tone: 'positive' }
            : interest > 0 ? { key: 'loanInterest', tone: 'neutral', params: { interest } } : { key: 'loanRepaid', tone: 'positive' },
        figures: [],
        ...(windfall.amount > threshold ? { declare: { key: 'loanContract', params: { threshold } } } : {}),
        ...(interest > 0 ? { income: [{ concept: 'other_investment_income', amount: interest }] } : {}),
        notes: [{ key: 'loanProof' }],
        ...law(entry, 'pret-prive'),
    };
}

function adviseGambling(windfall: Windfall, entry: FrRegistryEntry): WindfallAdvice {
    return {
        verdict: windfall.professional ? { key: 'gamblingActivity', tone: 'warning' } : { key: 'gambling', tone: 'positive' },
        figures: [],
        ...(windfall.professional ? { declare: { key: 'gamblingActivity' } } : {}),
        notes: [{ key: 'earnings' }, { key: 'giveAway' }],
        ...law(entry, 'jeux-hasard'),
    };
}

function questions(windfall: Pick<Windfall, 'kind' | 'amount' | 'taxYear'> & Partial<Windfall>): WindfallQuestion[] {
    const { params } = registryRules('FR', windfall.taxYear);
    const contract: WindfallQuestion[] = windfall.amount > params.privateLoans.declaredAbove.value ? ['declared'] : [];
    switch (windfall.kind) {
        case 'cash_gift':
        case 'goods_gift': {
            const asked: WindfallQuestion[] = ['from', 'tie', 'occasion'];
            if (windfall.occasion) return asked;
            if (windfall.kind === 'cash_gift' && windfall.tie === 'uncle_aunt') asked.push('giverHasChildren');
            if (familyGiver(windfall)) asked.push('giverAged');
            return [...asked, 'declared'];
        }
        case 'inheritance': return ['from', 'tie', 'deathDate', 'declared'];
        case 'life_insurance': return ['from', 'tie', 'lateContributions'];
        case 'gambling': return ['professional'];
        case 'sale': return windfall.goods === undefined || windfall.goods === 'everyday' ? ['goods'] : ['goods', 'declared'];
        case 'loan_repaid': return ['from', 'interest', ...contract];
        case 'loan_received': return ['from', ...contract];
        default: return [];
    }
}

export const frWindfalls: WindfallSpec = {
    kinds: ['cash_gift', 'goods_gift', 'inheritance', 'life_insurance', 'gambling', 'sale', 'loan_repaid', 'loan_received'],
    questions,
    questionParams: taxYear => {
        const { gifts, lifeInsurance } = registryRules('FR', taxYear).params;
        return { giverAge: gifts.familyCashDonorBeforeAge.value, contributionsAge: lifeInsurance.premiumsBeforeAge.value };
    },
    advise: (windfall, others, birthDates) => {
        const entry = registryRules('FR', windfall.taxYear);
        switch (windfall.kind) {
            case 'cash_gift':
            case 'goods_gift': return adviseGift(windfall, others, entry, birthDates);
            case 'inheritance': return adviseEstate(windfall, others, entry, birthDates);
            case 'life_insurance': return adviseLifeInsurance(windfall, others, entry);
            case 'sale': return adviseSale(windfall, entry);
            case 'loan_repaid':
            case 'loan_received': return adviseLoan(windfall, entry);
            default: return adviseGambling(windfall, entry);
        }
    },
};
