/**
 * Tax Rules — Year-Versioned French Fiscal Rules
 * 
 * Contains rates, thresholds, form/case mappings, and IR brackets
 * for each supported fiscal year.
 * 
 * IMPORTANT: Each year's rules are independent. A change in 2025 law
 * must NOT retroactively modify 2024 calculations.
 * 
 * Sources:
 * - Légifrance / CGI (versions temporelles)
 * - BOFiP-Impôts
 * - DGFiP formulaires et notices officielles
 */

import { TAX_FORMS, CGI_ARTICLES, BOFIP_REFS } from '../../constants/fiscalConstants';
import { listRegistryTaxYears, resolveRegistryEntry } from '../tax/registry/loadRegistry';
import type { FrRegistryEntry } from '../tax/registry/schema';

// ============================================================================
// TYPES
// ============================================================================

/** Income tax bracket for the barème progressif */
export interface IRBracket {
    /** Lower bound (inclusive) of the bracket */
    min: number;
    /** Upper bound (exclusive, Infinity for last bracket) */
    max: number;
    /** Tax rate as a decimal (e.g., 0.30 for 30%) */
    rate: number;
}

/** PEA taxation rule based on plan age */
export interface PEATaxRule {
    /** Minimum age of the plan in years (inclusive) */
    minAgeYears: number;
    /** Maximum age of the plan in years (exclusive, Infinity for last bracket) */
    maxAgeYears: number;
    /** Income tax rate on gains upon withdrawal */
    incomeTaxRate: number;
    /** Social contributions rate on gains upon withdrawal */
    socialRate: number;
    /** Whether withdrawal triggers plan closure */
    closesOnWithdrawal: boolean;
    /** Description of the consequences */
    description: string;
    /** Legal reference */
    legalReference: string;
}

/** Form/case mapping definition for a specific fiscal year */
export interface FormCaseDefinition {
    form: string;
    caseId: string;
    description: string;
    descriptionFr: string;
    /** Which event types populate this case */
    applicableTo: string[];
    /** Legal reference */
    legalReference?: string;
}

/** Complete fiscal year rule set */
export interface FiscalYearRules {
    /** ISO 3166-1 alpha-2 country code this rule set applies to */
    country: string;
    /** Fiscal year identifier */
    year: string;
    /** Declaration year (year + 1 typically) */
    declarationYear: string;

    // --- PFU (Prélèvement Forfaitaire Unique) ---
    pfu: {
        /** Total PFU rate (IR + Social) */
        totalRate: number;
        /** IR component of the PFU */
        irRate: number;
        /** Social contributions component */
        socialRate: number;
    };

    // --- Sale of precious metals and precious objects (TGLA-284) ---
    preciousGoods: {
        /** Taxe forfaitaire on the sale price of gold, silver, platinum coins and bars (art. 150 VI) */
        metalsRate: number;
        /** Taxe forfaitaire on the sale price of jewellery, art, collection items and antiques */
        objectsRate: number;
        /** CRDS added to the taxe forfaitaire */
        crdsRate: number;
        /** Objects, and other movables, sold for at most this price per object are exempt (art. 150 VJ, 150 UA) */
        exemptionThreshold: number;
        /** Income tax on the gain when the gains regime applies (art. 200 B) */
        gainsIncomeTaxRate: number;
        /**
         * Social levies on that gain. Assumed to be the year's capital-gains rate: whether the LFSS 2026 increase
         * reaches gains under art. 150 UA could not be checked on Légifrance.
         */
        gainsSocialRate: number;
        /** Abatement on the gain for each full year held beyond `abatementAfterYears` (art. 150 VL) */
        abatementPerYear: number;
        abatementAfterYears: number;
        legalReference: string;
    };

