/**
 * What the cash flow tells the tax pages (Epic E52 — TGLA-259). Apart from the budgets and the forecast, which need none
 * of the tax rules.
 */
import { db } from '../db';
import type { FiscalProfile } from '../../types/types.backend';
import { VALID_FIAT_CURRENCIES } from '../../types/types.backend';
import { calculateTMI, getHouseholdCreditRules } from '../fiscal/taxRules';
import { businessYearService } from '../tax/business/businessYearService';
import { ageOn, holderShare, SELF_ID } from '../tax/household/household';
import { householdService } from '../tax/household/householdService';
import { earnedIncomeService } from '../tax/income/earnedIncomeService';
import { frBusinessProfit } from '../tax/jurisdictions/fr/businessReturn';
import { frEarnedIncome } from '../tax/jurisdictions/fr/earnedIncome';
import { frHousehold } from '../tax/jurisdictions/fr/household';
import { resolveRegistryEntry } from '../tax/registry/loadRegistry';
import { recordsFor } from '../tax/yearAmounts';
import { cashflowService } from './cashflowService';
import { computeTaxItems, type TaxItem } from './taxItems';

export const cashflowTaxService = {
    /**
     * Reductions and credits spotted in the cash flow of an income year (TGLA-259): donations, home help, childcare,
     * PER contributions, with the estimated benefit under that year's rates and caps. Null for a year without rules.
     */
    getTaxItems: async (year: string, profile: FiscalProfile = {}, currency: string = 'EUR', scope?: { members: readonly string[] | null; period?: { start: string; end: string } }): Promise<{ year: string; items: TaxItem[]; marginalRate?: number } | null> => {
        const rules = getHouseholdCreditRules(year);
        if (!rules) return null;
        const next = String(Number(year) + 1);
        const operations = await cashflowService.listOperations({ start: `${year}-01-01`, end: `${next}-01-01`, currency });
        // One return of the year: what its members paid from their accounts, on the days it covers
        const holders = new Map(db.getAccounts().map(account => [account.id, account.holderId]));
        const shareOf = (accountId: string, date: string): number => {
            const day = date.slice(0, 10);
            if (scope?.period && (day < scope.period.start || day > scope.period.end)) return 0;
            return scope?.members ? holderShare(holders.get(accountId), scope.members) : 1;
        };
        const perAccounts = new Set(db.getAccounts().filter(account => account.wrapperType === 'PER').map(account => account.id));
        const fiat = new Set<string>(VALID_FIAT_CURRENCIES as readonly string[]);
        // From the age the law sets (since 2026), a payment into a PER is no longer deductible
        const entry = resolveRegistryEntry('FR', year)?.entry;
        const birthDates = householdService.birthDates('FR', year);
        const reliefEnds = entry?.params.credits.retirementSavings.noReliefFromAge?.value;
        const pastRetirementRelief = (holder: string, day: string): boolean => reliefEnds !== undefined && birthDates[holder] !== undefined && ageOn(birthDates[holder], day) >= reliefEnds;
        const perContributions = db.getUnifiedTransactions()
            .filter(tx => perAccounts.has(tx.accountId) && tx.type === 'DEPOSIT' && !tx.isSynthetic
                && tx.transactionDate.slice(0, 4) === year && fiat.has((tx.assetSymbol ?? '').toUpperCase()))
            .filter(tx => !pastRetirementRelief(holders.get(tx.accountId) ?? SELF_ID, tx.transactionDate.slice(0, 10)))
            .map(tx => ({ id: tx.id, amount: Math.abs(Number(tx.amountPrimary) || 0) * shareOf(tx.accountId, tx.transactionDate) }))
            .filter(item => item.amount > 0);
        // The year's earned income when the user keeps it (TGLA-374), else the profile's former single figure
        const household = householdService.yearOf('FR', year);
        const earned = earnedIncomeService.yearSummary('FR', year, household && frHousehold.returnMembers(household));
        const businesses = recordsFor(businessYearService.ofYear('FR', year), household && frHousehold.returnMembers(household), 1);
        const profit = businesses.length > 0 ? frBusinessProfit(businesses, year) : 0;
        const income = (earned.known || businesses.length > 0) && entry
            ? Math.max(0, frEarnedIncome(earned, entry.params.earnedIncome, { youth: entry.params.youth, taxYear: year, birthDates }).taxable + profit) : profile.otherTaxableIncome;
        let marginalRate: number | undefined;
        if (typeof profile.estimatedTMI === 'number' && profile.estimatedTMI > 0) {
            marginalRate = profile.estimatedTMI > 1 ? profile.estimatedTMI / 100 : profile.estimatedTMI;
        } else if (typeof income === 'number' && income > 0) {
            try {
                const shares = (household && frHousehold.shares(householdService.members(), household, year)) ?? profile.fiscalShares ?? 1;
                marginalRate = calculateTMI(income / Math.max(1, shares), year);
            } catch {
                marginalRate = undefined;
            }
        }
        const items = computeTaxItems({
            rules,
            operations: operations.filter(op => !op.excluded && shareOf(op.accountId, op.date) > 0).map(op => ({ id: op.id, date: op.date, amount: op.amount * shareOf(op.accountId, op.date), categoryId: op.categoryId, rawLabel: op.rawLabel })),
            perContributions,
            marginalRate,
            taxableIncome: typeof income === 'number' && income > 0 ? income : undefined,
        });
        return { year, items, marginalRate };
    },
};
