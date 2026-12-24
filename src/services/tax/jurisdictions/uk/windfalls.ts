/**
 * Money received once, in the United Kingdom (Epic E59 — TGLA-390): a gift, an estate or a win is not income. Inheritance
 * Tax is the estate's to pay; what the money earns later is taxed. Every figure comes from the registry.
 */
import { resolveRegistryEntry } from '../../registry/loadRegistry';
import type { UkRegistryEntry } from '../../registry/schema';
import type { Windfall, WindfallAdvice, WindfallQuestion, WindfallSpec } from '../../windfall/windfall';

function entryOf(taxYear: string): UkRegistryEntry {
    const resolved = resolveRegistryEntry('UK', taxYear);
    if (!resolved) throw new Error(`No British registry entry for ${taxYear}`);
    return resolved.entry;
}

function law(entry: UkRegistryEntry, sourceId: string): Pick<WindfallAdvice, 'legalRef' | 'officialUrl'> {
    const source = entry.sources.find(({ id }) => id === sourceId);
    return { legalRef: source?.officialReference ?? '', officialUrl: source?.sourceUrl ?? '' };
}

function advise(windfall: Windfall): WindfallAdvice {
    const entry = entryOf(windfall.taxYear);
    const { gifts, chattels } = entry.params;
    const estate = { threshold: gifts.estateThreshold.value, rate: gifts.estateRate.value };
    const nothing = { figures: [], notes: [] };
    switch (windfall.kind) {
        case 'cash_gift':
        case 'goods_gift': return {
            verdict: { key: 'ukGift', tone: 'positive', params: { years: gifts.forgottenAfter.value } },
            figures: [],
            notes: [
                { key: 'ukGiverEstate', params: { years: gifts.forgottenAfter.value, ...estate } },
                ...(windfall.kind === 'cash_gift' ? [{ key: 'ukParentInterest', params: { limit: gifts.childInterestLimit.value } }] : []),
            ],
            ...law(entry, 'govuk-gifts'),
        };
        case 'inheritance': return { verdict: { key: 'ukEstate', tone: 'positive', params: estate }, figures: [], notes: [{ key: 'ukEstateLater' }], ...law(entry, 'govuk-inheriting') };
        case 'life_insurance': return { verdict: { key: 'ukLifeInsurance', tone: 'positive' }, ...nothing, ...law(entry, 'govuk-inheritance-tax') };
        case 'sale': {
            const reference = law(entry, 'govuk-chattels');
            const threshold = chattels.exemption.value;
            if ((windfall.goods ?? 'everyday') === 'everyday') return { verdict: { key: 'ukSaleEveryday', tone: 'positive' }, ...nothing, ...reference };
            if (windfall.amount <= threshold) return { verdict: { key: 'saleSmall', tone: 'positive', params: { threshold } }, ...nothing, ...reference };
            return { verdict: { key: 'ukSaleGain', tone: 'warning', params: { threshold } }, figures: [], declare: { key: 'ukSale' }, notes: [{ key: 'trackedAsset' }], ...reference };
        }
        case 'loan_repaid': {
            const interest = windfall.interest ?? 0;
            return {
                verdict: interest > 0 ? { key: 'loanInterest', tone: 'neutral', params: { interest } } : { key: 'loanRepaid', tone: 'positive' },
                figures: [],
                ...(interest > 0 ? { income: [{ concept: 'uk_interest_untaxed', amount: interest }] } : {}),
                notes: [{ key: 'loanProof' }],
                ...law(entry, 'govuk-savings'),
            };
        }
        case 'loan_received': return { verdict: { key: 'loanReceived', tone: 'positive' }, figures: [], notes: [{ key: 'loanProof' }], ...law(entry, 'govuk-savings') };
        default: return { verdict: { key: 'ukGambling', tone: 'positive' }, figures: [], notes: [{ key: 'earnings' }], ...law(entry, 'hmrc-gambling') };
    }
}

function questions(windfall: Partial<Windfall>): WindfallQuestion[] {
    if (windfall.kind === 'sale') return ['goods'];
    if (windfall.kind === 'loan_repaid') return ['from', 'interest'];
    return windfall.kind === 'gambling' ? [] : ['from'];
}

export const ukWindfalls: WindfallSpec = {
    kinds: ['cash_gift', 'goods_gift', 'inheritance', 'life_insurance', 'gambling', 'sale', 'loan_repaid', 'loan_received'],
    questions,
    questionParams: () => ({}),
    advise: windfall => advise(windfall),
};