    // --- Social Contributions breakdown ---
    socialContributions: {
        /** Total social contributions rate */
        totalRate: number;
        /** CSG rate */
        csgRate: number;
        /** CRDS rate */
        crdsRate: number;
        /** Prélèvement de solidarité */
        solidarityRate: number;
        /** CSG déductible rate (when barème option is chosen) */
        deductibleCSGRate: number;
        /**
         * Rate on investment income (dividends, interest) when it differs from the rate above, which
         * applies to capital gains. Income 2025: gains already at 18.6 % (LFSS 2026), dividends and
         * interest received in 2025 still at 17.2 % (the increase applies to them from 2026-01-01).
         */
        placementIncomeRate?: number;
    };

    // --- Barème progressif de l'IR ---
    irBrackets: IRBracket[];

    // --- Dividend specifics ---
    dividends: {
        /** Abattement of 40% on dividends when opting for barème */
        abatementRate: number;
        /** Whether the 40% abattement applies */
        hasAbatement: boolean;
        /** Legal reference for the abattement */
        legalReference: string;
    };

    // --- Crypto specifics (Art. 150 VH bis) ---
    crypto: {
        /** Annual cession threshold below which gains are exempt */
        exemptionThreshold: number;
        /** PFU rate for crypto gains */
        pfuRate: number;
        /** Whether crypto-to-crypto exchanges are tax-neutral */
        cryptoCryptoNeutral: boolean;
        /** Legal reference */
        legalReference: string;
        /** Whether stablecoins are treated as crypto (not fiat) for exchange purposes */
        stablecoinAsCrypto: boolean;
    };

    // --- PEA rules ---
    pea: {
        /** Tax rules by plan age */
        taxByAge: PEATaxRule[];
        /** Maximum cumulative deposit amount */
        maxDeposit: number;
        /** PEA-PME maximum deposit */
        maxDepositPME: number;
        /** Combined PEA + PEA-PME ceiling */
        combinedCeiling: number;
        /** Legal reference */
        legalReference: string;
    };

    // --- Capital loss carryforward ---
    lossCarryforward: {
        /** Maximum years losses can be carried forward */
        maxYears: number;
        /** Legal reference */
        legalReference: string;
    };

    // --- Foreign account declarations ---
    foreignAccounts: {
        /** Whether declaration is required for foreign bank accounts */
        bankAccountsRequired: boolean;
        /** Whether declaration is required for foreign crypto/digital asset accounts */
        cryptoAccountsRequired: boolean;
        /** Applicable form for bank accounts */
        bankForm: string;
        /** Applicable form for crypto accounts */
        cryptoForm: string;
        /** Fine per undeclared account */
        finePerAccount: number;
        /** Maximum fine percentage of account balance */
        maxFinePercent?: number;
        /** Legal reference */
        legalReference: string;
    };

    // --- Key form/case definitions ---
    formCases: FormCaseDefinition[];
}

// ============================================================================
// RULES FROM THE TAX REGISTRY (Epic E55 — TGLA-351)
// ============================================================================
// Every rate and threshold below is read from the registry (src/services/tax/registry/data), where each value names
// its official source. This module only reshapes an entry into the FiscalYearRules the current engine reads; it goes
// away with src/services/fiscal/ once the new engine replaces it (TGLA-367).

