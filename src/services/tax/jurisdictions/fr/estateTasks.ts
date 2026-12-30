/**
 * What the family has to do after a death in France (Epic E60 — TGLA-435, TGLA-441), in order: the town hall, the funeral,
 * the bank and the insurer, the notary, what has to be found, the estate to declare and to pay, then the last income.
 * Every delay comes from the registry.
 */
import { addDays, addMonths } from '../../engine/levers';
import type { DeathEstimate, EstateTask, EstateView } from '../../estate/estate';
import { coinTask } from '../../estate/estateSavings';
import { legalSource, registryRules } from '../../registry/loadRegistry';
import { instalmentsOf } from './estateDuties';

export function frEstateTasks(view: EstateView, { tax }: DeathEstimate): EstateTask[] {
    const { day, union } = view;
    const entry = registryRules('FR', day.slice(0, 4));
    const { afterDeath, estates } = entry.params;
    const source = (id: string): ReturnType<typeof legalSource> => legalSource(entry, id);
    // One page covers several steps, each with its own law or none
    const { officialUrl } = source('apres-deces');
    return [
        { id: 'frRegister', ...source('declarer-deces') },
        { id: 'frTell', officialUrl },
        { id: 'frFuneral', by: addDays(day, afterDeath.funeralWithin.value), params: { days: afterDeath.funeralWithin.value }, legalRef: 'CGCT, art. R. 2213-33', officialUrl },
        { id: 'frHomeInsurer', by: addDays(day, afterDeath.homeInsurerWithin.value), params: { days: afterDeath.homeInsurerWithin.value }, legalRef: 'Code des assurances, art. L. 121-10', officialUrl },
        { id: 'frNotaire', officialUrl },
        { id: 'frContracts', ...source('assurance-vie-recherche') },
        { id: 'frSalarySavings', by: addMonths(day, afterDeath.companySavingsWithin.value), params: { months: afterDeath.companySavingsWithin.value }, ...source('epargne-salariale-deblocage') },
        ...coinTask(view, source('crypto-recus')),
        // A civil partnership gives no right to it
        ...(union === 'married' ? [{ id: 'frPension', params: { age: afterDeath.survivorPensionAge.value }, ...source('reversion') }] : []),
        {
            id: 'frDeclare', by: addMonths(day, estates.declaredWithin.value),
            params: {
                months: estates.declaredWithin.value, abroadMonths: estates.declaredWithinAbroad.value, family: estates.undeclaredFamily.value, others: estates.undeclaredOthers.value,
                interestRate: estates.lateInterestMonthly.value, penaltyRate: estates.latePenalty.value, lateMonths: estates.latePenaltyAfter.value,
            },
            ...source('delais-succession'),
        },
        ...(tax > 0 ? [{ id: 'frInstalments', params: instalmentsOf(tax, view, entry.params), ...source('paiement-succession') }] : []),
        { id: 'frAnswer', params: { months: afterDeath.choiceFrom.value, answerMonths: afterDeath.choiceAnswerWithin.value, years: afterDeath.choiceExpires.value }, ...source('option-successorale') },
        { id: 'frIncome', legalRef: 'CGI, art. 175 et 204', officialUrl },
    ];
}
