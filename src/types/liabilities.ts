/**
 * Loans and liabilities (Epic E09, TGLA-034).
 *
 * A loan is stored apart from the transaction journal: its schedule is computed from its terms and its
 * dated events (src/services/liabilities/amortization.ts), never stored row by row. Amounts are in the
 * loan's currency; rates are annual percentages (3 means 3 %); dates are ISO 8601 strings.
 */

export type LiabilityKind =
    | 'amortizing'   // constant monthly payments
    | 'in_fine'      // interest only, capital repaid at the end
    | 'zero_rate'    // PTZ, often with a deferral
    | 'step'         // smoothed loan with payment steps
    | 'bridge'       // relais
    | 'consumer'
    | 'auto'
    | 'family'
    | 'revolving';

export const LIABILITY_KINDS: readonly LiabilityKind[] = ['amortizing', 'in_fine', 'zero_rate', 'step', 'bridge', 'consumer', 'auto', 'family', 'revolving'];

/** How the borrower insurance premium is computed each month. */
export type InsuranceMode = 'initial' | 'remaining' | 'fixed';

export interface LiabilityInsurance {
    mode: InsuranceMode;
    /** Annual rate in percent, for 'initial' (on the borrowed capital) and 'remaining' (on the capital still due) */
    annualRate?: number;
    /** Monthly premium, for 'fixed' */
    monthlyAmount?: number;
    /** Insurer, when the cover is not the lender's group contract (délégation d'assurance) */
    insurer?: string;
    /** Premium debited apart from the loan installment */
    paidSeparately?: boolean;
    /** Account the separate premium leaves from; the loan's account when absent */
    paymentAccountId?: string;
}

/** Kinds under the property credit rules (Code de la consommation, R313-25 for early repayment). */
export const PROPERTY_LOAN_KINDS: readonly LiabilityKind[] = ['amortizing', 'in_fine', 'step', 'bridge'];
/** Kinds under the consumer credit rules (L312-34, D312-15). */
export const CONSUMER_LOAN_KINDS: readonly LiabilityKind[] = ['consumer', 'auto'];
/** Short loans whose form hides deferral (consumer, auto, family, revolving). */
export const SIMPLE_LOAN_KINDS: readonly LiabilityKind[] = ['consumer', 'auto', 'family', 'revolving'];

/** A payment step of a smoothed loan: from this month (1-based) the monthly payment is this amount. */
export interface PaymentStep {
    fromMonth: number;
    payment: number;
}

export type EarlyRepaymentMode = 'reduce_payment' | 'reduce_duration' | 'full';

/** A change that takes effect at a date, without touching the months before it. */
export type LiabilityEvent =
    | { id: string; date: string; type: 'rate'; annualRate: number }
    | { id: string; date: string; type: 'insurance'; insurance: LiabilityInsurance | null }
    /** penalty: the amount actually charged (0 when the contract waives it); computed from the loan kind when absent */
    | { id: string; date: string; type: 'early_repayment'; amount: number; mode: EarlyRepaymentMode; penalty?: number };

export interface Liability {
    id: string;
    ownerId: string;
    name: string;
    kind: LiabilityKind;
    currency: string;
    /** Borrowed capital */
    principal: number;
    annualRate: number;
    /** Date the funds were released; the first payment falls one month later */
    startDate: string;
    /** Number of monthly payments, deferral included */
    durationMonths: number;
    /** First months with interest only ('partial') or nothing paid and interest added to the capital ('total') */
    deferralMonths?: number;
    deferralType?: 'partial' | 'total';
    steps?: PaymentStep[];
    insurance?: LiabilityInsurance;
    /** Application fees */
    fees?: number;
    /** Guarantee cost and the part of it given back at the end (a mutual guarantee) */
    guaranteeCost?: number;
    guaranteeRefund?: number;
    /** Share of the loan borne by the user, 0 to 1 (two borrowers: 0.5) */
    share: number;
    /** Asset the loan financed (any instrument for now, real estate once E34 is in) */
    linkedInstrumentId?: string;
    /** Account the payments are debited from (cash flow, E52) */
    paymentAccountId?: string;
    lender?: string;
    events: LiabilityEvent[];
    /** Set when the loan comes from a bank sync (TGLA-288) */
    externalId?: string;
    connectionId?: string;
    /** Last figures read from the bank, compared with the computed schedule */
    syncedRemaining?: number;
    syncedAt?: string;
    createdAt: string;
    updatedAt: string;
}

/** One month of the schedule. */
export interface ScheduleRow {
    index: number;
    date: string;
    payment: number;
    interest: number;
    principal: number;
    insurance: number;
    /** Set when this month's premium is debited apart from the installment, with the account it leaves from */
    insuranceSeparate?: boolean;
    insuranceAccountId?: string;
    /** Capital still due after this payment */
    remaining: number;
    /** Early repayment and its penalty, when one took place before this payment */
    prepayment?: number;
    penalty?: number;
    rate: number;
}

export interface ScheduleSummary {
    rows: ScheduleRow[];
    totalInterest: number;
    totalInsurance: number;
    totalPenalties: number;
    /** Interest + insurance + fees + guarantee kept + penalties */
    totalCost: number;
    endDate: string;
}

/** An event before it gets its id (Omit kept per variant of the union). */
export type NewLiabilityEvent = LiabilityEvent extends infer E ? (E extends LiabilityEvent ? Omit<E, 'id'> : never) : never;

/** Settings of the loans section, stored under glassfolio_liability_settings. */
export interface LiabilitySettings {
    monthlyIncome: number | null;
    /** Keys of recurring debits the user said are not a loan */
    dismissedSuggestions: string[];
    /** Market rate for the rate watch (TGLA-037): read from the ECB or entered by the user */
    marketRate?: MarketRate;
}

export interface MarketRate {
    /** Annual percent */
    value: number;
    /** Month of the figure, YYYY-MM, or the day it was entered */
    period: string;
    source: 'ecb' | 'manual';
    /** When the ECB figure was last read (ISO), to read it again on its own */
    checkedAt?: string;
}