/** Form boxes the current engine maps (descriptive; the registry versions the box numbers for the new engine). */
const FORM_CASES: FormCaseDefinition[] = [
    // 2042 — Capital gains
    {
        form: TAX_FORMS.FORM_2042,
        caseId: '3VG',
        description: 'Net capital gains on securities (CTO)',
        descriptionFr: 'Plus-values nettes sur cessions de valeurs mobilières (CTO)',
        applicableTo: ['capital_gain'],
        legalReference: CGI_ARTICLES.ART_150_0_A,
    },
    {
        form: TAX_FORMS.FORM_2042,
        caseId: '3VH',
        description: 'Capital losses on securities (CTO)',
        descriptionFr: 'Moins-values nettes sur cessions de valeurs mobilières (CTO)',
        applicableTo: ['capital_loss'],
        legalReference: CGI_ARTICLES.ART_150_0_D,
    },
    // 2042 — Dividends / Income
    {
        form: TAX_FORMS.FORM_2042,
        caseId: '2DC',
        description: 'Dividends eligible for 40% allowance',
        descriptionFr: 'Revenus des actions et parts — Dividendes éligibles à l\'abattement de 40 %',
        applicableTo: ['dividend'],
    },
    {
        form: TAX_FORMS.FORM_2042,
        caseId: '2TR',
        description: 'Interest and other fixed-income investment income',
        descriptionFr: 'Produits de placement à revenu fixe — Intérêts et autres revenus',
        applicableTo: ['interest', 'coupon'],
    },
    {
        form: TAX_FORMS.FORM_2042,
        caseId: '2CK',
        description: 'Flat tax already withheld (prélèvement forfaitaire non libératoire)',
        descriptionFr: 'Prélèvement forfaitaire non libératoire déjà versé — Crédit d\'impôt',
        applicableTo: ['dividend', 'interest'],
    },
    {
        form: TAX_FORMS.FORM_2042,
        caseId: '2BH',
        description: 'Gross taxable dividends (barème option)',
        descriptionFr: 'Revenus distribués imposables — Montant brut des dividendes (option barème)',
        applicableTo: ['dividend'],
    },
    {
        form: TAX_FORMS.FORM_2042,
        caseId: '2CG',
        description: 'Foreign tax credit on dividends',
        descriptionFr: 'Crédit d\'impôt étranger — Retenue à la source étrangère sur dividendes',
        applicableTo: ['dividend'],
    },
    // 2042 — Barème option
    {
        form: TAX_FORMS.FORM_2042,
        caseId: '2OP',
        description: 'Option for progressive tax scale (barème) instead of PFU',
        descriptionFr: 'Option pour l\'imposition au barème progressif (case à cocher)',
        applicableTo: ['dividend', 'interest', 'capital_gain'],
    },
    // 2042-C — Crypto
    {
        form: TAX_FORMS.FORM_2042_C,
        caseId: '3AN',
        description: 'Net crypto capital gains (Art. 150 VH bis)',
        descriptionFr: 'Plus-values sur actifs numériques (Art. 150 VH bis du CGI)',
        applicableTo: ['crypto_gain'],
        legalReference: CGI_ARTICLES.ART_150_VH_BIS,
    },
    {
        form: TAX_FORMS.FORM_2042_C,
        caseId: '3BN',
        description: 'Net crypto capital losses (Art. 150 VH bis)',
        descriptionFr: 'Moins-values sur actifs numériques (Art. 150 VH bis du CGI)',
        applicableTo: ['crypto_loss'],
        legalReference: CGI_ARTICLES.ART_150_VH_BIS,
    },];

/** Sums of rates without binary noise (0.106 + 0.005 + 0.075 is 0.186, not 0.18600000000000003). */
const sumRates = (...rates: number[]): number => Math.round(rates.reduce((total, rate) => total + rate, 0) * 1e6) / 1e6;

const percentFr = (rate: number): string => `${(rate * 100).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} %`;

