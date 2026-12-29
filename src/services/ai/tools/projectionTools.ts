/**
 * AI / MCP tools of the wealth projection (Epic E43 — TGLA-322). They only compute: nothing is written.
 */
import { AIToolDefinition } from '../types';
import { portfolioService } from '../../portfolioService';
import {
    PROJECTION_HORIZONS,
    PROJECTION_MAX_YEARS,
    PROJECTION_MIN_YEARS,
    PROJECTION_SCENARIOS,
    RETIREMENT_MAX_AGE,
    WITHDRAWAL_RATE_RANGE,
    getProjectionScenario,
    type ProjectionWrapper,
} from '../../../config/projectionScenarios';
import { resolveScenario, projectScenario, projectWealth, type ProjectionPoint } from '../../projection/projectionEngine';
import { defaultProjectionSettings, parseRetirementSettings, projectionService } from '../../projection/projectionService';
import { estimateRetirement } from '../../projection/retirementEngine';

const DISCLAIMER = 'Simulation with assumed returns, not a forecast nor investment advice. Tax follows current French rules (PFU, PEA, life insurance for a single person).';
const WRAPPERS: ProjectionWrapper[] = ['pea', 'cto', 'life_insurance', 'savings_account'];

const clampYears = (years: unknown, fallback: number): number => {
    const value = Number(years);
    return Number.isFinite(value) ? Math.min(PROJECTION_MAX_YEARS, Math.max(PROJECTION_MIN_YEARS, Math.round(value))) : fallback;
};

/** The points at the usual horizons and at the end, rounded to whole units. */
const milestones = (points: ProjectionPoint[]): Array<Omit<ProjectionPoint, 'year'> & { year: number }> => {
    const last = points.length - 1;
    const years = [...new Set([...PROJECTION_HORIZONS.filter(year => year < last), last])];
    return years.map(year => {
        const point = points[year];
        return {
            year,
            contributed: Math.round(point.contributed),
            value: Math.round(point.value),
            feesCost: Math.round(point.feesCost),
            exitTax: Math.round(point.exitTax),
            net: Math.round(point.net),
            netReal: Math.round(point.netReal),
        };
    });
};

async function startingPoint(initial: unknown, currency: string): Promise<number> {
    const value = Number(initial);
    if (initial !== undefined && Number.isFinite(value) && value >= 0) return value;
    const summary = await portfolioService.getDashboardSummary('1Y', currency);
    return Math.max(0, Math.round(summary.totalValue));
}

interface ProjectParams {
    initial?: number;
    monthlyContribution?: number;
    years?: number;
    grossReturnPct?: number;
    annualFeesPct?: number;
    wrapper?: ProjectionWrapper;
    inflationPct?: number;
    wrapperAgeYears?: number;
}

export const projectPortfolioTool: AIToolDefinition<ProjectParams, unknown> = {
    name: 'project_portfolio',
    description:
        'Project wealth over 5 to 30 years from a starting amount (by default the current portfolio value) and a monthly contribution, with a yearly return before fees, yearly fees and a tax wrapper (pea, cto, life_insurance, savings_account). Returns, at 5, 10, 20, 30 years and at the end: paid in, value after fees, what the fees cost, the exit tax if everything were withdrawn, the net value and the net value in today\'s money. Read-only.',
    requiresConfirmation: false,
    parameters: {
        type: 'object',
        properties: {
            initial: { type: 'number', description: 'Starting amount. Default: current portfolio value.' },
            monthlyContribution: { type: 'number', description: 'Paid in at the end of every month. Default 0.' },
            years: { type: 'number', description: `Length in years, ${PROJECTION_MIN_YEARS} to ${PROJECTION_MAX_YEARS}. Default 20.` },
            grossReturnPct: { type: 'number', description: 'Yearly return before fees, in %. Default 6.' },
            annualFeesPct: { type: 'number', description: 'Yearly fees, in % of the value. Default 0.2.' },
            wrapper: { type: 'string', enum: WRAPPERS, description: 'Tax wrapper. Default pea.' },
            inflationPct: { type: 'number', description: 'Yearly inflation in %, for the value in today\'s money. Default 2.' },
            wrapperAgeYears: { type: 'number', description: 'Age of the PEA or life insurance contract today, in years. Default 0.' },
        },
    },
    execute: async (params, context) => {
        const currency = context?.currency || 'EUR';
        const wrapper = WRAPPERS.includes(params?.wrapper as ProjectionWrapper) ? params.wrapper as ProjectionWrapper : 'pea';
        const result = projectWealth({
            initial: await startingPoint(params?.initial, currency),
            monthlyContribution: Math.max(0, Number(params?.monthlyContribution ?? 0) || 0),
            years: clampYears(params?.years, 20),
            grossReturnPct: Number.isFinite(Number(params?.grossReturnPct)) ? Number(params.grossReturnPct) : 6,
            annualFeesPct: Number.isFinite(Number(params?.annualFeesPct)) ? Math.max(0, Number(params.annualFeesPct)) : 0.2,
            wrapper,
            inflationPct: Number.isFinite(Number(params?.inflationPct)) ? Number(params.inflationPct) : 2,
            wrapperAgeYears: Math.max(0, Number(params?.wrapperAgeYears ?? 0) || 0),
        });
        return { currency, wrapper, milestones: milestones(result.points), exceedsPeaDepositCap: result.exceedsDepositCap, disclaimer: DISCLAIMER };
    },
};

