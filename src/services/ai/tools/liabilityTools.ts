/**
 * AI / MCP tools for loans and liabilities (Epic E09, TGLA-292). Writes require confirmation.
 */
import { AIToolDefinition } from '../types';
import { liabilityService, overviewOf, simulateEarlyRepayment } from '../../liabilities/liabilityService';
import type { EarlyRepaymentMode, LiabilityKind } from '../../../types/liabilities';
import { LIABILITY_KINDS } from '../../../types/liabilities';

type ToolResult = { success: boolean; message?: string; error?: string };

export const listLiabilitiesTool: AIToolDefinition<Record<string, never>, unknown[]> = {
    name: 'list_liabilities',
    description: 'List the user\'s loans and debts: kind, capital borrowed, rate, capital due today (whole loan and the user\'s share), next monthly payment, end date, APR (TAEG) and total cost.',
    parameters: { type: 'object', properties: {} },
    execute: async () => (await liabilityService.list()).map(item => ({
        id: item.liability.id,
        name: item.liability.name,
        kind: item.liability.kind,
        currency: item.liability.currency,
        principal: item.liability.principal,
        annualRate: item.liability.annualRate,
        share: item.liability.share,
        remaining: item.remaining,
        remainingShare: item.remainingShare,
        monthlyPayment: item.monthlyPayment,
        nextPaymentDate: item.nextPaymentDate,
        endDate: item.endDate,
        apr: item.apr,
        totalCost: item.totalCost,
    })),
};

export const getAmortizationScheduleTool: AIToolDefinition<{ liabilityId: string; from?: string; limit?: number }, unknown> = {
    name: 'get_amortization_schedule',
    description: 'Amortization schedule of one loan (id from list_liabilities): monthly payment, interest, capital, insurance and capital due, from a date (default today).',
    parameters: {
        type: 'object',
        properties: {
            liabilityId: { type: 'string', description: 'Loan id' },
            from: { type: 'string', description: 'First date, YYYY-MM-DD (default today)' },
            limit: { type: 'number', description: 'Number of months (default 12, at most 600)' },
        },
        required: ['liabilityId'],
    },
    execute: async params => {
        const result = await liabilityService.getSchedule(params.liabilityId);
        if (result.success === false) return { success: false, error: 'No loan has this id.' };
        const from = params.from || new Date().toISOString().slice(0, 10);
        const limit = Math.min(600, Math.max(1, Number(params.limit) || 12));
        return {
            rows: result.value.rows.filter(row => row.date >= from).slice(0, limit),
            totalInterest: result.value.totalInterest,
            totalInsurance: result.value.totalInsurance,
            totalCost: result.value.totalCost,
            endDate: result.value.endDate,
        };
    },
};

export const getNetWorthTool: AIToolDefinition<{ currency?: string }, unknown> = {
    name: 'get_net_worth',
    description: 'Net worth: total assets minus the user\'s share of the capital due on loans, with the net equity of each asset a loan is linked to.',
    parameters: { type: 'object', properties: { currency: { type: 'string', description: 'Base currency (default the user\'s)' } } },
    execute: async (params, context) => liabilityService.getNetWorth((params.currency || context.currency || 'EUR').toUpperCase()),
};

export const simulateEarlyRepaymentTool: AIToolDefinition<{ liabilityId: string; amount: number; date?: string; mode?: EarlyRepaymentMode }, unknown> = {
    name: 'simulate_early_repayment',
    description: 'Simulate an early repayment on a loan without saving it: penalty (at most 6 months of interest and 3 % of the capital due), new payment or end date, and interest saved.',
    parameters: {
        type: 'object',
        properties: {
            liabilityId: { type: 'string', description: 'Loan id' },
            amount: { type: 'number', description: 'Amount repaid early' },
            date: { type: 'string', description: 'Date, YYYY-MM-DD (default today)' },
            mode: { type: 'string', enum: ['reduce_payment', 'reduce_duration', 'full'], description: 'Lower the monthly payment, shorten the loan, or repay it all' },
        },
        required: ['liabilityId', 'amount'],
    },
    execute: async params => {
        const loan = liabilityService.get(params.liabilityId);
        if (!loan) return { success: false, error: 'No loan has this id.' };
        const amount = Number(params.amount);
        if (params.mode !== 'full' && (!Number.isFinite(amount) || amount <= 0)) return { success: false, error: 'The amount must be a positive number.' };
        const date = params.date || new Date().toISOString().slice(0, 10);
        return { success: true, ...simulateEarlyRepayment(loan, amount, date, params.mode ?? 'reduce_duration') };
    },
};

export const getRateWatchTool: AIToolDefinition<{ refresh?: boolean; marketRate?: number }, unknown> = {
    name: 'get_rate_watch',
    description: 'Rate watch: the market rate for house purchase loans in France (latest monthly ECB figure, or the rate the user entered) and, for each loan, whether renegotiating is worth it (gap of 0.7 point or more, 70 000 or more due, under half the loan elapsed, net gain after penalty and estimated new loan costs). A marketRate parameter tests another rate without saving it.',
    parameters: {
        type: 'object',
        properties: {
            refresh: { type: 'boolean', description: 'Read the ECB figure again' },
            marketRate: { type: 'number', description: 'A rate to test instead, annual percent (not saved)' },
        },
    },
    execute: async params => {
        const tested = Number(params.marketRate);
        const market = Number.isFinite(tested) && tested >= 0 && tested <= 30
            ? { value: tested, period: new Date().toISOString().slice(0, 10), source: 'manual' as const }
            : await liabilityService.getMarketRate(Boolean(params.refresh));
        if (!market) return { success: false, error: 'No market rate: the ECB could not be reached and none was entered.' };
        const { renegotiationAdvice } = await import('../../liabilities/rateWatch');
        const on = new Date().toISOString().slice(0, 10);
        const loans = await liabilityService.list();
        return { success: true, marketRate: market, loans: loans.map(item => ({ id: item.liability.id, name: item.liability.name, ...renegotiationAdvice(item.liability, market, on) })) };
    },
};