function frenchRulesFromRegistry(entry: FrRegistryEntry, year: string): FiscalYearRules {
    const { params } = entry;
    const social = params.socialContributions;
    const socialRate = (csg: number): number => sumRates(csg, social.crds.value, social.solidarityLevy.value);
    const gainsSocialRate = socialRate(social.csgCapitalGains.value);
    const investmentIncomeSocialRate = socialRate(social.csgInvestmentIncome.value);
    const incomeTaxRate = params.pfu.incomeTax.value;
    const flatTaxRate = sumRates(incomeTaxRate, gainsSocialRate);
    const peaTaxFreeAfter = params.pea.taxFreeAfter.value;

    return {
        country: 'FR',
        year,
        declarationYear: String(Number(year) + 1),
        pfu: { totalRate: flatTaxRate, irRate: incomeTaxRate, socialRate: gainsSocialRate },
        socialContributions: {
            totalRate: gainsSocialRate,
            csgRate: social.csgCapitalGains.value,
            crdsRate: social.crds.value,
            solidarityRate: social.solidarityLevy.value,
            deductibleCSGRate: social.deductibleCsg.value,
            placementIncomeRate: investmentIncomeSocialRate !== gainsSocialRate ? investmentIncomeSocialRate : undefined,
        },
        preciousGoods: {
            metalsRate: params.movables.metalsFlatTax.value,
            objectsRate: params.movables.objectsFlatTax.value,
            crdsRate: params.movables.flatTaxCrds.value,
            exemptionThreshold: params.movables.objectsExemptionThreshold.value,
            gainsIncomeTaxRate: params.movables.gainsIncomeTax.value,
            gainsSocialRate,
            abatementPerYear: params.movables.abatementPerYear.value,
            abatementAfterYears: params.movables.abatementStartsAfter.value,
            legalReference: `${CGI_ARTICLES.ART_150_VI}, ${CGI_ARTICLES.ART_150_UA} — ${BOFIP_REFS.TAXE_METAUX_OBJETS}, ${BOFIP_REFS.OPTION_PLUS_VALUES_METAUX_OBJETS}`,
        },
        irBrackets: params.incomeTax.brackets.value.map(bracket => ({ min: bracket.from, max: bracket.to ?? Infinity, rate: bracket.rate })),
        dividends: {
            abatementRate: params.incomeTax.dividendAllowanceRate.value,
            hasAbatement: true,
            legalReference: `${CGI_ARTICLES.ART_200_A} — Abattement de ${percentFr(params.incomeTax.dividendAllowanceRate.value)} sur les dividendes (option barème)`,
        },
        crypto: {
            exemptionThreshold: params.crypto.exemptionThreshold.value,
            pfuRate: flatTaxRate,
            cryptoCryptoNeutral: true,
            legalReference: CGI_ARTICLES.ART_150_VH_BIS,
            stablecoinAsCrypto: true,
        },
        pea: {
            taxByAge: [
                {
                    // Since 2019 (loi PACTE) the 22.5 % / 19 % rates no longer exist: before 5 years the gain is taxed like
                    // other investment income, at the flat rate (or the barème).
                    minAgeYears: 0,
                    maxAgeYears: peaTaxFreeAfter,
                    incomeTaxRate,
                    socialRate: investmentIncomeSocialRate,
                    closesOnWithdrawal: true,
                    description: `Retrait avant ${peaTaxFreeAfter} ans : clôture du plan (sauf exceptions), gain taxé à ${percentFr(incomeTaxRate)} + ${percentFr(investmentIncomeSocialRate)} PS`,
                    legalReference: CGI_ARTICLES.ART_163_QUINQUIES_D,
                },
                {
                    minAgeYears: peaTaxFreeAfter,
                    maxAgeYears: Infinity,
                    incomeTaxRate: 0,
                    socialRate: investmentIncomeSocialRate,
                    closesOnWithdrawal: false,
                    description: `Retrait après ${peaTaxFreeAfter} ans : exonération IR, soumis aux PS (${percentFr(investmentIncomeSocialRate)}). Le retrait partiel ne clôture pas le plan.`,
                    legalReference: `${CGI_ARTICLES.ART_163_QUINQUIES_D} — BOI-RPPM-RCM-40-50`,
                },
            ],
            maxDeposit: params.pea.depositCap.value,
            maxDepositPME: params.pea.combinedCapWithPme.value,
            combinedCeiling: params.pea.combinedCapWithPme.value,
            legalReference: CGI_ARTICLES.ART_163_QUINQUIES_D,
        },
        lossCarryforward: {
            maxYears: params.securities.lossCarryForward.value,
            legalReference: `${CGI_ARTICLES.ART_150_0_D} — Imputation des moins-values sur ${params.securities.lossCarryForward.value} ans`,
        },
        foreignAccounts: {
            bankAccountsRequired: true,
            cryptoAccountsRequired: true,
            bankForm: TAX_FORMS.FORM_3916,
            cryptoForm: TAX_FORMS.FORM_3916_BIS,
            finePerAccount: params.foreignAccounts.bankAccountPenalty.value,
            legalReference: `${CGI_ARTICLES.ART_1649_A}, ${CGI_ARTICLES.ART_1649_BIS_C}, ${CGI_ARTICLES.ART_1736}`,
        },
        formCases: FORM_CASES,
    };
}

