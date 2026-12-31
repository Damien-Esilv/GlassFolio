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
import { z } from '../../../config/zodRuntime';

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
/** Marginal brackets: `to: null` is the open top bracket. In `years`, a rate by age or by time gone by, not by amount. */
export const BracketsParamSchema = z.object({
    kind: z.literal('brackets'),
    value: z.array(z.object({ from: amountValue, to: amountValue.nullable(), rate: rateValue }).strict()).min(1),
    unit: z.literal('years').optional(),
    sourceId,
}).strict();
/** A rate that changes during the tax year (UK CGT, 30 October 2024): each item applies from its date. */
export const ScheduleParamSchema = z.object({
    kind: z.literal('schedule'),
    value: z.array(z.object({ from: IsoDateSchema, rate: rateValue }).strict()).min(1),
    sourceId,
}).strict();

/** An amount that changes during the tax year (cap on aid donations, 14 October 2025): each item applies from its date. */
export const AmountScheduleParamSchema = z.object({
    kind: z.literal('amountSchedule'),
    value: z.array(z.object({ from: IsoDateSchema, amount: amountValue }).strict()).min(1),
    sourceId,
}).strict();

/** A fraction kept exact (UK chattels marginal relief: 5/3). */
export const RatioParamSchema = z.object({
    kind: z.literal('ratio'),
    numerator: z.int().positive(),
    denominator: z.int().positive(),
    sourceId,
}).strict();

/** When a rule applies. `pending`: voted, but not published in the official journal yet. */
export const PeriodParamSchema = z.object({
    kind: z.literal('period'),
    start: IsoDateSchema,
    end: IsoDateSchema.optional(),
    pending: z.literal(true).optional(),
    sourceId,
}).strict();

export type RateParam = z.infer<typeof RateParamSchema>;
export type AmountParam = z.infer<typeof AmountParamSchema>;
export type CountParam = z.infer<typeof CountParamSchema>;
export type BracketsParam = z.infer<typeof BracketsParamSchema>;
export type ScheduleParam = z.infer<typeof ScheduleParamSchema>;
export type RatioParam = z.infer<typeof RatioParamSchema>;
export type AmountScheduleParam = z.infer<typeof AmountScheduleParamSchema>;
export type PeriodParam = z.infer<typeof PeriodParamSchema>;
export type RegistryParam = RateParam | AmountParam | CountParam | BracketsParam | ScheduleParam | AmountScheduleParam | RatioParam | PeriodParam;
/** A figure an official source or the user can correct: a share of the law and a period cannot be */
export type FigureParam = Exclude<RegistryParam, RatioParam | PeriodParam>;
export const isFigure = (param: RegistryParam): param is FigureParam => param.kind !== 'ratio' && param.kind !== 'period';

