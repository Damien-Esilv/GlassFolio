/**
 * Tax registry schema (Epic E55 — TGLA-351).
 *
 * Every rate, threshold and form box the tax module uses lives in a registry entry, one per (country, tax year),
 * and every value names the official source it comes from. Nothing in the tax rules is a literal: a test fails when
 * one appears in `src/services/tax/jurisdictions/**\/rules`.
 *
 * The schema is strict on purpose: an unknown key, a rate outside [0, 1], a value without a known source or a
 * malformed period is refused: a broken entry fails the tests before it can ship.
 */
import { z } from 'zod';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export const IsoDateSchema = z.string().regex(ISO_DATE).refine(value => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), {
    message: 'Invalid calendar date',
});

export const RegistrySourceSchema = z.object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
    sourceName: z.string().min(1),
    sourceUrl: z.url({ protocol: /^https$/ }),
    officialReference: z.string().min(1),
    effectiveFrom: IsoDateSchema,
    lastVerifiedAt: IsoDateSchema,
    retrievedVia: z.enum(['openfisca', 'govuk-content', 'manual']),
}).strict();

const sourceId = z.string().min(1);
const rateValue = z.number().min(0).max(1);
const amountValue = z.number().nonnegative().finite();

export const RateParamSchema = z.object({ kind: z.literal('rate'), value: rateValue, sourceId }).strict();
/** An amount in the entry's currency. */
export const AmountParamSchema = z.object({ kind: z.literal('amount'), value: amountValue, sourceId }).strict();
export const CountParamSchema = z.object({
    kind: z.literal('count'),
    value: z.int().nonnegative(),
    unit: z.enum(['days', 'months', 'years']),
    sourceId,
}).strict();
/** Marginal brackets: `to: null` is the open top bracket. */
export const BracketsParamSchema = z.object({
    kind: z.literal('brackets'),
    value: z.array(z.object({ from: amountValue, to: amountValue.nullable(), rate: rateValue }).strict()).min(1),
    sourceId,
}).strict();
/** A rate that changes during the tax year (UK CGT, 30 October 2024): each item applies from its date. */
export const ScheduleParamSchema = z.object({
    kind: z.literal('schedule'),
    value: z.array(z.object({ from: IsoDateSchema, rate: rateValue }).strict()).min(1),
    sourceId,
}).strict();

/** A fraction kept exact (UK chattels marginal relief: 5/3). */
export const RatioParamSchema = z.object({
    kind: z.literal('ratio'),
    numerator: z.int().positive(),
    denominator: z.int().positive(),
    sourceId,
}).strict();

export type RateParam = z.infer<typeof RateParamSchema>;
export type AmountParam = z.infer<typeof AmountParamSchema>;
export type CountParam = z.infer<typeof CountParamSchema>;
export type BracketsParam = z.infer<typeof BracketsParamSchema>;
export type ScheduleParam = z.infer<typeof ScheduleParamSchema>;
export type RatioParam = z.infer<typeof RatioParamSchema>;
export type RegistryParam = RateParam | AmountParam | CountParam | BracketsParam | ScheduleParam | RatioParam;