export const createLiabilityTool: AIToolDefinition<{
    name: string; kind?: LiabilityKind; principal: number; annualRate: number; startDate: string; durationMonths: number;
    currency?: string; share?: number; insuranceRate?: number; fees?: number; lender?: string;
}, ToolResult & { liabilityId?: string }> = {
    name: 'create_liability',
    description: 'Add a loan (amortizing by default) so net worth counts it: capital, annual rate in percent, start date, duration in months, optional borrower insurance rate on the initial capital and the user\'s share (0.5 for two borrowers). Requires explicit human confirmation before execution.',
    requiresConfirmation: true,
    parameters: {
        type: 'object',
        properties: {
            name: { type: 'string', description: 'Name, e.g. Home loan' },
            kind: { type: 'string', enum: [...LIABILITY_KINDS], description: 'Kind of loan' },
            principal: { type: 'number', description: 'Capital borrowed' },
            annualRate: { type: 'number', description: 'Nominal annual rate in percent, e.g. 3.2' },
            startDate: { type: 'string', description: 'Date the funds were released, YYYY-MM-DD' },
            durationMonths: { type: 'number', description: 'Number of monthly payments' },
            currency: { type: 'string', description: 'Currency, default EUR' },
            share: { type: 'number', description: 'Share borne by the user, 0 to 1 (default 1)' },
            insuranceRate: { type: 'number', description: 'Borrower insurance, annual percent of the initial capital' },
            fees: { type: 'number', description: 'Application fees' },
            lender: { type: 'string', description: 'Bank or lender' },
        },
        required: ['name', 'principal', 'annualRate', 'startDate', 'durationMonths'],
    },
    execute: async params => {
        const result = await liabilityService.create({
            name: params.name,
            kind: params.kind ?? 'amortizing',
            principal: Number(params.principal),
            annualRate: Number(params.annualRate),
            startDate: params.startDate,
            durationMonths: Number(params.durationMonths),
            currency: params.currency || 'EUR',
            share: params.share === undefined ? 1 : Number(params.share),
            ...(params.insuranceRate ? { insurance: { mode: 'initial' as const, annualRate: Number(params.insuranceRate) } } : {}),
            ...(params.fees ? { fees: Number(params.fees) } : {}),
            ...(params.lender ? { lender: params.lender } : {}),
        });
        if (result.success === false) return { success: false, error: `The loan was refused (${result.error}).` };
        const overview = overviewOf(result.value);
        return { success: true, liabilityId: result.value.id, message: `Loan added: ${overview.monthlyPayment} ${result.value.currency} a month until ${overview.endDate}.` };
    },
};

export const recordLiabilityEventTool: AIToolDefinition<{
    liabilityId: string; date: string; type: 'rate' | 'early_repayment' | 'insurance'; annualRate?: number; amount?: number; mode?: EarlyRepaymentMode; insuranceRate?: number;
}, ToolResult> = {
    name: 'record_liability_event',
    description: 'Record a change on a loan from a date, leaving the months before untouched: a new rate (renegotiation), an early repayment (with mode) or a new insurance rate. Requires explicit human confirmation before execution.',
    requiresConfirmation: true,
    parameters: {
        type: 'object',
        properties: {
            liabilityId: { type: 'string', description: 'Loan id' },
            date: { type: 'string', description: 'Date it takes effect, YYYY-MM-DD' },
            type: { type: 'string', enum: ['rate', 'early_repayment', 'insurance'], description: 'Kind of change' },
            annualRate: { type: 'number', description: 'New rate in percent (rate)' },
            amount: { type: 'number', description: 'Amount repaid (early_repayment)' },
            mode: { type: 'string', enum: ['reduce_payment', 'reduce_duration', 'full'], description: 'Effect of the early repayment' },
            insuranceRate: { type: 'number', description: 'New annual insurance percent on the initial capital (insurance)' },
        },
        required: ['liabilityId', 'date', 'type'],
    },
    execute: async params => {
        const event = params.type === 'rate'
            ? { date: params.date, type: 'rate' as const, annualRate: Number(params.annualRate) }
            : params.type === 'insurance'
                ? { date: params.date, type: 'insurance' as const, insurance: { mode: 'initial' as const, annualRate: Number(params.insuranceRate) } }
                : { date: params.date, type: 'early_repayment' as const, amount: Number(params.amount ?? 0), mode: params.mode ?? 'reduce_duration' };
        const result = await liabilityService.addEvent(params.liabilityId, event);
        if (result.success === false) return { success: false, error: result.error === 'not_found' ? 'No loan has this id.' : 'The change was refused: check the date and amounts.' };
        return { success: true, message: 'Change recorded; the schedule is recalculated from that date.' };
    },
};
