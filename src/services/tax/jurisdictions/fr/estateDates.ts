/**
 * What time changes in France for someone who can still give (Epic E60 — TGLA-442): the birthdays after which it costs
 * more, or opens something, and the gifts that are forgotten after fifteen years (CGI, art. 669, 757 B, 784, 787 B, 790,
 * 790 G and 990 I). Every figure comes from the registry.
 */
import { addDays, addYears } from '../../engine/levers';
import { round2 } from '../../engine/report';
import type { EstateDate, EstateView } from '../../estate/estate';
import { giftDays } from '../../estate/estateDates';
import { ADULT_AGE, ageOn } from '../../household/household';
import { legalSource, registryRules } from '../../registry/loadRegistry';
import type { PeriodParam } from '../../registry/schema';
import { tieWith, usedByGifts } from './estate';
import { familyCashOn, giftAllowance, hasScale } from './estateDuties';
import { familyOf } from './estateLevers';

export function frEstateDates(view: EstateView): EstateDate[] {
    const entry = registryRules('FR', view.day.slice(0, 4));
    const { params } = entry;
    const { gifts, lifeInsurance, usufruct, reliefs, reducedGifts } = params;
    const from = (source: string): Pick<EstateDate, 'officialUrl'> => ({ officialUrl: legalSource(entry, source).officialUrl });
    const { birthDate } = view;
    const turning = (age: number, date: Omit<EstateDate, 'day'>): EstateDate[] => (birthDate ? [{ ...date, day: addYears(birthDate, age), params: { age, ...date.params } }] : []);
    const isYoungEnough = (day: string): boolean => !birthDate || ageOn(birthDate, day) < familyCashOn(day, params).beforeAge;

    const insuredBefore = lifeInsurance.premiumsBeforeAge.value;
    const birthdays = [
        ...turning(insuredBefore, { key: 'frInsuranceAge', ways: ['insuranceEarly'], closes: true, ...from('assurance-vie-deces') }),
        ...turning(insuredBefore, { key: 'frInsuranceLate', ways: ['insuranceLate'], ...from('assurance-vie-deces') }),
        ...turning(insuredBefore, { key: 'frPensionAge', closes: true, itself: true, ...from('per-deces') }),
        // Not while a measure leaves that age aside: its own end says it
        ...turning(gifts.familyCashDonorBeforeAge.value, { key: 'frFamilyCashAge', ways: ['familyCash'], closes: true, ...from('don-familial') }).filter(({ day }) => !isYoungEnough(day)),
        ...(reliefs ? turning(reliefs.businessGiftBeforeAge.value, {
            key: 'frBusinessGiftAge', ways: ['businessGift'], closes: true, params: { giftRate: reliefs.businessGift.value }, ...from('entreprise-donnee'),
            // The gift stays possible, without its reduction
            lost: ({ cost }) => cost * reliefs.businessGift.value / (1 - reliefs.businessGift.value),
        }) : []),
        // What is given without its use counts for more every ten years
        ...usufruct.byAge.value.slice(1).flatMap(({ from: age, rate }, index) => turning(age, {
            key: 'frUsufructAge', ways: ['bare', 'barePortfolio'], closes: true, params: { rate: round2(1 - usufruct.byAge.value[index].rate), nextRate: round2(1 - rate) }, ...from('usufruit'),
        })),
    ];

    const comingOfAge = familyOf(view).flatMap((person): EstateDate[] => {
        const day = person.birthDate && addYears(person.birthDate, ADULT_AGE);
        return day && isYoungEnough(day) ? [{ key: 'frGiftAdult', day, ways: ['familyCash'], personId: person.id, amount: familyCashOn(day, params).limit, params: { age: ADULT_AGE }, ...from('don-familial') }] : [];
    });

    // Those to someone who died since bring nothing back
    const forgotten = giftDays(view.gifts).filter(({ personId }) => view.people.some(({ id, deceased }) => id === personId && !deceased)).flatMap(({ personId, date }): EstateDate[] => {
        const years = gifts.renewalAfter.value;
        const day = addYears(date, years);
        const tie = tieWith(view, personId);
        const [before, after] = [addDays(day, -1), day].map(on => usedByGifts({ ...view, day: on }, personId, tie, params));
        // What it had used, less what was given since
        const back = (used: 'allowance' | 'familyCash', limit: number): number => Math.min(before[used] - after[used], Math.max(0, limit - after[used]));
        const allowance = back('allowance', giftAllowance(tie, params));
        const familyCash = isYoungEnough(day) ? back('familyCash', familyCashOn(day, params).limit) : 0;
        const taxed = before.taxable - after.taxable;
        const common = { day, personId, params: { date, years }, ...from('donations') };
        return [
            ...(allowance > 0 ? [{ ...common, key: 'frGiftRenewed', ways: ['allowance', 'grandchildren'], itself: true as const, amount: allowance }] : []),
            ...(familyCash > 0 ? [{ ...common, key: 'frFamilyCashRenewed', ways: ['familyCash'], amount: familyCash, ...from('don-familial') }] : []),
            // Without an allowance to use again, it was taxed: only a scale that starts low counts less from then on
            ...(allowance <= 0 && taxed > 0 && hasScale(tie, params) ? [{ ...common, key: 'giftForgotten', itself: true as const, amount: taxed }] : []),
        ];
    });

    // A measure that only lasts a while, once its law is published
    const lasting = ({ start, end, sourceId, pending }: PeriodParam, key: string, date: Pick<EstateDate, 'ways' | 'params'>): EstateDate[] => (pending ? [] : [
        { key, day: start, ...date, ...from(sourceId) },
        ...(end ? [{ key: `${key}Ends`, day: addDays(end, 1), closes: true as const, lastWeeks: true as const, ...date, ...from(sourceId) }] : []),
    ]);
    const measures = !reducedGifts ? [] : [
        ...lasting(reducedGifts.period, 'frReducedGift', { ways: ['reducedGift'], params: { rate: reducedGifts.rate.value, limit: reducedGifts.limit.value } }),
        ...lasting(reducedGifts.period, 'frFamilyCashRaised', { ways: ['familyCash'], params: { limit: reducedGifts.familyCash.value } }),
    ];

    return [...birthdays, ...comingOfAge, ...forgotten, ...measures];
}