interface CompareParams {
    scenarioIds?: string[];
    initial?: number;
    monthlyContribution?: number;
    years?: number;
}

export const compareProjectionScenariosTool: AIToolDefinition<CompareParams, unknown> = {
    name: 'compare_projection_scenarios',
    description:
        `Compare the scenarios of the Projection page over the same amounts: typical bank offers (livret_a, fonds_euros, bank_cautious, bank_balanced, bank_dynamic) the user's own allocation (my_allocation), and three low-cost risk profiles (profile_cautious: 20 % equities, 50 % fonds euros, 30 % money market; profile_balanced: 50 % equities, 35 % bonds, 15 % fonds euros; profile_dynamic: 85 % equities, 10 % bonds, 5 % crypto), each compared with the bank managed portfolio of the same risk. Uses the assumptions saved on the page unless given. Returns for each scenario its wrapper, return and fees, its net value at each horizon and the gap with the bank offer it improves on. Read-only. Ids: ${PROJECTION_SCENARIOS.map(scenario => scenario.id).join(', ')}.`,
    requiresConfirmation: false,
    parameters: {
        type: 'object',
        properties: {
            scenarioIds: { type: 'array', items: { type: 'string', description: 'Scenario id' }, description: 'Scenarios to compare. Default: those chosen on the page.' },
            initial: { type: 'number', description: 'Starting amount. Default: the page\'s, else the current portfolio value.' },
            monthlyContribution: { type: 'number', description: 'Paid in each month. Default: the page\'s.' },
            years: { type: 'number', description: `Length in years, ${PROJECTION_MIN_YEARS} to ${PROJECTION_MAX_YEARS}. Default: the page's.` },
        },
    },
    execute: async (params, context) => {
        const currency = context?.currency || 'EUR';
        const saved = await projectionService.getSettings();
        const base = saved ?? defaultProjectionSettings(await startingPoint(undefined, currency));
        const settings = {
            ...base,
            initial: params?.initial !== undefined ? await startingPoint(params.initial, currency) : base.initial,
            monthlyContribution: params?.monthlyContribution !== undefined ? Math.max(0, Number(params.monthlyContribution) || 0) : base.monthlyContribution,
            years: clampYears(params?.years, base.years),
        };
        const requested = Array.isArray(params?.scenarioIds) && params.scenarioIds.length > 0 ? params.scenarioIds : base.scenarioIds;
        const unknown = requested.filter(id => !getProjectionScenario(id));
        const scenarios = requested.map(id => getProjectionScenario(id)).filter((scenario): scenario is NonNullable<typeof scenario> => Boolean(scenario))
            .map(scenario => resolveScenario(scenario, settings));
        const runs = scenarios.map(scenario => ({ scenario, points: projectScenario(scenario, settings).points }));
        const finalNet = (id: string | undefined): number | undefined => {
            if (!id) return undefined;
            const scenario = getProjectionScenario(id);
            if (!scenario) return undefined;
            const points = projectScenario(resolveScenario(scenario, settings), settings).points;
            return points[points.length - 1].net;
        };
        return {
            currency,
            initial: Math.round(settings.initial),
            monthlyContribution: settings.monthlyContribution,
            years: settings.years,
            scenarios: runs.map(({ scenario, points }) => {
                const reference = finalNet(scenario.comparesTo);
                const net = points[points.length - 1].net;
                return {
                    id: scenario.id,
                    group: scenario.group,
                    wrapper: scenario.wrapper,
                    grossReturnPct: scenario.grossReturnPct,
                    annualFeesPct: scenario.annualFeesPct,
                    milestones: milestones(points),
                    ...(reference !== undefined ? { comparesTo: scenario.comparesTo, gapAtEnd: Math.round(net - reference) } : {}),
                };
            }),
            ...(unknown.length > 0 ? { unknownScenarioIds: unknown } : {}),
            disclaimer: DISCLAIMER,
        };
    },
};