export const ratioOf = ({ numerator, denominator }: RatioParam): number => numerator / denominator;
/** The rate of a scale in years, by an age or the time gone by: the last bracket that has started. */
export const rateAfter = ({ value }: BracketsParam, years: number): number => value.reduce((rate, bracket) => (years >= bracket.from ? bracket.rate : rate), value[0].rate);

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
    /** Part of a purchased life annuity that is taxed, by age when it started (CGI, art. 158, 6) */
    lifeAnnuity: z.object({
        under50: RateParamSchema,
        from50: RateParamSchema,
        from60: RateParamSchema,
        from70: RateParamSchema,
    }).strict(),
    /** Students, apprentices and interns (TGLA-377): pay exempt per person and year, and until when a child is attached */
    youth: z.object({
        /** Student jobs, all employers together (CGI, art. 81, 36°) */
        studentJobExemption: AmountParamSchema,
        /** Oldest age on 1 January of the income year for the student-job exemption */
        studentMaximumAge: CountParamSchema,
        /** Apprentices (CGI, art. 81 bis) and internship allowances */
        apprenticeExemption: AmountParamSchema,
        attachmentBeforeAge: CountParamSchema,
        studentAttachmentBeforeAge: CountParamSchema,
    }).strict(),
    /** What each extra half share may save at most (CGI, art. 197, I-2) */
    familyQuotient: z.object({
        halfShareCap: AmountParamSchema,
        /** Lone parent (box T): for the first two half shares together */
        singleParentCap: AmountParamSchema,
        /** Lived alone and raised a child alone for five years (box L) */
        formerSingleParentCap: AmountParamSchema,
        /** Further reduction per capped half share given for a disability or a veteran's card */
        disabilityComplement: AmountParamSchema,
        /** Further reduction for a widowed parent whose first two half shares are capped */
        widowedComplement: AmountParamSchema,
    }).strict(),
    /** Décote (CGI, art. 197, I-4) and the amount under which nothing is collected (art. 1657, 1 bis) */
    taxDiscount: z.object({
        single: AmountParamSchema,
        couple: AmountParamSchema,
        rate: RateParamSchema,
        collectionThreshold: AmountParamSchema,
    }).strict(),
    /** Reduction for residents of the overseas departments (CGI, art. 197, I-3) */
    overseasReduction: z.object({
        rate: RateParamSchema,
        cap: AmountParamSchema,
        /** French Guiana and Mayotte */
        remoteRate: RateParamSchema,
        remoteCap: AmountParamSchema,
    }).strict(),
    specialAllowances: z.object({
        /** Over 65 or disabled, per person (CGI, art. 157 bis) */
        senior: AmountParamSchema,
        seniorIncomeLimit: AmountParamSchema,
        seniorReduced: AmountParamSchema,
        seniorReducedIncomeLimit: AmountParamSchema,
        /** Per person attached who is married or has children (CGI, art. 196 B) */
        attachedFamily: AmountParamSchema,
    }).strict(),
    /** Support paid to adult children (CGI, art. 156, II-2°) */
    familySupport: z.object({
        adultChildCap: AmountParamSchema,
        /** Flat amount, without receipts, for an adult child living with the taxpayer */
        hostedChildFlat: AmountParamSchema,
    }).strict(),
    /** Reductions and credits of the return, and the ceilings of retirement savings */
    credits: z.object({
        donations: z.object({
            rate: RateParamSchema,
            incomeShareCap: RateParamSchema,
            aidRate: RateParamSchema,
            aidCap: AmountScheduleParamSchema,
        }).strict(),
        homeServices: z.object({ rate: RateParamSchema, cap: AmountParamSchema, perDependant: AmountParamSchema, maximumCap: AmountParamSchema }).strict(),
        childcare: z.object({ rate: RateParamSchema, capPerChild: AmountParamSchema, beforeAge: CountParamSchema }).strict(),
        unionDues: z.object({ rate: RateParamSchema, salaryShareCap: RateParamSchema }).strict(),
        /** Reduction per child studying on 31 December */
        schooling: z.object({ lowerSecondary: AmountParamSchema, upperSecondary: AmountParamSchema, higherEducation: AmountParamSchema }).strict(),
        /** `noReliefFromAge`: payments made from that age on are no longer deductible (since 2026) */
        retirementSavings: z.object({ floor: AmountParamSchema, ceiling: AmountParamSchema, noReliefFromAge: CountParamSchema.optional() }).strict(),
        /** Prestation compensatoire paid in cash within twelve months of the divorce (CGI, art. 199 octodecies) */
        divorceSettlement: z.object({ rate: RateParamSchema, cap: AmountParamSchema }).strict(),
    }).strict(),
    highIncome: z.object({
        /** Exceptional contribution on the reference income (CGI, art. 223 sexies) */
        single: BracketsParamSchema,
        couple: BracketsParamSchema,
        /** Minimum tax on high incomes (CDHR, CGI, art. 224), from 2025 */
        minimumTax: z.object({
            rate: RateParamSchema,
            singleThreshold: AmountParamSchema,
            coupleThreshold: AmountParamSchema,
            dependantIncrease: AmountParamSchema,
            coupleIncrease: AmountParamSchema,
            smoothingRate: RateParamSchema,
            smoothingSingleLimit: AmountParamSchema,
            smoothingCoupleLimit: AmountParamSchema,
        }).strict().optional(),
    }).strict(),
    /** Reference income (two years before) under which the 12.8 % advance on income can be waived on request */
    advanceWaiver: z.object({
        interestSingle: AmountParamSchema,
        interestCouple: AmountParamSchema,
        dividendsSingle: AmountParamSchema,
        dividendsCouple: AmountParamSchema,
    }).strict(),
    /** Savings accounts whose access depends on age or income */
    popularSavings: z.object({
        /** LEP: highest reference income for one share, and per extra half share; absent when not checked for the year */
        lep: z.object({ oneShare: AmountParamSchema, perHalfShare: AmountParamSchema }).strict().optional(),
        /** Plan d'épargne avenir climat */
        peac: z.object({ depositCap: AmountParamSchema, openBeforeAge: CountParamSchema }).strict(),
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
        /** The sale is declared, and the tax paid, within this */
        declaredWithin: CountParamSchema,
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
    /** Gifts received (droits de donation) and estates (droits de succession): allowances by tie, then a scale */
    gifts: z.object({
        /** Between a parent and a child, both ways */
        childAllowance: AmountParamSchema,
        grandchildAllowance: AmountParamSchema,
        greatGrandchildAllowance: AmountParamSchema,
        spouseAllowance: AmountParamSchema,
        siblingAllowance: AmountParamSchema,
        nephewAllowance: AmountParamSchema,
        /** On top of the one of the tie, for a person whose disability keeps them from working normally */
        disabledAllowance: AmountParamSchema,
        /** Allowances and lower brackets are available again after this long */
        renewalAfter: CountParamSchema,
        /** Family gift of money (CGI, art. 790 G): on top of the allowance, declared within a month */
        familyCash: AmountParamSchema,
        familyCashDonorBeforeAge: CountParamSchema,
        familyCashDeclaredWithin: CountParamSchema,
        /** Above this, the duties can wait until the giver's death */
        deferrableAbove: AmountParamSchema,
        lineScale: BracketsParamSchema,
        spouseScale: BracketsParamSchema,
        siblingScale: BracketsParamSchema,
        /** Nephews, nieces, and relatives up to the fourth degree */
        relativeRate: RateParamSchema,
        /** No family tie, a partner without a union included */
        unrelatedRate: RateParamSchema,
    }).strict(),
    estates: z.object({
        /** When no other allowance applies: grandchildren, relatives, friends */
        defaultAllowance: AmountParamSchema,
        declaredWithin: CountParamSchema,
        /** No declaration under these: to a spouse or in direct line, then to anyone else */
        undeclaredFamily: AmountParamSchema,
        undeclaredOthers: AmountParamSchema,
        /** Life insurance on a death, contributions paid before 70: what exceeds each beneficiary's allowance (CGI, art. 990 I) */
        lifeInsuranceScale: BracketsParamSchema,
        /** Contributions paid after 70: one allowance for every beneficiary together (CGI, art. 757 B) */
        lateContributionsAllowance: AmountParamSchema,
        /** Off the main home when the spouse, or a child under age or disabled, still lives in it (CGI, art. 764 bis) */
        mainResidenceReduction: RateParamSchema,
        /** Furniture and belongings are worth this share of everything else, unless an inventory says less (CGI, art. 764) */
        movablesFlatRate: RateParamSchema,
        /** Funeral costs taken off without a receipt (CGI, art. 775) */
        funeralCosts: AmountParamSchema,
        /** A brother or sister pays nothing when they lived together this long, and are this old or disabled (CGI, art. 796-0 ter) */
        siblingLivedTogether: CountParamSchema,
        siblingOlderThan: CountParamSchema,
        /** After a death outside France */
        declaredWithinAbroad: CountParamSchema,
        /** Late: interest by month, then a penalty once the declaration is this late */
        lateInterestMonthly: RateParamSchema,
        latePenalty: RateParamSchema,
        latePenaltyAfter: CountParamSchema,
    }).strict(),
    /** Money given for a new home or its energy works, exempt for a while: these gifts are never recalled (CGI, art. 790 A bis) */
    newHomeGifts: z.object({
        period: PeriodParamSchema,
        limit: AmountParamSchema,
        perReceiver: AmountParamSchema,
    }).strict().optional(),
    /** Money given to descendants of age at a single low rate, for a year; the family gift of money is higher meanwhile. The entries of later years keep it: these gifts count for fifteen years. */
    reducedGifts: z.object({
        period: PeriodParamSchema,
        rate: RateParamSchema,
        /** The rate when who receives passes on at least this share of it to people in need, before declaring it (CGI, art. 200, 1 ter) */
        charityRate: RateParamSchema,
        charityShare: RateParamSchema,
        /** From one person to another, then for everyone who gives to the same person */
        limit: AmountParamSchema,
        perReceiver: AmountParamSchema,
        familyCash: AmountParamSchema,
        declaredWithin: CountParamSchema,
    }).strict().optional(),
    /** What the deed of a given property costs: the notaire on the full value, taxes included, then the land taxes on what is given */
    notary: z.object({
        givenProperty: BracketsParamSchema,
        /** Money, securities, shares of a company: the notaire only */
        givenMoney: BracketsParamSchema,
        landTax: RateParamSchema,
        /** A part of the land tax, for collecting it */
        landTaxCollection: RateParamSchema,
        landRegister: RateParamSchema,
    }).strict().optional(),
    /** What a commitment takes off what is taxed of a family business, of leased farmland and of managed woods (CGI, art. 787 B to 790, 793 and 793 bis) */
    reliefs: z.object({
        business: RateParamSchema,
        /** Kept together before, then by each one who receives it, while one of them runs it */
        businessTogether: CountParamSchema,
        businessKept: CountParamSchema,
        businessRun: CountParamSchema,
        /** Nothing was signed before the death: the heirs still can, this soon after it */
        businessSignedWithin: CountParamSchema,
        /** Taken off the duties when all of it is given, its use included, before this age */
        businessGift: RateParamSchema,
        businessGiftBeforeAge: CountParamSchema,
        /** For each one who receives, up to the first limit, or the second one when it is kept longer; above it, the last rate */
        farmland: RateParamSchema,
        farmlandLimit: AmountParamSchema,
        farmlandLongLimit: AmountParamSchema,
        farmlandAbove: RateParamSchema,
        farmlandKept: CountParamSchema,
        farmlandKeptLonger: CountParamSchema,
        /** A lease as long as this, at least */
        farmlandLease: CountParamSchema,
        woodland: RatioParamSchema,
        woodlandManaged: CountParamSchema,
    }).strict().optional(),
    /** A property brought into a company that pays income tax by its members: free, except for the loan it takes over (CGI, art. 683 bis) */
    companies: z.object({ loanDuty: RateParamSchema }).strict(),
    /** What a usufruct is worth, by the age of the person who has it: the bare ownership is the rest (CGI, art. 669) */
    usufruct: z.object({
        byAge: BracketsParamSchema,
        /** A gift of the bare ownership closer to the death counts for nothing (CGI, art. 751) */
        givenBefore: CountParamSchema,
    }).strict(),
    /** Who inherits without a will, and what a will cannot take away (Code civil, art. 757 to 757-2, 913 and 914-1) */
    heirs: z.object({
        /** Full ownership for the spouse, next to children */
        spouseWithChildren: RatioParamSchema,
        /** For each parent alive, next to the spouse or to brothers and sisters */
        eachParent: RatioParamSchema,
        /** Reserved for the children together, by how many they are */
        reservedOneChild: RatioParamSchema,
        reservedTwoChildren: RatioParamSchema,
        reservedMoreChildren: RatioParamSchema,
        /** Reserved for the spouse when there is no child */
        reservedSpouse: RatioParamSchema,
    }).strict(),
    /** Dates that count after a death, taxes apart */
    afterDeath: z.object({
        funeralWithin: CountParamSchema,
        homeInsurerWithin: CountParamSchema,
        /** Nobody can make an heir choose before this; asked to, they have the time below; silent, they gave up after the last one */
        choiceFrom: CountParamSchema,
        choiceAnswerWithin: CountParamSchema,
        choiceExpires: CountParamSchema,
        survivorPensionAge: CountParamSchema,
        /** Heirs can pay the duties in parts; over longer when this share of the estate is hard to sell */
        instalmentsWithin: CountParamSchema,
        hardToSellShare: RateParamSchema,
        hardToSellWithin: CountParamSchema,
        /** Savings held through an employer are taken out without income tax this soon */
        companySavingsWithin: CountParamSchema,
    }).strict(),
    /** Loan between two people: its contract goes with the return above this (form 2062) */
    privateLoans: z.object({
        declaredAbove: AmountParamSchema,
    }).strict(),
    wealthTax: z.object({
        realEstateThreshold: AmountParamSchema,
        /** Taken off the value of the main residence (CGI, art. 973) */
        mainResidenceAllowance: RateParamSchema,
        /** Once the limit is passed, the scale starts lower than it (CGI, art. 977) */
        brackets: BracketsParamSchema,
        /** Relief just above the limit: a base less a share of the net wealth */
        reliefBase: AmountParamSchema,
        reliefRate: RateParamSchema,
        reliefBelow: AmountParamSchema,
    }).strict(),
    /** Unfurnished letting (revenus fonciers): micro-foncier or the real regime with its property deficit */
    rentalIncome: z.object({
        microThreshold: AmountParamSchema,
        microAllowance: RateParamSchema,
        /** Other management costs, a flat amount per property (line 222 of the 2044) */
        managementFlat: AmountParamSchema,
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
    /** Micro-businesses (CGI, art. 50-0 and 102 ter), and the tax paid on receipts instead of the scale (art. 151-0) */
    microBusiness: z.object({
        salesThreshold: AmountParamSchema,
        /** Services and liberal professions alike */
        servicesThreshold: AmountParamSchema,
        salesAllowance: RateParamSchema,
        servicesAllowance: RateParamSchema,
        liberalAllowance: RateParamSchema,
        /** Per person and per nature of receipts */
        minimumAllowance: AmountParamSchema,
        flatTaxSales: RateParamSchema,
        flatTaxServices: RateParamSchema,
        flatTaxLiberal: RateParamSchema,
        /** Reference income of two years before, for one share */
        flatTaxIncomeLimit: AmountParamSchema,
    }).strict(),
    farm: z.object({
        /** Average receipts of three years */
        microThreshold: AmountParamSchema,
        microAllowance: RateParamSchema,
        /** Above this other income, a farm loss only comes off farm profits (CGI, art. 156, I-1°) */
        lossIncomeLimit: AmountParamSchema,
    }).strict(),
    /** What reductions and credits together may save in a year (CGI, art. 200-0 A) */
    reductionCaps: z.object({
        general: AmountParamSchema,
        overseas: AmountParamSchema,
    }).strict(),
    /** Investments overseas (2042-IOM; CGI, art. 199 undecies A to D) */
    overseasInvestment: z.object({
        socialHousingCap: AmountParamSchema,
        otherCap: AmountParamSchema,
        /** Limits as a share of the taxable income, on option */
        socialHousingIncomeShare: RateParamSchema,
        otherIncomeShare: RateParamSchema,
        /** Part of the reduction handed over to who runs the investment: out of the limits */
        socialHousingPassedOn: RateParamSchema,
        leasedPassedOn: RateParamSchema,
        smallLeasedPassedOn: RateParamSchema,
        carryForward: CountParamSchema,
    }).strict(),
    foreignAccounts: z.object({
        bankAccountPenalty: AmountParamSchema,
        cryptoAccountPenalty: AmountParamSchema,
    }).strict(),
}).strict();

/** United Kingdom, by tax year 6 April – 5 April. Scotland has its own bands for everything but savings and dividends. */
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
        /** On top of the personal allowance; the part not used goes to the spouse or civil partner */
        blindPersonsAllowance: AmountParamSchema,
    }).strict(),
    /** Bands of taxable income, once the personal allowance is taken off */
    scottishIncomeTax: z.object({ brackets: BracketsParamSchema }).strict(),
    /** Self-employed people: Class 4 on profits; Class 2 only by choice since April 2024 */
    nationalInsurance: z.object({
        lowerProfitsLimit: AmountParamSchema,
        upperProfitsLimit: AmountParamSchema,
        mainRate: RateParamSchema,
        upperRate: RateParamSchema,
        /** What an employee pays between the same limits: caps Class 4 for someone who is both */
        employeeRate: RateParamSchema,
        class2Weekly: AmountParamSchema,
        /** From these profits, Class 2 counts as paid: choosing to pay it is for smaller ones */
        smallProfitsThreshold: AmountParamSchema,
    }).strict(),
    studentLoan: z.object({
        plan1: AmountParamSchema,
        plan2: AmountParamSchema,
        plan4: AmountParamSchema,
        /** Nobody repays it before April 2026 */
        plan5: AmountParamSchema.optional(),
        postgraduate: AmountParamSchema,
        rate: RateParamSchema,
        postgraduateRate: RateParamSchema,
        /** Savings, dividends, rents…: counted, and then in full, only above this */
        unearnedFrom: AmountParamSchema,
    }).strict(),
    selfEmployment: z.object({
        /** From this turnover, the full pages (SA103F) replace the short ones (SA103S) */
        fullPageFrom: AmountParamSchema,
        annualInvestmentAllowance: AmountParamSchema,
        mainPoolRate: RateParamSchema,
        specialPoolRate: RateParamSchema,
        /** A pool of this much or less can be written off at once */
        smallPool: AmountParamSchema,
        /** Losses set against other income are capped at this amount, or at this share of the income if it is more */
        lossReliefCap: AmountParamSchema,
        lossReliefShare: RateParamSchema,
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
        /** What everyone together can pay into the Junior ISA of one child */
        juniorAllowance: AmountParamSchema,
        /** It goes on growing without tax this long after the death of its owner */
        keptAfterDeath: CountParamSchema,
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
        /** The tax on the gain of a property given away can be paid over this long, a part each year */
        giftInstalments: CountParamSchema,
    }).strict(),
    pension: z.object({
        /** Pension contributions that get tax relief each year */
        annualAllowance: AmountParamSchema,
        /** Unused allowance of this many earlier years can be carried forward */
        carryForwardYears: CountParamSchema,
        /** What someone without earnings can pay in a year and still get the basic rate added */
        netWithoutEarnings: AmountParamSchema,
        /** Payments get tax relief up to the earnings of the year, and always up to this */
        earningsFloor: AmountParamSchema,
        /** Inherited from someone of this age or more, it is income of whoever receives it */
        taxedAfterDeathFromAge: CountParamSchema,
    }).strict(),
    selfAssessment: z.object({
        /** Foreign interest and dividends up to these go on the main return (SA100); above, on the Foreign pages (SA106) */
        foreignInterestOnMainReturn: AmountParamSchema,
        foreignDividendsOnMainReturn: AmountParamSchema,
        /** Two payments on account are due when last year's bill reaches this… */
        paymentOnAccountFrom: AmountParamSchema,
        /** …unless more than this share of the tax was taken at source */
        taxedAtSourceShare: RateParamSchema,
    }).strict(),
    /** Gifts and estates: the giver's estate pays, hardly ever the person who receives */
    gifts: z.object({
        estateThreshold: AmountParamSchema,
        estateRate: RateParamSchema,
        /** A gift is out of the giver's estate after this long */
        forgottenAfter: CountParamSchema,
        /** Interest a child gets on money given by a parent: above this, it is taxed as the parent's */
        childInterestLimit: AmountParamSchema,
    }).strict(),
    /** Inheritance Tax beyond its threshold and rate: the home, exempt gifts, charities, business, no will, deadlines */
    estates: z.object({
        /** On top of the threshold when a home goes to children or grandchildren, for its value at most */
        residenceBand: AmountParamSchema,
        /** Above this estate, the band loses this share of the excess */
        residenceTaperAbove: AmountParamSchema,
        residenceTaperRate: RateParamSchema,
        /** Rate when at least this share of the net estate goes to charity */
        charityRate: RateParamSchema,
        charityShare: RateParamSchema,
        /** Gifts of a tax year that never count, and how long what is left of it can still be used */
        annualExemption: AmountParamSchema,
        annualCarryForward: CountParamSchema,
        smallGift: AmountParamSchema,
        weddingChild: AmountParamSchema,
        weddingGrandchild: AmountParamSchema,
        weddingOther: AmountParamSchema,
        /** Tax on a gift above the threshold, by the years between the gift and the death */
        giftTaper: BracketsParamSchema,
        /** Business and farm property: exempt up to this, then at the rate below. Without a limit before 6 April 2026 */
        fullReliefCap: AmountParamSchema.optional(),
        reliefAboveCap: RateParamSchema.optional(),
        /** Owned at least this long; farmland that someone else farms, longer */
        reliefHeldFor: CountParamSchema,
        letLandHeldFor: CountParamSchema,
        /** Relief on shares of a market that is not a recognised stock exchange, such as AIM */
        marketSharesRelief: RateParamSchema,
        /** No will, with children (England and Wales): the spouse has this first, then half of the rest */
        spouseLegacy: AmountParamSchema,
        /** The tax is due at the end of this month after the death; the account of the estate, within the time below */
        payWithin: CountParamSchema,
        reportWithin: CountParamSchema,
        /** What takes time to sell can be paid for in yearly parts */
        instalments: CountParamSchema,
        /** The band a first spouse did not use is claimed this soon after the second death */
        bandClaimWithin: CountParamSchema,
        /** Pension money not used yet belongs to the estate */
        pensionsCount: PeriodParamSchema,
        /** A home sold or given since then can still bring its band */
        downsizedSince: PeriodParamSchema,
    }).strict(),
    /** Dates that count after a death, taxes apart */
    afterDeath: z.object({
        registerWithin: CountParamSchema,
        registerWithinScotland: CountParamSchema,
        /** How long the number given by the registrar works; how soon a partner claims to have all of the help */
        tellOnceWithin: CountParamSchema,
        supportClaimWithin: CountParamSchema,
        /** Heirs can pass their share on this long, and tell HMRC when more tax is due */
        variationWithin: CountParamSchema,
        variationToldWithin: CountParamSchema,
        /** Sold for less than on the day of the death: the lower price counts, for shares then for land */
        sharesLossWithin: CountParamSchema,
        landLossWithin: CountParamSchema,
    }).strict(),
    /** Part of the personal allowance a low earner gives to a basic-rate spouse or civil partner */
    marriageAllowance: z.object({
        transfer: AmountParamSchema,
    }).strict(),
    /** High Income Child Benefit Charge, on the higher earner of the couple */
    childBenefitCharge: z.object({
        threshold: AmountParamSchema,
        fullChargeFrom: AmountParamSchema,
        /** One step of the charge for each of these pounds above the threshold */
        stepAmount: AmountParamSchema,
        stepRate: RateParamSchema,
        eldestWeekly: AmountParamSchema,
        otherWeekly: AmountParamSchema,
    }).strict(),
    /** From 2025-26, the Winter Fuel Payment is paid back in full above this income */
    winterFuelCharge: z.object({
        threshold: AmountParamSchema,
    }).strict().optional(),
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
        if (param.kind === 'period' && param.end !== undefined && param.end < param.start) {
            ctx.addIssue({ code: 'custom', message: `${path} ends before it starts`, path: ['params', ...path.split('.')] });
        }
        if (param.kind === 'schedule' || param.kind === 'amountSchedule') {
            const items: ReadonlyArray<{ from: string }> = param.value;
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