/** Default tax residence country */
export const DEFAULT_TAX_COUNTRY = 'FR';

/** Countries the current engine computes (the United Kingdom joins with the new engine, TGLA-356). */
export function getSupportedCountries(): string[] {
    return [DEFAULT_TAX_COUNTRY];
}

/**
 * Fiscal rules for a country and year, from the registry. A year without its own entry uses the latest earlier one
 * (the next barème is not voted yet), or the earliest one for an older year.
 * @param year Fiscal year (e.g., '2024', '2025', '2026', ...)
 * @param country ISO 3166-1 alpha-2 country code (default: 'FR')
 */
export function getFiscalRules(year: string, country: string = DEFAULT_TAX_COUNTRY): FiscalYearRules | undefined {
    if (country !== 'FR' || !/^\d{4}$/.test(year)) return undefined;
    const resolved = resolveRegistryEntry('FR', year);
    return resolved ? frenchRulesFromRegistry(resolved.entry, year) : undefined;
}

/**
 * Get fiscal rules for a specific country and year, throwing if not found.
 */
export function getFiscalRulesOrThrow(year: string, country: string = DEFAULT_TAX_COUNTRY): FiscalYearRules {
    const rules = getFiscalRules(year, country);
    if (!rules) {
        throw new Error(`Fiscal rules not available for ${country}/${year}. Supported countries: ${getSupportedCountries().join(', ')}`);
    }
    return rules;
}

/**
 * Get all supported fiscal years for a given country: the registry's, plus the last two calendar years.
 */
export function getSupportedYears(country: string = DEFAULT_TAX_COUNTRY): string[] {
    const currentYear = new Date().getFullYear();
    const registered = country === 'FR' ? listRegistryTaxYears('FR') : [];
    const candidateYears = new Set([...registered, String(currentYear - 1), String(currentYear)]);
    return Array.from(candidateYears).sort();
}

/**
 * Calculate the marginal tax rate (TMI) for a given taxable income per fiscal share.
 */
export function calculateTMI(taxableIncomePerShare: number, year: string, country: string = DEFAULT_TAX_COUNTRY): number {
    const rules = getFiscalRulesOrThrow(year, country);
    for (const bracket of rules.irBrackets) {
        if (taxableIncomePerShare >= bracket.min && taxableIncomePerShare < bracket.max) {
            return bracket.rate;
        }
    }
    return rules.irBrackets[rules.irBrackets.length - 1].rate;
}

/**
 * Calculate the income tax amount using the barème progressif.
 * Returns the tax for ONE fiscal share.
 */
export function calculateIRPerShare(taxableIncomePerShare: number, year: string, country: string = DEFAULT_TAX_COUNTRY): number {
    const rules = getFiscalRulesOrThrow(year, country);
    let tax = 0;
    for (const bracket of rules.irBrackets) {
        if (taxableIncomePerShare <= bracket.min) break;
        const taxableInBracket = Math.min(taxableIncomePerShare, bracket.max) - bracket.min;
        tax += taxableInBracket * bracket.rate;
    }
    return tax;
}

/**
 * Age of a plan in whole years, by anniversary: a plan opened 2021-03-01 is 5 years old on
 * 2026-03-01 (a day count over 365.25 left it at 4.999 that very day).
 */
export function planAgeYears(planOpenDate: string, atDate: string): number {
    const open = new Date(planOpenDate);
    const at = new Date(atDate);
    let ageYears = at.getUTCFullYear() - open.getUTCFullYear();
    const anniversaryReached = at.getUTCMonth() > open.getUTCMonth()
        || (at.getUTCMonth() === open.getUTCMonth() && at.getUTCDate() >= open.getUTCDate());
    if (!anniversaryReached) ageYears -= 1;
    return Math.max(0, ageYears);
}

/**
 * Determine PEA tax treatment based on plan age at withdrawal date.
 * Note: PEA is specific to France. Other countries may have equivalent
 * tax-advantaged wrappers with different rules.
 */
