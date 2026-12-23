/**
 * The contract every tax jurisdiction implements (Epic E55 — TGLA-352). Pages, settings and AI tools only talk to
 * this contract: they never test which country is selected. A new country is a new module registered in index.ts.
 *
 * A jurisdiction is its tax year, subdivision, profile, wrappers, forms, calendar and the computation of its report.
 */
import type { ZodType } from 'zod';
import type { TaxJurisdictionId } from '../../../types';
import type { RegistryCountry } from '../registry/schema';
import type { TaxYearWindow } from '../core/taxYear';
import type { TaxReport } from '../engine/report';
import type { TaxComputationInput } from '../engine/transactions';
import type { LeverContext, TaxLever } from '../engine/levers';
import type { GainSimulation, GainSimulationRequest } from '../engine/gainSimulation';
import type { GuideTopic } from '../engine/guide';
import type { EarnedIncomeKind, EarnedIncomeNature, EarnedIncomeYear } from '../engine/earnedIncome';
import type { PayslipKind } from '../documents/payslip';
import type { RentalField, RentalKind } from '../rental/rentalYear';
import type { DeclarationSpec } from '../declaration/declaration';
import type { DependantCare, HouseholdMember, HouseholdYear } from '../household/household';

export type JurisdictionId = TaxJurisdictionId & RegistryCountry;

export interface SubdivisionOption {
    id: string;
    /** Proper noun shown as is (French department names) */
    label?: string;
    /** i18n key when the name is translated (UK nations) */
    labelKey?: string;
}

/** A level below the country that changes something: deadlines in France, income tax bands in Scotland, rates in a US state. */
export interface SubdivisionSpec {
    kind: 'department' | 'region' | 'state';
    labelKey: string;
    infoKey: string;
    affects: ReadonlyArray<'calendar' | 'rates' | 'forms'>;
    options(): SubdivisionOption[];
    /** Short tag shown next to the choice (France: the online-declaration zone) */
    badgeKey?(id: string): string | undefined;
    /** Options listed but not computed yet: the settings warn about them */
    isSupported(id: string): boolean;
}

interface FieldBase<K extends string> {
    key: K;
    labelKey: string;
    infoKey: string;
    group: 'required' | 'optional';
}

export type ProfileFieldSpec<K extends string = string> =
    | (FieldBase<K> & { kind: 'select'; options: ReadonlyArray<{ value: string; labelKey: string }>; allowEmpty: boolean })
    | (FieldBase<K> & { kind: 'number_choice'; options: readonly number[] })
    | (FieldBase<K> & { kind: 'amount'; step: number })
    | (FieldBase<K> & { kind: 'toggle' })
    /** One amount per earlier year (carried losses), with the year of the notice they come from */
    | (FieldBase<K> & { kind: 'year_amounts'; years: number; asOfKey: string; asOfLabelKey: string });

/** A tax wrapper of the jurisdiction (PEA, assurance-vie… / ISA, SIPP…). */
export interface WrapperSpec {
    id: string;
    labelKey: string;
    treatment: 'exempt' | 'deferred' | 'favoured' | 'taxable';
}

export interface FormSpec {
    id: string;
    titleKey: string;
    officialUrl: string;
}

export interface Deadline {
    id: string;
    date: string;
    labelKey: string;
}

/** How the year's earned income is entered on the declaration page (TGLA-374); the page never tests the country. */
export interface EarnedIncomeSpec {
    /** Kinds of income offered, in the order shown */
    kinds: readonly EarnedIncomeKind[];
    /** What a line of a kind can be, when it changes the tax (E58); the first one is the default */
    natures: Partial<Record<EarnedIncomeKind, readonly EarnedIncomeNature[]>>;
    /** Actual professional costs can replace the flat deduction */
    actualExpenses: boolean;
    /** Documents read on the device */
    documents: ReadonlyArray<Exclude<PayslipKind, 'unknown'>>;
    /** What the amount of a line is: net taxable (France), gross pay (United Kingdom) */
    amountHintKey: string;
}

/** Something that does not hold together in a year's household: `tax:household.issues.<key>`. */
export interface HouseholdIssue {
    key: 'partnerMissing' | 'careNotAllowed' | 'birthDateMissing';
    memberId?: string;
}

/** Questions about the household a country needs; the page asks only these (Epic E58 — TGLA-378). */
export type HouseholdQuestion = 'separateReturns' | 'livesAlone' | 'raisedChildAlone' | 'disabled' | 'studying' | 'filing' | 'schooling' | 'support';

/** What a jurisdiction reads from the household of a year. */
export interface HouseholdSpec<P extends object> {
    questions: readonly HouseholdQuestion[];
    /** The profile the year is computed with */
    applyTo(profile: P, members: readonly HouseholdMember[], year: HouseholdYear): P;
    /** Everyone whose income and accounts go on the user's return */
    returnMembers(year: HouseholdYear): string[];
    /** How a person may count in the year, from their age */
    cares(member: HouseholdMember, facts: { studying: boolean; disabled: boolean }, taxYear: string): DependantCare[];
    issues(members: readonly HouseholdMember[], year: HouseholdYear, taxYear: string): HouseholdIssue[];
    /** Shares of the household (France); null where there is no such thing */
    shares(members: readonly HouseholdMember[], year: HouseholdYear): number | null;
}

export interface TaxJurisdictionModule<P extends object = object> {
    id: JurisdictionId;
    /** False while the module cannot compute a report yet: it is not offered in the settings */
    available: boolean;
    currency: 'EUR' | 'GBP';
    labelKey: string;
    subdivision?: SubdivisionSpec;
    taxYear: {
        containing(dateIso: string): string;
        window(label: string): TaxYearWindow | null;
        /** Tax years the user can pick, oldest first: the registry's, up to the one containing today */
        supported(todayIso: string): string[];
    };
    profile: {
        schema: ZodType<P>;
        defaults: P;
        fields: ReadonlyArray<ProfileFieldSpec<Extract<keyof P, string>>>;
    };
    wrappers: readonly WrapperSpec[];
    forms: readonly FormSpec[];
    earnedIncome: EarnedIncomeSpec;
    household: HouseholdSpec<P>;
    /** Kinds of letting its rules tell apart, the usual one first (Epic E58 — TGLA-381) */
    rentalKinds: readonly RentalKind[];
    /** Figures asked for each kind of letting */
    rentalFields(kind: RentalKind): readonly RentalField[];
    /** The year's return, prepared from every source, and the cheapest way to file it (Epic E58) */
    declaration: DeclarationSpec;
    calendar(taxYear: string, subdivisionId?: string): Deadline[];
    /** The year's report: pure, from the journal and the profile, every rate from the registry. `earnedIncome`: salaries, benefits and pensions of the year (TGLA-374); absent, the profile's single figure is used */
    compute(input: TaxComputationInput, options: { taxYear: string; profile: P; subdivisionId?: string | null; earnedIncome?: EarnedIncomeYear; birthDates?: Readonly<Record<string, string>> }): TaxReport;
    /** What one more gain would add to the tax of the year of a report */
    simulateGain(report: TaxReport, profile: P, request: GainSimulationRequest): GainSimulation;
    /** Legal ways to pay less: the whole catalogue of the jurisdiction, marked against the user's figures */
    levers(context: LeverContext): TaxLever[];
    /** The guide of the jurisdiction for a tax year: every subject, with the year's figures from the registry */
    guide(taxYear: string): GuideTopic[];
}
