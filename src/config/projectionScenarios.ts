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
 * - Risk profiles (TGLA-338): the three model portfolios French advisers and online life insurance contracts use
 *   (prudent, équilibré, dynamique), built here from low-cost funds. Their mix is in PROFILE_ALLOCATIONS and their
 *   return is the weighted return of that mix, with the same long-run class returns as the user's own allocation.
 *   Each one faces the bank managed portfolio of the same risk, so the gap shows the cost of the bank's fees.
 * - Gross returns: long-run nominal assumptions, about 6 % for world equities, 4.5 % for a balanced mix and 3 %
 *   for a cautious mix. They are round figures to compare costs and wrappers, not expected returns.
 *
 * The life insurance tax at withdrawal is kept here, not in taxRules.ts, because the projection is its only user:
 * art. 125-0 A CGI, premiums after 2017-09-27 and under €150,000 in total.
 */
import { KNOWN_ETF_DB } from '../services/etfFeeService';

export type ProjectionWrapper = 'pea' | 'cto' | 'life_insurance' | 'savings_account';
export type ProjectionScenarioGroup = 'mine' | 'bank' | 'profiles';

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

/** Id of the scenario built from the user's own allocation (see allocationScenario.ts) */
export const MY_ALLOCATION_ID = 'my_allocation';
/** Fees assumed on the user's own holdings by default: about a low-cost ETF plus some brokerage */
export const MY_ALLOCATION_DEFAULT_FEES_PCT = 0.3;

/**
 * Mix of each risk profile, in % of the money invested (TGLA-338). Keys: 'equities' (world equity ETF),
 * 'bonds' (bond ETF), 'euroFund' (fonds euros), 'moneyMarket' (money market fund), 'crypto'.
 * - Prudent: capital mostly guaranteed or very stable, a fifth in equities.
 * - Équilibré: half equities, the rest in bonds and the fonds euros.
 * - Dynamique: mostly world equities in a PEA, a small bond and crypto share; it can fall 30 to 50 % in a crash.
 */
export const PROFILE_ALLOCATIONS: Readonly<Record<string, Readonly<Record<string, number>>>> = {
    profile_cautious: { equities: 20, euroFund: 50, moneyMarket: 30 },
    profile_balanced: { equities: 50, bonds: 35, euroFund: 15 },
    profile_dynamic: { equities: 85, bonds: 10, crypto: 5 },
};

/** Long-run yearly return of each part of a profile, before fees, in % (same figures as CLASS_RETURN_ASSUMPTIONS) */
const PROFILE_PART_RETURNS: Readonly<Record<string, number>> = { equities: 6, bonds: 3, euroFund: 2.6, moneyMarket: 1.7, crypto: 5 };

function profileReturn(id: string): number {
    const mix = PROFILE_ALLOCATIONS[id] ?? {};
    const total = Object.values(mix).reduce((sum, weight) => sum + weight, 0) || 1;
    const weighted = Object.entries(mix).reduce((sum, [part, weight]) => sum + weight * (PROFILE_PART_RETURNS[part] ?? 0), 0);
    return Math.round((weighted / total) * 10) / 10;
}

export const PROJECTION_SCENARIOS: readonly ProjectionScenario[] = [
    // Its return is the weighted return of the asset classes held (allocationScenario.ts); 5 % until it is known
    { id: MY_ALLOCATION_ID, group: 'mine', wrapper: 'cto', grossReturnPct: 5, annualFeesPct: MY_ALLOCATION_DEFAULT_FEES_PCT },
    { id: 'livret_a', group: 'bank', wrapper: 'savings_account', grossReturnPct: 1.7, annualFeesPct: 0 },
    { id: 'fonds_euros', group: 'bank', wrapper: 'life_insurance', grossReturnPct: 2.6, annualFeesPct: 0 },
    { id: 'bank_cautious', group: 'bank', wrapper: 'life_insurance', grossReturnPct: 3, annualFeesPct: 1.8 },
    { id: 'bank_balanced', group: 'bank', wrapper: 'life_insurance', grossReturnPct: 4.5, annualFeesPct: 2 },
    { id: 'bank_dynamic', group: 'bank', wrapper: 'life_insurance', grossReturnPct: 6, annualFeesPct: 2.2 },
    { id: 'profile_cautious', group: 'profiles', wrapper: 'life_insurance', grossReturnPct: profileReturn('profile_cautious'), annualFeesPct: ONLINE_LIFE_INSURANCE_FEES_PCT, comparesTo: 'bank_cautious' },
    { id: 'profile_balanced', group: 'profiles', wrapper: 'life_insurance', grossReturnPct: profileReturn('profile_balanced'), annualFeesPct: LOW_COST_ETF_TER_PCT + ONLINE_LIFE_INSURANCE_FEES_PCT, comparesTo: 'bank_balanced' },
    { id: 'profile_dynamic', group: 'profiles', wrapper: 'pea', grossReturnPct: profileReturn('profile_dynamic'), annualFeesPct: LOW_COST_ETF_TER_PCT, comparesTo: 'bank_dynamic' },
];

/** Scenarios ticked when the page opens: the user's own allocation against a savings account and a bank offer */
export const DEFAULT_SCENARIO_IDS: readonly string[] = [MY_ALLOCATION_ID, 'livret_a', 'bank_dynamic'];

/**
 * Long-run yearly return assumed for each asset class held, before fees, to project the user's own allocation.
 * Past performance over a few years is not used: a crypto line up 100 % last year would be extrapolated into
 * absurd figures. These are round, cautious long-run assumptions, each one changeable on the page:
 * - Equities and ETFs: 6 %, the same world equity assumption as the scenarios above.
 * - Cash: the Livret A rate (1.7 %). Bonds: 3 %. Real estate: 3 % of value growth (rents are income, not counted).
 * - Precious metals: 2.5 % (about inflation over the long run). Collectibles and other assets: 2 %.
 * - Unlisted companies: 6 %, like equities but riskier. Crypto: 5 %, no reliable long-run figure exists.
 * - Vehicles: −10 % a year, they lose value.
 */
export const CLASS_RETURN_ASSUMPTIONS: Readonly<Record<string, number>> = {
    Equities: 6,
    ETFs: 6,
    Crypto: 5,
    Cash: 1.7,
    Bonds: 3,
    PreciousMetals: 2.5,
    RealEstate: 3,
    Collectibles: 2,
    Vehicles: -10,
    PrivateEquity: 6,
    Other: 2,
};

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