export function getPEATaxRule(
    planOpenDate: string,
    withdrawalDate: string,
    year: string,
    country: string = DEFAULT_TAX_COUNTRY
): PEATaxRule {
    const rules = getFiscalRulesOrThrow(year, country);
    const ageYears = planAgeYears(planOpenDate, withdrawalDate);

    for (const rule of rules.pea.taxByAge) {
        if (ageYears >= rule.minAgeYears && ageYears < rule.maxAgeYears) {
            return rule;
        }
    }
    // Fallback to last rule (after 5 years)
    return rules.pea.taxByAge[rules.pea.taxByAge.length - 1];
}

// ============================================================================
// Household reductions and credits spotted from the cash flow (Epic E52 — TGLA-259)
// ============================================================================

/**
 * Rates and caps of the reductions and credits the cash flow can spot, by income year (France). Checked on
 * 2026-11-26 against official sources:
 * - Donations: economie.gouv.fr "Dons aux associations", BOFiP ACTU-2025-00070, impots.gouv.fr simulator 2026
 *   (75 % cap: €1,000, raised to €2,000 for donations from 2025-10-14, the year's total counted).
 * - Home help: impots.gouv.fr "Emploi à domicile" (50 %, €12,000 + €1,500 per dependant, at most €15,000).
 * - Childcare outside the home: service-public.fr F8 (50 % of up to €3,500 per child under 6).
 * - PER: impots.gouv.fr brochure IR 2026 (10 % of professional income, floor 10 % of the previous year's PASS:
 *   €4,637 for 2025 payments, €4,710 for 2026 payments; ceiling 10 % of 8 PASS: €37,094 / €37,680).
 */
export interface HouseholdCreditRules {
    year: string;
    donations: {
        /** Reduction on donations to organisations of general interest, within a share of taxable income */
        rate: number;
        incomeShareCap: number;
        /** Higher rate for organisations helping people in need (meals, housing, care) */
        aidRate: number;
        /** Cap of the higher rate; `aidCapFrom` raises it for donations from that day */
        aidCap: number;
        aidCapFrom?: { date: string; cap: number };
    };
    homeServices: { rate: number; cap: number; perDependant: number; maxCap: number };
    childcare: { rate: number; capPerChild: number };
    per: { floor: number; ceiling: number };
}

const HOUSEHOLD_CREDIT_RULES: Record<string, HouseholdCreditRules> = {
    '2024': {
        year: '2024',
        donations: { rate: 0.66, incomeShareCap: 0.2, aidRate: 0.75, aidCap: 1000 },
        homeServices: { rate: 0.5, cap: 12000, perDependant: 1500, maxCap: 15000 },
        childcare: { rate: 0.5, capPerChild: 3500 },
        // 10 % of PASS 2023 (€43,992) and of 8 PASS 2023
        per: { floor: 4399, ceiling: 35194 },
    },
    '2025': {
        year: '2025',
        donations: { rate: 0.66, incomeShareCap: 0.2, aidRate: 0.75, aidCap: 1000, aidCapFrom: { date: '2025-10-14', cap: 2000 } },
        homeServices: { rate: 0.5, cap: 12000, perDependant: 1500, maxCap: 15000 },
        childcare: { rate: 0.5, capPerChild: 3500 },
        per: { floor: 4637, ceiling: 37094 },
    },
    '2026': {
        year: '2026',
        donations: { rate: 0.66, incomeShareCap: 0.2, aidRate: 0.75, aidCap: 2000 },
        homeServices: { rate: 0.5, cap: 12000, perDependant: 1500, maxCap: 15000 },
        childcare: { rate: 0.5, capPerChild: 3500 },
        per: { floor: 4710, ceiling: 37680 },
    },
};

/** The rules of an income year, or of the latest known year before it (never a later one). */
export function getHouseholdCreditRules(year: string): HouseholdCreditRules | undefined {
    const known = Object.keys(HOUSEHOLD_CREDIT_RULES).sort();
    const usable = known.filter(candidate => candidate <= year);
    const picked = usable[usable.length - 1];
    return picked ? { ...HOUSEHOLD_CREDIT_RULES[picked], year } : undefined;
}