interface RetirementParams {
    currentAge?: number;
    monthlyIncome?: number;
    monthlyPension?: number;
    pensionAge?: number;
    withdrawalRatePct?: number;
    scenarioIds?: string[];
    initial?: number;
    monthlyContribution?: number;
}

export const estimateRetirementAgeTool: AIToolDefinition<RetirementParams, unknown> = {
    name: 'estimate_retirement_age',
    description:
        `Estimate the age at which the user could retire: for each scenario of the Projection page, the first age at which the savings (after exit tax, in today's money, monthly contributions continuing) pay the wanted monthly income with a yearly withdrawal rate. The pension only counts from pensionAge. Capital needed = (income - pension) x 12 / withdrawal rate. Uses the inputs saved on the page unless given. Returns age (null when not before ${RETIREMENT_MAX_AGE}), years to go, capital needed and reached. Read-only.`,
    requiresConfirmation: false,
    parameters: {
        type: 'object',
        properties: {
            currentAge: { type: 'number', description: 'Age today. Default: the page\'s.' },
            monthlyIncome: { type: 'number', description: 'Income wanted once retired, per month, in today\'s money. Default: the page\'s.' },
            monthlyPension: { type: 'number', description: 'Expected state pension per month, in today\'s money. Default: the page\'s.' },
            pensionAge: { type: 'number', description: 'Age the pension starts. Default: the page\'s.' },
            withdrawalRatePct: { type: 'number', description: `Share of the savings withdrawn each year, ${WITHDRAWAL_RATE_RANGE.min} to ${WITHDRAWAL_RATE_RANGE.max} %. Default: the page's (4).` },
            scenarioIds: { type: 'array', items: { type: 'string', description: 'Scenario id' }, description: 'Scenarios. Default: those chosen on the page.' },
            initial: { type: 'number', description: 'Starting amount. Default: the page\'s, else the current portfolio value.' },
            monthlyContribution: { type: 'number', description: 'Paid in each month until retirement. Default: the page\'s.' },
        },
    },
    execute: async (params, context) => {
        const currency = context?.currency || 'EUR';
        const saved = await projectionService.getSettings();
        const base = saved ?? defaultProjectionSettings(await startingPoint(undefined, currency));
        const settings = {
            ...base,
            initial: params?.initial !== undefined ? await startingPoint(params.initial, currency) : base.initial,
            monthlyContribution: params?.monthlyContribution !== undefined ? Math.max(0, Number(params.monthlyContribution) || 0) : base.monthlyContribution,
        };
        const retirement = parseRetirementSettings({ ...base.retirement, ...Object.fromEntries(
            (['currentAge', 'monthlyIncome', 'monthlyPension', 'pensionAge', 'withdrawalRatePct'] as const)
                .filter(key => params?.[key] !== undefined)
                .map(key => [key, Number(params[key])]),
        ) });
        const requested = Array.isArray(params?.scenarioIds) && params.scenarioIds.length > 0 ? params.scenarioIds : base.scenarioIds;
        const unknown = requested.filter(id => !getProjectionScenario(id));
        const estimates = requested.map(id => getProjectionScenario(id)).filter((scenario): scenario is NonNullable<typeof scenario> => Boolean(scenario))
            .map(scenario => {
                const estimate = estimateRetirement(resolveScenario(scenario, settings), settings, retirement);
                return { id: scenario.id, ...estimate, yearsToGo: estimate.age === null ? null : Math.max(0, estimate.age - retirement.currentAge) };
            });
        return {
            currency,
            inputs: { ...retirement, initial: Math.round(settings.initial), monthlyContribution: settings.monthlyContribution },
            scenarios: estimates,
            ...(unknown.length > 0 ? { unknownScenarioIds: unknown } : {}),
            disclaimer: `${DISCLAIMER} The withdrawal rate is a rule of thumb; before the pension starts the savings must pay the whole income.`,
        };
    },
};
