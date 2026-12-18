/**
 * Scenarios of the wealth projection (Epic E43 — TGLA-319). Every figure is an assumption the user can change
 * on the page; none is a forecast. Sources, checked on 2026-12-18:
 * - Livret A: 1.7 % since 2026-08-01 (arrêté of 2026-07-28 on the Banque de France proposal), exempt from income
 *   tax and social levies.
 * - Fonds euros: 2.6 % on average in 2025, net of management fees, before social levies (France Assureurs,
 *   ACPR report on 2025 revaluations: 2.63 %).
 * - Bank managed portfolios (gestion pilotée): total yearly fees of about 1.8 % to 2.2 % (contract, management and
 *   fund fees together), the range of the large retail banks' brochures.
 * - Low-cost ETF: TER of a PEA-eligible MSCI World ETF from KNOWN_ETF_DB (WPEA).
 * - Gross returns: long-run nominal assumptions, about 6 % for world equities, 4.5 % for a balanced mix and 3 %
 *   for a cautious mix. They are round figures to compare costs and wrappers, not expected returns.
 *
 * The life insurance tax at withdrawal is kept here, not in taxRules.ts, because the projection is its only user:
 * art. 125-0 A CGI, premiums after 2017-09-27 and under €150,000 in total.
 */
import { KNOWN_ETF_DB } from '../services/etfFeeService';

export type ProjectionWrapper = 'pea' | 'cto' | 'life_insurance' | 'savings_account';
export type ProjectionScenarioGroup = 'bank' | 'optimized';

export interface ProjectionScenario {
    id: string;
    group: ProjectionScenarioGroup;
    wrapper: ProjectionWrapper;
    /** Yearly return before fees, in % */
    grossReturnPct: number;
    /** Yearly fees, in % of the value */
    annualFeesPct: number;
    /** The bank scenario this one is the cheaper version of, for the gap in the table */
    comparesTo?: string;
}

const LOW_COST_ETF_TER_PCT = KNOWN_ETF_DB.WPEA?.ter ?? 0.2;
/** Fees of an online life insurance contract on top of the ETF it holds (0.5 % is the usual rate) */
const ONLINE_LIFE_INSURANCE_FEES_PCT = 0.5;

export const PROJECTION_SCENARIOS: readonly ProjectionScenario[] = [
    { id: 'livret_a', group: 'bank', wrapper: 'savings_account', grossReturnPct: 1.7, annualFeesPct: 0 },
    { id: 'fonds_euros', group: 'bank', wrapper: 'life_insurance', grossReturnPct: 2.6, annualFeesPct: 0 },
    { id: 'bank_cautious', group: 'bank', wrapper: 'life_insurance', grossReturnPct: 3, annualFeesPct: 1.8 },
    { id: 'bank_balanced', group: 'bank', wrapper: 'life_insurance', grossReturnPct: 4.5, annualFeesPct: 2 },
    { id: 'bank_dynamic', group: 'bank', wrapper: 'life_insurance', grossReturnPct: 6, annualFeesPct: 2.2 },
    { id: 'etf_pea', group: 'optimized', wrapper: 'pea', grossReturnPct: 6, annualFeesPct: LOW_COST_ETF_TER_PCT, comparesTo: 'bank_dynamic' },
    { id: 'etf_life_insurance', group: 'optimized', wrapper: 'life_insurance', grossReturnPct: 6, annualFeesPct: LOW_COST_ETF_TER_PCT + ONLINE_LIFE_INSURANCE_FEES_PCT, comparesTo: 'bank_dynamic' },
    { id: 'etf_cto', group: 'optimized', wrapper: 'cto', grossReturnPct: 6, annualFeesPct: LOW_COST_ETF_TER_PCT, comparesTo: 'bank_dynamic' },
];

/** Scenarios ticked when the page opens: the typical bank offer against its cheaper versions */
export const DEFAULT_SCENARIO_IDS: readonly string[] = ['livret_a', 'bank_dynamic', 'etf_pea', 'etf_cto'];

/** Horizons of the table, in years */
export const PROJECTION_HORIZONS: readonly number[] = [5, 10, 20, 30];
export const PROJECTION_MIN_YEARS = 5;
export const PROJECTION_MAX_YEARS = 30;
/** Inflation assumed by default: the ECB's medium-term target */
export const DEFAULT_INFLATION_PCT = 2;

/** Life insurance withdrawal tax, art. 125-0 A CGI (premiums paid after 2017-09-27, under €150,000) */
export const LIFE_INSURANCE_TAX = {
    /** Age of the contract from which the reduced rate and the allowance apply */
    reducedAfterYears: 8,
    /** Income tax on the gain before 8 years (PFU income tax part) */
    incomeTaxRateBefore: 0.128,
    /** Income tax on the gain after 8 years, beyond the allowance */
    incomeTaxRateAfter: 0.075,
    /** Yearly allowance on the gain after 8 years, for a single person (€9,200 for a couple) */
    allowanceSingle: 4600,
    /** Social levies on life insurance gains: they stayed at 17.2 % after the LFSS 2026 */
    socialRate: 0.172,
} as const;

export const getProjectionScenario = (id: string): ProjectionScenario | undefined =>
    PROJECTION_SCENARIOS.find(scenario => scenario.id === id);

/**
 * Retirement estimate (TGLA-320): the savings must pay the wanted income, minus the pension once it starts.
 * Capital needed = yearly gap ÷ withdrawal rate. 4 % is the usual "safe withdrawal" rule of thumb (Trinity study,
 * 30-year horizon); a lower rate is more cautious for a longer retirement. Every value can be changed on the page.
 */
export const RETIREMENT_DEFAULTS = {
    currentAge: 35,
    monthlyIncome: 2000,
    monthlyPension: 0,
    pensionAge: 64,
    withdrawalRatePct: 4,
} as const;
export const RETIREMENT_MAX_AGE = 75;
export const RETIREMENT_AGE_RANGE = { min: 18, max: 74 } as const;
export const WITHDRAWAL_RATE_RANGE = { min: 2, max: 6 } as const;