/** France, by income year (calendar year). */
export const FrParamsSchema = z.object({
    pfu: z.object({
        /** Income-tax part of the flat tax (prélèvement forfaitaire unique) */
        incomeTax: RateParamSchema,
    }).strict(),
    socialContributions: z.object({
        /** CSG on investment income (dividends, interest, PEA gains): produits de placement */
        csgInvestmentIncome: RateParamSchema,
        /** CSG on capital gains and other wealth income: revenus du patrimoine */
        csgCapitalGains: RateParamSchema,
        /** CSG kept at its former rate: life insurance, home savings plans, rental income, real-estate gains */
        csgReducedCategories: RateParamSchema,
        crds: RateParamSchema,
        solidarityLevy: RateParamSchema,
        /** Part of the CSG deductible from next year's taxable income when the barème is chosen */
        deductibleCsg: RateParamSchema,
    }).strict(),
    incomeTax: z.object({
        brackets: BracketsParamSchema,
        dividendAllowanceRate: RateParamSchema,
    }).strict(),
    /** Salaries and pensions (TGLA-374): what is deducted before the barème */
    earnedIncome: z.object({
        /** Flat deduction for professional costs on salaries and unemployment benefits, per earner (CGI, art. 83, 3°) */
        salaryDeductionRate: RateParamSchema,
        salaryDeductionMinimum: AmountParamSchema,
        salaryDeductionMaximum: AmountParamSchema,
        /** Allowance on pensions: the minimum is per pensioner, the maximum per household (CGI, art. 158, 5-a) */
        pensionAllowanceRate: RateParamSchema,
        pensionAllowanceMinimum: AmountParamSchema,
        pensionAllowanceMaximum: AmountParamSchema,
    }).strict(),
    securities: z.object({
        lossCarryForward: CountParamSchema,
    }).strict(),
    crypto: z.object({
        /** Total disposals of the year at or below this amount are exempt */
        exemptionThreshold: AmountParamSchema,
    }).strict(),
    movables: z.object({
        metalsFlatTax: RateParamSchema,
        objectsFlatTax: RateParamSchema,
        flatTaxCrds: RateParamSchema,
        objectsExemptionThreshold: AmountParamSchema,
        gainsIncomeTax: RateParamSchema,
        abatementPerYear: RateParamSchema,
        abatementStartsAfter: CountParamSchema,
        exemptAfter: CountParamSchema,
    }).strict(),
    pea: z.object({
        depositCap: AmountParamSchema,
        combinedCapWithPme: AmountParamSchema,
        taxFreeAfter: CountParamSchema,
    }).strict(),
    lifeInsurance: z.object({
        allowanceSingle: AmountParamSchema,
        allowanceCouple: AmountParamSchema,
        reducedRateAfter: CountParamSchema,
        reducedRate: RateParamSchema,
        premiumsThreshold: AmountParamSchema,
        /** At death: each beneficiary receives this free of the levy, for premiums paid before the age below */
        deathAllowancePerBeneficiary: AmountParamSchema,
        premiumsBeforeAge: CountParamSchema,
    }).strict(),
    /** Gifts during lifetime: each parent gives each child this free of gift tax, again after the period below */
    gifts: z.object({
        childAllowance: AmountParamSchema,
        renewalAfter: CountParamSchema,
    }).strict(),
    wealthTax: z.object({
        realEstateThreshold: AmountParamSchema,
    }).strict(),
    /** Unfurnished letting (revenus fonciers): micro-foncier or the real regime with its property deficit */
    rentalIncome: z.object({
        microThreshold: AmountParamSchema,
        microAllowance: RateParamSchema,
        /** Deficit (other than loan interest) set against the household's total income */
        deficitCap: AmountParamSchema,
        /** The same cap when the deficit comes from energy-renovation works that lift the home to class A–D */
        deficitEnergyCap: AmountParamSchema,
        deficitCarryForward: CountParamSchema,
    }).strict(),
    /** Furnished letting by a non-professional (LMNP): micro-BIC or the real regime with depreciation */
    furnishedLetting: z.object({
        longTermThreshold: AmountParamSchema,
        longTermAllowance: RateParamSchema,
        touristClassifiedThreshold: AmountParamSchema,
        touristClassifiedAllowance: RateParamSchema,
        touristUnclassifiedThreshold: AmountParamSchema,
        touristUnclassifiedAllowance: RateParamSchema,
        /** Equipment worth at most this, excluding VAT, is expensed in the year of purchase instead of depreciated */
        smallEquipmentThreshold: AmountParamSchema,
        /** Usual useful life of furniture and appliances, and of the building (land is never depreciated) */
        furnitureUsefulLife: CountParamSchema,
        buildingUsefulLife: CountParamSchema,
        /** Usual share of land in the price of a flat, used until the user gives the real one */
        landShare: RateParamSchema,
        /** Above these receipts (and above the household's earned income) the letting becomes professional (LMP) */
        professionalThreshold: AmountParamSchema,
        deficitCarryForward: CountParamSchema,
    }).strict(),
    foreignAccounts: z.object({
        bankAccountPenalty: AmountParamSchema,
        cryptoAccountPenalty: AmountParamSchema,
    }).strict(),
}).strict();

