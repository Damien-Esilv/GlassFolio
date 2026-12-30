/**
 * Legal tax levers of a year (Epic E55 — TGLA-364): the jurisdiction's catalogue, marked against the user's report,
 * the positions held today and the money paid into each wrapper. Amounts are converted at today's rate: they size
 * a decision, they are not declared.
 */
import type { FiscalProfile } from '../../types/types.backend';
import { db, delay } from '../db';
import { currencyService } from '../currencyService';
import { liabilityService } from '../liabilities/liabilityService';
import { portfolioService } from '../portfolioService';
import { accountHoldings, moneyPaidIn } from '../portfolio/accountHoldings';
import { householdService } from './household/householdService';
import { estateOutlook } from './estate/estateOutlook';
import { earnedIncomeService } from './income/earnedIncomeService';
import { getJurisdiction } from './jurisdictions';
import { holderShare } from './household/household';
import { taxReportService, TaxProfileMissingError, type ReturnScope } from './taxReportService';
import { datedLevers, sortLevers, type LeverAccount, type LeverHoldings, type LeverPosition, type LeverProperty, type TaxLever } from './engine/levers';
import { propertyKindOf, realEstateDetailsOf } from '../portfolio/realEstate';
import { taxClassOf } from './engine/transactions';
import type { TaxReport } from './engine/report';

export interface TaxLeversResult {
    report: TaxReport;
    levers: TaxLever[];
    /** The year has not ended: levers marked "act" can still change it */
    yearOpen: boolean;
    /** What the user holds: the page sorts the catalogue into what concerns them and what is left to discover */
    holdings: LeverHoldings;
}

