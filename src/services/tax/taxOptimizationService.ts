/**
 * Legal tax levers of a year (Epic E55 — TGLA-364): the jurisdiction's catalogue, marked against the user's report,
 * the positions held today and the money paid into each wrapper. Amounts are converted at today's rate: they size
 * a decision, they are not declared.
 */
import { VALID_FIAT_CURRENCIES, type FiscalProfile } from '../../types/types.backend';
import { db, delay } from '../db';
import { currencyService } from '../currencyService';
import { liabilityService } from '../liabilities/liabilityService';
import { portfolioService } from '../portfolioService';
import { buildLedger, QTY_EPSILON } from '../portfolio/positionLedger';
import { householdService } from './household/householdService';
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

const FIAT = new Set<string>(VALID_FIAT_CURRENCIES as readonly string[]);

export const taxOptimizationService = {
    /** `scope`: one of the returns of the year, when it has several; the user's own otherwise. */
    async getLevers(taxYear: string, profile: FiscalProfile | undefined, scope?: ReturnScope): Promise<TaxLeversResult> {
        const resolved = taxReportService.resolveProfile(profile);
        if (!resolved) throw new TaxProfileMissingError();
        const module = getJurisdiction(resolved.jurisdiction);
        const window = module.taxYear.window(taxYear);
        if (!window) throw new Error(`Unknown tax year ${taxYear}`);
        const today = new Date().toISOString().slice(0, 10);

        const [report, positions, loans] = await Promise.all([
            taxReportService.getTaxReport(taxYear, profile, scope),
            portfolioService.getPositions(),
            liabilityService.list(),
        ]);
        await delay(100);

        const members = scope ? scope.members : taxReportService.returnMembers(resolved.jurisdiction, taxYear);
        const accounts = db.getAccounts().filter(({ holderId }) => !members || holderShare(holderId, members) > 0);
        const onReturn = new Set(accounts.map(({ id }) => id));
        const instruments = new Map(db.getInstruments().map(instrument => [instrument.id, instrument]));
        const transactions = db.getUnifiedTransactions();
        const deposits = transactions.filter(tx => tx.type === 'DEPOSIT' && !tx.isSynthetic && FIAT.has((tx.assetSymbol ?? '').toUpperCase()));

        const currencies = new Set<string>([
            ...positions.map(position => (position.currency || module.currency).toUpperCase()),
            ...deposits.map(tx => (tx.assetSymbol ?? '').toUpperCase()),
            ...loans.map(({ liability }) => liability.currency.toUpperCase()),
        ]);
        const rates = new Map<string, number>();
        await Promise.all([...currencies].map(async code => {
            rates.set(code, code === module.currency ? 1 : await currencyService.getExchangeRate(code, module.currency));
        }));
        const toReportCurrency = (amount: number, currency: string): number => amount * (rates.get((currency || module.currency).toUpperCase()) ?? 1);

        const wrapperOf = new Map(accounts.map(account => [account.id, account.wrapperType ?? '']));
        // Positions are grouped across accounts: the journal says how much of each one every account holds
        const ledgerParts: Array<{ accountId: string; instrumentId: string; symbol: string; quantity: number }> = [];
        for (const entry of buildLedger(transactions).values()) {
            if (entry.state.quantity <= QTY_EPSILON) continue;
            ledgerParts.push({ accountId: entry.lastTx.accountId, instrumentId: entry.lastTx.instrumentId, symbol: (entry.lastTx.assetSymbol ?? '').toUpperCase(), quantity: entry.state.quantity });
        }
        const leverPositions: LeverPosition[] = positions.flatMap(position => {
            const instrument = position.instrumentId ? instruments.get(position.instrumentId) : undefined;
            const value = toReportCurrency(Number(position.marketValue) || 0, position.currency);
            const unrealized = toReportCurrency(Number(position.unrealizedPL) || 0, position.currency);
            const taxClass = position.type === 'Cash' ? 'cash' : taxClassOf(instrument);
            const line = (accountId: string, share: number): LeverPosition => ({
                symbol: position.symbol, accountId, wrapper: wrapperOf.get(accountId) ?? '', taxClass, value: value * share, unrealized: unrealized * share,
            });
            if (position.accountId) return onReturn.has(position.accountId) ? [line(position.accountId, 1)] : [];
            const parts = ledgerParts.filter(item => (position.instrumentId ? item.instrumentId === position.instrumentId : item.symbol === position.symbol.toUpperCase()));
            const total = parts.reduce((sum, item) => sum + item.quantity, 0);
            // Value and latent result shared by quantity: an estimate when accounts bought at different prices
            return total > 0 ? parts.filter(item => onReturn.has(item.accountId)).map(item => line(item.accountId, item.quantity / total)) : [line('', 1)];
        });

        const properties: LeverProperty[] = positions.flatMap(position => {
            const details = position.instrumentId ? realEstateDetailsOf(instruments.get(position.instrumentId)) : null;
            const total = toReportCurrency(Number(position.marketValue) || 0, position.currency);
            if (!details || total <= 0) return [];
            const parts = ledgerParts.filter(item => item.instrumentId === position.instrumentId);
            const held = parts.reduce((sum, item) => sum + item.quantity, 0);
            // Only what the accounts of this return hold
            const share = held > 0 ? parts.filter(item => onReturn.has(item.accountId)).reduce((sum, item) => sum + item.quantity, 0) / held : 1;
            const debt = loans.filter(({ liability }) => liability.linkedInstrumentId === position.instrumentId).reduce((sum, { liability, remainingShare }) => sum + toReportCurrency(remainingShare, liability.currency), 0);
            return share > 0 ? [{ kind: propertyKindOf(details), value: total * share, debt: debt * share, ...(details.scpi?.holding ? { holding: details.scpi.holding } : {}) }] : [];
        });

        const leverAccounts: LeverAccount[] = accounts.map(account => {
            const own = deposits.filter(tx => tx.accountId === account.id);
            const amount = (tx: typeof own[number]): number => toReportCurrency(Math.abs(Number(tx.amountPrimary) || 0), tx.assetSymbol ?? '');
            return {
                id: account.id,
                wrapper: account.wrapperType ?? '',
                openedAt: account.openedAt,
                paidInThisYear: own.filter(tx => tx.transactionDate.slice(0, 10) >= window.start && tx.transactionDate.slice(0, 10) <= window.end).reduce((sum, tx) => sum + amount(tx), 0),
                paidInTotal: own.reduce((sum, tx) => sum + amount(tx), 0),
            };
        });

        const yearOpen = today >= window.start && today <= window.end;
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