/** United Kingdom (England, Wales and Northern Ireland), by tax year 6 April – 5 April. */
export const UkParamsSchema = z.object({
    incomeTax: z.object({
        personalAllowance: AmountParamSchema,
        /** The personal allowance falls by £1 for every £2 of income above this */
        allowanceTaperThreshold: AmountParamSchema,
        /** Allowance lost per pound of income above the threshold (1/2) */
        allowanceTaperRatio: RatioParamSchema,
        basicRateBand: AmountParamSchema,
        additionalRateThreshold: AmountParamSchema,
        basicRate: RateParamSchema,
        higherRate: RateParamSchema,
        additionalRate: RateParamSchema,
        /** Trading and miscellaneous income (crypto rewards included) up to this is tax-free; above it, it is deducted instead of the real expenses */
        tradingAllowance: AmountParamSchema,
    }).strict(),
    capitalGains: z.object({
        annualExemptAmount: AmountParamSchema,
        basicRate: ScheduleParamSchema,
        higherRate: ScheduleParamSchema,
        /** Acquisitions within this many days after a disposal are matched to it (bed and breakfasting) */
        bedAndBreakfastWindow: CountParamSchema,
        /** A loss must be reported within this many years after the end of its tax year, then it is carried forward */
        lossClaimYears: CountParamSchema,
    }).strict(),
    dividends: z.object({
        allowance: AmountParamSchema,
        ordinaryRate: RateParamSchema,
        upperRate: RateParamSchema,
        additionalRate: RateParamSchema,
    }).strict(),
    savings: z.object({
        personalSavingsAllowanceBasic: AmountParamSchema,
        personalSavingsAllowanceHigher: AmountParamSchema,
        startingRateBand: AmountParamSchema,
    }).strict(),
    isa: z.object({
        annualAllowance: AmountParamSchema,
        lifetimeIsaAllowance: AmountParamSchema,
        /** Government bonus on what is paid into a Lifetime ISA */
        lifetimeIsaBonus: RateParamSchema,
    }).strict(),
    chattels: z.object({
        exemption: AmountParamSchema,
        /** Gain capped at this multiple of the proceeds above the exemption (marginal relief, 5/3) */
        marginalReliefFactor: RatioParamSchema,
    }).strict(),
    property: z.object({
        /** Rental or property income up to this is tax-free, or deducted instead of the real expenses */
        propertyAllowance: AmountParamSchema,
        /** Rent from a furnished room in the taxpayer's own home, tax-free up to this */
        rentARoomRelief: AmountParamSchema,
        /** A gain on a UK residential property is reported and paid within this many days of completion */
        residentialReportingDays: CountParamSchema,
    }).strict(),
    pension: z.object({
        /** Pension contributions that get tax relief each year */
        annualAllowance: AmountParamSchema,
        /** Unused allowance of this many earlier years can be carried forward */
        carryForwardYears: CountParamSchema,
    }).strict(),
    selfAssessment: z.object({
        /** Foreign interest or dividends up to this go on the main return (SA100); above it, on the Foreign pages (SA106) */
        foreignIncomeOnMainReturn: AmountParamSchema,
    }).strict(),
}).strict();

export type FrParams = z.infer<typeof FrParamsSchema>;
export type UkParams = z.infer<typeof UkParamsSchema>;

/** A form box the tax report fills, by what it holds; box numbers change between years, so they live here. */
export const FormBoxSchema = z.object({
    formId: z.string().min(1),
    boxId: z.string().min(1),
    concept: z.string().regex(/^[a-z][a-z0-9_]*$/),
    sourceId,
}).strict();
export type FormBox = z.infer<typeof FormBoxSchema>;

const entryBase = {
    schemaVersion: z.literal(1),
    taxYear: z.string().min(4),
    /** Bumped on every change to the entry, shown in the rates badge */
    revision: z.int().positive(),
    /** `provisional`: some values are not voted yet (e.g. the next barème), the latest known ones are carried over */
    status: z.enum(['final', 'provisional']),
    period: z.object({ start: IsoDateSchema, end: IsoDateSchema }).strict(),
    sources: z.array(RegistrySourceSchema).min(1),
    forms: z.array(FormBoxSchema),
};

export const FrRegistryEntrySchema = z.object({
    ...entryBase,
    countryCode: z.literal('FR'),
    currency: z.literal('EUR'),
    params: FrParamsSchema,
}).strict();

export const UkRegistryEntrySchema = z.object({
    ...entryBase,
    countryCode: z.literal('UK'),
    currency: z.literal('GBP'),
    params: UkParamsSchema,
}).strict();

export type FrRegistryEntry = z.infer<typeof FrRegistryEntrySchema>;
export type UkRegistryEntry = z.infer<typeof UkRegistryEntrySchema>;
export type RegistryEntry = FrRegistryEntry | UkRegistryEntry;
export type RegistrySource = z.infer<typeof RegistrySourceSchema>;
export type RegistryCountry = RegistryEntry['countryCode'];

/** Every parameter of an entry with its dotted path (`pfu.incomeTax`), in declaration order. */
export function listParams(params: RegistryEntry['params']): Array<{ path: string; param: RegistryParam }> {
    const found: Array<{ path: string; param: RegistryParam }> = [];
    const walk = (node: unknown, path: string): void => {
        if (!node || typeof node !== 'object') return;
        const record = node as Record<string, unknown>;
        if (typeof record.kind === 'string' && typeof record.sourceId === 'string') {
            found.push({ path, param: record as unknown as RegistryParam });
            return;
        }
        for (const [key, child] of Object.entries(record)) walk(child, path ? `${path}.${key}` : key);
    };
    walk(params, '');
    return found;
}