export const taxOptimizationService = {
    /** `scope`: one of the returns of the year, when it has several; the user's own otherwise. */
    async getLevers(taxYear: string, profile: FiscalProfile | undefined, scope?: ReturnScope): Promise<TaxLeversResult> {
        const resolved = taxReportService.resolveProfile(profile);
        if (!resolved) throw new TaxProfileMissingError();
        const module = getJurisdiction(resolved.jurisdiction);
        const window = module.taxYear.window(taxYear);
        if (!window) throw new Error(`Unknown tax year ${taxYear}`);
        const today = new Date().toISOString().slice(0, 10);
        const yearOpen = today >= window.start && today <= window.end;

        const [report, positions, loans, estate] = await Promise.all([
            taxReportService.getTaxReport(taxYear, profile, scope),
            portfolioService.getPositions(),
            liabilityService.list(),
            // It is about today and the whole household, not about a past year or one of its returns
            yearOpen && !scope ? estateOutlook(resolved) : null,
        ]);
        await delay(100);

        const members = scope ? scope.members : taxReportService.returnMembers(resolved.jurisdiction, taxYear);
        const accounts = db.getAccounts().filter(({ holderId }) => !members || holderShare(holderId, members) > 0);
        const instruments = new Map(db.getInstruments().map(instrument => [instrument.id, instrument]));
        const transactions = db.getUnifiedTransactions();
        const payments = moneyPaidIn(transactions);

        const currencyOf = (code: string | undefined): string => (code || module.currency).trim().toUpperCase();
        const rates = await currencyService.getExchangeRates([...positions.map(({ currency }) => currencyOf(currency)), ...payments.map(({ currency }) => currency), ...loans.map(({ liability }) => currencyOf(liability.currency))], module.currency);
        const toReportCurrency = (amount: number, currency: string | undefined): number => amount * (rates[currencyOf(currency)] ?? 1);

        const accountOf = new Map(accounts.map(account => [account.id, account]));
        // What nothing ties to an account counts; half of a joint account does, on the return of one of its holders
        const held = accountHoldings(positions, transactions).flatMap(({ position, accountId, share }) => {
            const account = accountOf.get(accountId);
            if (accountId && !account) return [];
            const onReturn = share * (members && account ? holderShare(account.holderId, members) : 1);
            const amount = (value: number): number => toReportCurrency(Number(value) || 0, position.currency) * onReturn;
            const instrument = position.instrumentId ? instruments.get(position.instrumentId) : undefined;
            return [{ position, instrument, account, onReturn, value: amount(position.marketValue), unrealized: amount(position.unrealizedPL) }];
        });
        const leverPositions: LeverPosition[] = held.map(({ position, instrument, account, value, unrealized }) => ({
            symbol: position.symbol, accountId: account?.id ?? '', wrapper: account?.wrapperType ?? '', taxClass: position.type === 'Cash' ? 'cash' : taxClassOf(instrument), value, unrealized,
        }));

        const properties: LeverProperty[] = positions.flatMap(position => {
            const parts = held.filter(item => item.position === position);
            const details = realEstateDetailsOf(parts[0]?.instrument);
            const value = parts.reduce((sum, item) => sum + item.value, 0);
            if (!details || value <= 0) return [];
            const share = parts.reduce((sum, item) => sum + item.onReturn, 0);
            const debt = loans.filter(({ liability }) => liability.linkedInstrumentId === position.instrumentId).reduce((sum, { liability, remainingShare }) => sum + toReportCurrency(remainingShare, liability.currency), 0);
            return [{ kind: propertyKindOf(details), value, debt: debt * share, ...(details.scpi?.holding ? { holding: details.scpi.holding } : {}) }];
        });

        const leverAccounts: LeverAccount[] = accounts.map(account => {
            const paid = payments.filter(({ accountId }) => accountId === account.id).map(({ day, amount, currency }) => ({ day, amount: toReportCurrency(amount, currency) }));
            return {
                id: account.id,
                wrapper: account.wrapperType ?? '',
                openedAt: account.openedAt,
                paidInThisYear: paid.filter(({ day }) => day >= window.start && day <= window.end).reduce((sum, { amount }) => sum + amount, 0),
                paidInTotal: paid.reduce((sum, { amount }) => sum + amount, 0),
            };
        });

        // The marginal rate follows the year's earned income as the report computed it; unknown income sets none
        const earnedTaxable = report.summary.figures.find(figure => figure.key === 'earnedTaxable')?.amount;
        const earners = earnedIncomeService.yearSummary(resolved.jurisdiction, taxYear, members).people;
        const levers = module.levers({
            report,
            profile: { ...taxReportService.profileOf(profile, taxYear, scope), otherTaxableIncome: earnedTaxable ?? 0 },
            subdivisionId: resolved.subdivisionId,
            today,
            yearOpen,
            yearEnd: window.end,
            positions: leverPositions,
            accounts: leverAccounts,
            properties,
            people: earners,
            birthDates: householdService.birthDates(resolved.jurisdiction, taxYear),
            household: scope ? scope.household : householdService.yearOf(resolved.jurisdiction, taxYear),
            estate,
        });
        const holdings: LeverHoldings = {
            taxClasses: [...new Set(leverPositions.filter(position => position.value > 0).map(position => position.taxClass))],
            propertyTypes: [...new Set(positions.flatMap(position => {
                const details = position.instrumentId ? realEstateDetailsOf(instruments.get(position.instrumentId)) : null;
                return details && (Number(position.marketValue) || 0) > 0 ? [propertyKindOf(details)] : [];
            }))],
            wrappers: [...new Set(accounts.filter(account => account.isActive !== false).map(account => account.wrapperType ?? '').filter(Boolean))],
            earnedIncome: earnedTaxable !== undefined,
        };
        return { report, levers: sortLevers(levers), yearOpen, holdings };
    },

    /** What hangs on a date in the tax year that is running, whichever year the page shows (TGLA-402). */
    async currentTips(profile: FiscalProfile | undefined): Promise<{ taxYear: string; currency: string; levers: TaxLever[] }> {
        const resolved = taxReportService.resolveProfile(profile);
        if (!resolved) throw new TaxProfileMissingError();
        const module = getJurisdiction(resolved.jurisdiction);
        const taxYear = module.taxYear.containing(new Date().toISOString().slice(0, 10));
        const { levers } = await taxOptimizationService.getLevers(taxYear, profile);
        return { taxYear, currency: module.currency, levers: datedLevers(levers) };
    },
};
