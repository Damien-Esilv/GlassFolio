/**
 * What time changes in the United Kingdom for someone who can still give (Epic E60 — TGLA-442): the gifts an estate
 * forgets after seven years, or taxes less from the third, the yearly exemption that is lost, and pensions (Inheritance
 * Tax Act 1984, s. 3A, 7 and 19; Finance Act 2026; Income Tax (Earnings and Pensions) Act 2003, part 9). Every figure
 * comes from the registry.
 */
import { taxYearContaining, taxYearWindow } from '../../core/taxYear';
import { addDays, addYears } from '../../engine/levers';
import type { EstateDate, EstateView } from '../../estate/estate';
import { giftDays } from '../../estate/estateDates';
import { sum } from '../../estate/family';
import { legalSource, registryRules } from '../../registry/loadRegistry';
import { countedGifts } from './estate';

export function ukEstateDates(view: EstateView): EstateDate[] {
    const year = taxYearContaining('UK', view.day);
    const entry = registryRules('UK', year);
    const { estates, gifts: rules, pension } = entry.params;
    const from = (source: string): Pick<EstateDate, 'officialUrl'> => ({ officialUrl: legalSource(entry, source).officialUrl });

    const aging = giftDays(view.gifts).flatMap(({ personId, date }): EstateDate[] => {
        const common = { personId, itself: true as const, ...from('govuk-gifts') };
        const years = rules.forgottenAfter.value;
        const day = addYears(date, years);
        const { given } = countedGifts({ ...view, day: addDays(day, -1) }, entry.params);
        const counted = sum(given.filter(gift => gift.personId === personId && gift.date === date).map(gift => gift.counted));
        // What the exemptions cover never counted
        return counted <= 0 ? [] : [
            // The last step is the day it is forgotten
            ...estates.giftTaper.value.slice(1).filter(({ rate }) => rate > 0).map(({ from: after }) => ({ ...common, key: 'ukGiftTaper', day: addYears(date, after), params: { date, years: after } })),
            { ...common, key: 'giftForgotten', day, params: { date, years }, amount: counted },
        ];
    });

    // What this tax year leaves is kept for one more, what the year before left is lost
    const next = addDays(taxYearWindow('UK', year)?.end ?? view.day, 1);
    const yearly = estates.annualExemption.value;
    const [now, then] = [view.day, next].map(day => countedGifts({ ...view, day }, entry.params).exemptionLeft);
    const lost = now + yearly - then;

    return [
        ...aging,
        ...(lost > 0 ? [{
            key: 'ukYearEnd', day: next, ways: ['annual'], closes: true as const, lastWeeks: true as const, amount: lost, params: { yearly }, ...from('govuk-gifts'),
            lost: ({ saved, given }, amount) => (given > 0 ? saved * Math.min(1, amount / given) : 0),
        } satisfies EstateDate] : []),
        { key: 'ukPensionsCount', day: estates.pensionsCount.start, closes: true, itself: true, ...from('govuk-inherited-pensions') },
        ...(view.birthDate ? [{
            key: 'ukPensionAge', day: addYears(view.birthDate, pension.taxedAfterDeathFromAge.value), closes: true as const, params: { age: pension.taxedAfterDeathFromAge.value },
            amount: sum(view.contracts.filter(({ kind }) => kind === 'pension').map(({ value }) => value)), ...from('govuk-pension-death-benefits'),
        }] : []),
    ];
}
