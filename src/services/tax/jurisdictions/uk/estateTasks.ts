/**
 * What the family has to do after a death in the United Kingdom (Epic E60 — TGLA-435, TGLA-441), in order: the register
 * office, the funeral, the estate to value, the tax to pay before probate, then what is sold at a loss. Every delay comes
 * from the registry.
 */
import { taxYearContaining } from '../../core/taxYear';
import { addDays, addMonths, addYears } from '../../engine/levers';
import { isCouple, isUnited, type DeathEstimate, type EstateAssetKind, type EstateTask, type EstateView } from '../../estate/estate';
import { coinTask } from '../../estate/estateSavings';
import { legalSource, registryRules } from '../../registry/loadRegistry';
import { BUILDINGS, SHARES } from './estateWays';
import { isScottish } from './taxBands';

/** The last day of the month, this many months after the one of the death (Inheritance Tax Act 1984, s. 226) */
const endOfMonthAfter = (day: string, months: number): string => addDays(addMonths(`${day.slice(0, 7)}-01`, months + 1), -1);

export function ukEstateTasks(view: EstateView, { tax }: DeathEstimate): EstateTask[] {
    const { day, region, union, unusedBands } = view;
    const entry = registryRules('UK', taxYearContaining('UK', day));
    const { afterDeath, estates, gifts } = entry.params;
    const source = (id: string): ReturnType<typeof legalSource> => legalSource(entry, id);
    const { officialUrl } = source('govuk-after-a-death');
    const taxed = (kinds: readonly EstateAssetKind[]): boolean => tax > 0 && view.assets.some(({ kind, part }) => part > 0 && kinds.includes(kind));
    return [
        { id: 'ukRegister', params: { days: (isScottish(region) ? afterDeath.registerWithinScotland : afterDeath.registerWithin).value }, ...source('govuk-after-a-death') },
        { id: 'ukTellOnce', params: { days: afterDeath.tellOnceWithin.value }, officialUrl },
        { id: 'ukFuneral', officialUrl },
        ...(isCouple(union) ? [{ id: 'ukSupport', by: addMonths(day, afterDeath.supportClaimWithin.value), params: { months: afterDeath.supportClaimWithin.value }, ...source('govuk-bereavement-support') }] : []),
        { id: 'ukValue', params: { years: gifts.forgottenAfter.value }, ...source('govuk-valuing-estate') },
        ...coinTask(view, source('hmrc-crypto-estate')),
        ...(tax > 0 ? [{ id: 'ukPay', by: endOfMonthAfter(day, estates.payWithin.value), params: { months: estates.payWithin.value, years: estates.instalments.value }, ...source('govuk-paying-inheritance-tax') }] : []),
        { id: 'ukReport', by: addMonths(day, estates.reportWithin.value), params: { months: estates.reportWithin.value }, ...source('govuk-valuing-estate') },
        ...(unusedBands && unusedBands.threshold + unusedBands.home > 0 ? [{ id: 'ukBand', by: addYears(day, estates.bandClaimWithin.value), params: { years: estates.bandClaimWithin.value }, ...source('govuk-unused-threshold') }] : []),
        { id: 'ukProbate', ...source('govuk-probate') },
        ...(taxed(SHARES) ? [{ id: 'ukSharesLoss', by: addMonths(day, afterDeath.sharesLossWithin.value), params: { months: afterDeath.sharesLossWithin.value }, ...source('govuk-shares-loss') }] : []),
        ...(taxed(BUILDINGS) ? [{ id: 'ukLandLoss', by: addYears(day, afterDeath.landLossWithin.value), params: { years: afterDeath.landLossWithin.value }, ...source('govuk-land-loss') }] : []),
        ...(isUnited(union) ? [{ id: 'ukKeep', ...source('govuk-unused-threshold') }] : []),
    ];
}