const FR_TAX_YEAR = /^(\d{4})$/;
const UK_TAX_YEAR = /^(\d{4})-(\d{2})$/;

/** The period a tax year label stands for: the calendar year in France, 6 April – 5 April in the UK. */
export function expectedPeriod(countryCode: RegistryCountry, taxYear: string): { start: string; end: string } | null {
    if (countryCode === 'FR') {
        const match = FR_TAX_YEAR.exec(taxYear);
        return match ? { start: `${match[1]}-01-01`, end: `${match[1]}-12-31` } : null;
    }
    const match = UK_TAX_YEAR.exec(taxYear);
    if (!match) return null;
    const startYear = Number(match[1]);
    if ((startYear + 1) % 100 !== Number(match[2])) return null;
    return { start: `${startYear}-04-06`, end: `${startYear + 1}-04-05` };
}

function checkEntry(entry: RegistryEntry, ctx: z.RefinementCtx): void {
    const sourceIds = new Set<string>();
    entry.sources.forEach((source, index) => {
        if (sourceIds.has(source.id)) ctx.addIssue({ code: 'custom', message: `Duplicate source id ${source.id}`, path: ['sources', index, 'id'] });
        sourceIds.add(source.id);
    });

    const period = expectedPeriod(entry.countryCode, entry.taxYear);
    if (!period) {
        ctx.addIssue({ code: 'custom', message: `Malformed tax year ${entry.taxYear}`, path: ['taxYear'] });
    } else if (period.start !== entry.period.start || period.end !== entry.period.end) {
        ctx.addIssue({ code: 'custom', message: `Period must be ${period.start} – ${period.end}`, path: ['period'] });
    }

    for (const { path, param } of listParams(entry.params)) {
        if (!sourceIds.has(param.sourceId)) {
            ctx.addIssue({ code: 'custom', message: `Unknown source ${param.sourceId} for ${path}`, path: ['params', ...path.split('.')] });
        }
        if (param.kind === 'brackets') {
            const brackets = param.value;
            brackets.forEach((bracket, index) => {
                const previous = brackets[index - 1];
                const isLast = index === brackets.length - 1;
                if (index === 0 && bracket.from !== 0) ctx.addIssue({ code: 'custom', message: `${path} must start at 0`, path: ['params', ...path.split('.')] });
                if (previous && previous.to !== bracket.from) ctx.addIssue({ code: 'custom', message: `${path} brackets must be contiguous`, path: ['params', ...path.split('.')] });
                if (isLast !== (bracket.to === null)) ctx.addIssue({ code: 'custom', message: `${path}: only the top bracket is open`, path: ['params', ...path.split('.')] });
                if (bracket.to !== null && bracket.to <= bracket.from) ctx.addIssue({ code: 'custom', message: `${path} bracket is empty`, path: ['params', ...path.split('.')] });
            });
        }
        if (param.kind === 'schedule') {
            const items = param.value;
            if (items[0]?.from !== entry.period.start) ctx.addIssue({ code: 'custom', message: `${path} must start on ${entry.period.start}`, path: ['params', ...path.split('.')] });
            items.forEach((item, index) => {
                if (item.from > entry.period.end || (index > 0 && item.from <= items[index - 1].from)) {
                    ctx.addIssue({ code: 'custom', message: `${path} dates must increase within the tax year`, path: ['params', ...path.split('.')] });
                }
            });
        }
    }

    for (const [index, box] of entry.forms.entries()) {
        if (!sourceIds.has(box.sourceId)) ctx.addIssue({ code: 'custom', message: `Unknown source ${box.sourceId}`, path: ['forms', index, 'sourceId'] });
    }
}

export const RegistryEntrySchema = z.discriminatedUnion('countryCode', [FrRegistryEntrySchema, UkRegistryEntrySchema])
    .superRefine((entry, ctx) => checkEntry(entry as RegistryEntry, ctx));

/** The set of entries the app bundles: one per (country, tax year). */
export const RegistryBundleSchema = z.object({
    schemaVersion: z.literal(1),
    publishedAt: IsoDateSchema,
    entries: z.array(RegistryEntrySchema).min(1),
}).strict().superRefine((bundle, ctx) => {
    const seen = new Set<string>();
    bundle.entries.forEach((entry, index) => {
        const key = `${entry.countryCode}:${entry.taxYear}`;
        if (seen.has(key)) ctx.addIssue({ code: 'custom', message: `Duplicate entry ${key}`, path: ['entries', index] });
        seen.add(key);
    });
});

export type RegistryBundle = z.infer<typeof RegistryBundleSchema>;
