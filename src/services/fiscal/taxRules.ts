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
import { getEffectiveCalendar, computeFrenchTaxCalendar } from './taxCalendarService';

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

    // --- Declaration calendar ---
    calendar: {
        /** IFU reception period */
        ifuReceptionStart: string;
        ifuReceptionEnd: string;
        /** Online declaration opening */
        declarationOpening: string;
        /** Paper declaration deadline */
        paperDeclarationDeadline?: string;
        /** Declaration deadline (latest zone) */
        declarationDeadline: string;
        /** Deadlines by French zone */
        zoneDeadlines?: {
            zone1: string; // 01 to 19 & non-residents
            zone2: string; // 20 to 54
            zone3: string; // 55 to 976
        };
        /** Tax notice reception */
        taxNoticeDate: string;
        /** Year-end tax planning deadline */
        yearEndDeadline: string;
        /** Data source */
        source?: 'online' | 'computed';
        lastUpdated?: string;
    };
}

// ============================================================================
// FISCAL YEAR 2024 (Revenus 2024 → Déclaration 2025)
// ============================================================================

const RULES_2024: FiscalYearRules = {
    country: 'FR',
    year: '2024',
    declarationYear: '2025',

    pfu: {
        totalRate: 0.30,
        irRate: 0.128,
        socialRate: 0.172,
    },

    socialContributions: {
        totalRate: 0.172,
        csgRate: 0.092,
        crdsRate: 0.005,
        solidarityRate: 0.075,
        deductibleCSGRate: 0.068,
    },

    preciousGoods: {
        metalsRate: 0.11,
        objectsRate: 0.06,
        crdsRate: 0.005,
        exemptionThreshold: 5000,
        gainsIncomeTaxRate: 0.19,
        gainsSocialRate: 0.172,
        abatementPerYear: 0.05,
        abatementAfterYears: 2,
        legalReference: `${CGI_ARTICLES.ART_150_VI}, ${CGI_ARTICLES.ART_150_UA} — ${BOFIP_REFS.TAXE_METAUX_OBJETS}, ${BOFIP_REFS.OPTION_PLUS_VALUES_METAUX_OBJETS}`,
    },

    irBrackets: [
        // Income 2024, declared in 2025 (loi de finances pour 2025, art. 2: +1.8 %)
        { min: 0, max: 11497, rate: 0 },
        { min: 11497, max: 29315, rate: 0.11 },
        { min: 29315, max: 83823, rate: 0.30 },
        { min: 83823, max: 180294, rate: 0.41 },
        { min: 180294, max: Infinity, rate: 0.45 },
    ],

    dividends: {
        abatementRate: 0.40,
        hasAbatement: true,
        legalReference: `${CGI_ARTICLES.ART_200_A} — Abattement de 40 % sur les dividendes (option barème)`,
    },

    crypto: {
        exemptionThreshold: 305,
        pfuRate: 0.30,
        cryptoCryptoNeutral: true,
        legalReference: CGI_ARTICLES.ART_150_VH_BIS,
        stablecoinAsCrypto: true,
    },

    pea: {
        taxByAge: [
            {
                // Since 2019 (loi PACTE) the 22.5 % / 19 % rates no longer exist: before 5 years the gain
                // is taxed like other investment income, at the 12.8 % flat rate (or the barème).
                minAgeYears: 0,
                maxAgeYears: 5,
                incomeTaxRate: 0.128,
                socialRate: 0.172,
                closesOnWithdrawal: true,
                description: 'Retrait avant 5 ans : clôture du plan (sauf exceptions), gain taxé à 12,8 % + 17,2 % PS',
                legalReference: CGI_ARTICLES.ART_163_QUINQUIES_D,
            },
            {
                minAgeYears: 5,
                maxAgeYears: Infinity,
                incomeTaxRate: 0,
                socialRate: 0.172,
                closesOnWithdrawal: false,
                description: 'Retrait après 5 ans : exonération IR, soumis aux PS (17,2 %). Le retrait partiel ne clôture pas le plan.',
                legalReference: `${CGI_ARTICLES.ART_163_QUINQUIES_D} — BOI-RPPM-RCM-40-50`,
            },
        ],
        maxDeposit: 150000,
        maxDepositPME: 225000,
        combinedCeiling: 225000,
        legalReference: CGI_ARTICLES.ART_163_QUINQUIES_D,
    },

    lossCarryforward: {
        maxYears: 10,
        legalReference: `${CGI_ARTICLES.ART_150_0_D} — Imputation des moins-values sur 10 ans`,
    },

    foreignAccounts: {
        bankAccountsRequired: true,
        cryptoAccountsRequired: true,
        bankForm: TAX_FORMS.FORM_3916,
        cryptoForm: TAX_FORMS.FORM_3916_BIS,
        finePerAccount: 1500,
        maxFinePercent: 5,
        legalReference: `${CGI_ARTICLES.ART_1649_A}, ${CGI_ARTICLES.ART_1649_BIS_C}, ${CGI_ARTICLES.ART_1736}`,
    },

    formCases: [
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
        },
    ],

    calendar: {
        ifuReceptionStart: '2025-02-15',
        ifuReceptionEnd: '2025-03-31',
        declarationOpening: '2025-04-10',
        declarationDeadline: '2025-06-05',
        taxNoticeDate: '2025-07-25',
        yearEndDeadline: '2024-12-31',
    },
};

// ============================================================================
// FISCAL YEAR 2025 (Revenus 2025 → Déclaration 2026)
// ============================================================================

const RULES_2025: FiscalYearRules = {
    country: 'FR',
    year: '2025',
    declarationYear: '2026',

    // LFSS 2026 (loi n° 2025-1403): CSG on capital income +1.4 point, from income 2025 for capital
    // gains (revenus du patrimoine), from 2026-01-01 for dividends and interest. Assurance-vie keeps 17.2 %.
    pfu: {
        totalRate: 0.314,
        irRate: 0.128,
        socialRate: 0.186,
    },

    socialContributions: {
        totalRate: 0.186,
        csgRate: 0.106,
        crdsRate: 0.005,
        solidarityRate: 0.075,
        deductibleCSGRate: 0.068,
        placementIncomeRate: 0.172,
    },

    // Income 2025, declared in 2026 (loi de finances pour 2026: +0.9 %)
    preciousGoods: {
        metalsRate: 0.11,
        objectsRate: 0.06,
        crdsRate: 0.005,
        exemptionThreshold: 5000,
        gainsIncomeTaxRate: 0.19,
        gainsSocialRate: 0.186,
        abatementPerYear: 0.05,
        abatementAfterYears: 2,
        legalReference: `${CGI_ARTICLES.ART_150_VI}, ${CGI_ARTICLES.ART_150_UA} — ${BOFIP_REFS.TAXE_METAUX_OBJETS}, ${BOFIP_REFS.OPTION_PLUS_VALUES_METAUX_OBJETS}`,
    },

    irBrackets: [
        { min: 0, max: 11600, rate: 0 },
        { min: 11600, max: 29579, rate: 0.11 },
        { min: 29579, max: 84577, rate: 0.30 },
        { min: 84577, max: 181917, rate: 0.41 },
        { min: 181917, max: Infinity, rate: 0.45 },
    ],

    dividends: {
        abatementRate: 0.40,
        hasAbatement: true,
        legalReference: `${CGI_ARTICLES.ART_200_A} — Abattement de 40 % sur les dividendes (option barème)`,
    },

    crypto: {
        exemptionThreshold: 305,
        // 12.8 % income tax + 18.6 % social contributions (LFSS 2026, from income 2025)
        pfuRate: 0.314,
        cryptoCryptoNeutral: true,
        legalReference: CGI_ARTICLES.ART_150_VH_BIS,
        stablecoinAsCrypto: true,
    },

    pea: {
        taxByAge: [
            {
                // Since 2019 (loi PACTE) the 22.5 % / 19 % rates no longer exist: before 5 years the gain
                // is taxed like other investment income, at the 12.8 % flat rate (or the barème).
                minAgeYears: 0,
                maxAgeYears: 5,
                incomeTaxRate: 0.128,
                socialRate: 0.172,
                closesOnWithdrawal: true,
                description: 'Retrait avant 5 ans : clôture du plan (sauf exceptions), gain taxé à 12,8 % + 17,2 % PS',
                legalReference: CGI_ARTICLES.ART_163_QUINQUIES_D,
            },
            {
                minAgeYears: 5,
                maxAgeYears: Infinity,
                incomeTaxRate: 0,
                socialRate: 0.172,
                closesOnWithdrawal: false,
                description: 'Retrait après 5 ans : exonération IR, soumis aux PS (17,2 %). Le retrait partiel ne clôture pas le plan.',
                legalReference: `${CGI_ARTICLES.ART_163_QUINQUIES_D} — BOI-RPPM-RCM-40-50`,
            },
        ],
        maxDeposit: 150000,
        maxDepositPME: 225000,
        combinedCeiling: 225000,
        legalReference: CGI_ARTICLES.ART_163_QUINQUIES_D,
    },

    lossCarryforward: {
        maxYears: 10,
        legalReference: `${CGI_ARTICLES.ART_150_0_D} — Imputation des moins-values sur 10 ans`,
    },

    foreignAccounts: {
        bankAccountsRequired: true,
        cryptoAccountsRequired: true,
        bankForm: TAX_FORMS.FORM_3916,
        cryptoForm: TAX_FORMS.FORM_3916_BIS,
        finePerAccount: 1500,
        maxFinePercent: 5,
        legalReference: `${CGI_ARTICLES.ART_1649_A}, ${CGI_ARTICLES.ART_1649_BIS_C}, ${CGI_ARTICLES.ART_1736}`,
    },

    formCases: [
        // Same structure as 2024 — cases are verified against millésime 2026 forms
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
        {
            form: TAX_FORMS.FORM_2042,
            caseId: '2DC',
            description: 'Dividends eligible for 40% allowance',
            descriptionFr: 'Revenus des actions et parts — Dividendes éligibles à l\'abattement de 40 %',
            applicableTo: ['dividend'],
        },
        {
            form: TAX_FORMS.FORM_2042,
            caseId: '2CK',
            description: 'Flat tax already withheld',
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
        {
            form: TAX_FORMS.FORM_2042,
            caseId: '2OP',
            description: 'Option for progressive tax scale instead of PFU',
            descriptionFr: 'Option pour l\'imposition au barème progressif (case à cocher)',
            applicableTo: ['dividend', 'interest', 'capital_gain'],
        },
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
        },
    ],

    calendar: {
        ifuReceptionStart: '2026-02-15',
        ifuReceptionEnd: '2026-03-31',
        declarationOpening: '2026-04-09',
        declarationDeadline: '2026-06-04',
        taxNoticeDate: '2026-07-25',
        yearEndDeadline: '2025-12-31',
    },
};

// ============================================================================
// RULES REGISTRY
// ============================================================================

/**
 * Rules registry — keyed by country (ISO 3166-1 alpha-2) → year.
 * 
 * To add support for a new country (e.g., Belgium 'BE'), create a new
 * RULES_BE_2024 object implementing FiscalYearRules with country: 'BE'
 * and add it here under FISCAL_RULES_BY_COUNTRY['BE'].
 * 
 * Currently only France ('FR') is implemented.
 */
const FISCAL_RULES_BY_COUNTRY: Record<string, Record<string, FiscalYearRules>> = {
    FR: {
        '2024': RULES_2024,
        '2025': RULES_2025,
    },
    // Future: BE: { '2024': RULES_BE_2024 }, DE: { ... }, etc.
};

/** Default tax residence country */
export const DEFAULT_TAX_COUNTRY = 'FR';

/** Get all supported countries */
export function getSupportedCountries(): string[] {
    return Object.keys(FISCAL_RULES_BY_COUNTRY).sort();
}

/**
 * Get fiscal rules for a specific country and year.
 * Incorporates dynamic internet/computed calendar.
 * @param year Fiscal year (e.g., '2024', '2025', '2026', ...)
 * @param country ISO 3166-1 alpha-2 country code (default: 'FR')
 */
export function getFiscalRules(year: string, country: string = DEFAULT_TAX_COUNTRY): FiscalYearRules | undefined {
    let rules = FISCAL_RULES_BY_COUNTRY[country]?.[year];

    // For future or unlisted years in France, extrapolate based on latest known rules (2025)
    if (!rules && country === 'FR') {
        const yearNum = parseInt(year, 10);
        if (!isNaN(yearNum)) {
            // Latest known rules (brackets not yet indexed); from 2026 dividends and interest are at
            // the same 18.6 % as capital gains.
            const template = RULES_2025;
            rules = {
                ...template,
                year,
                declarationYear: String(yearNum + 1),
                socialContributions: { ...template.socialContributions, placementIncomeRate: undefined },
                // PEA gains are investment income: 18.6 % on withdrawals from 2026-01-01
                pea: {
                    ...template.pea,
                    taxByAge: template.pea.taxByAge.map(rule => ({ ...rule, socialRate: template.socialContributions.totalRate })),
                },
                calendar: computeFrenchTaxCalendar(year),
            };
        }
    }

    if (rules && country === 'FR') {
        return {
            ...rules,
            calendar: getEffectiveCalendar(year),
        };
    }

    return rules;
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
 * Get all supported fiscal years for a given country.
 */
export function getSupportedYears(country: string = DEFAULT_TAX_COUNTRY): string[] {
    const countryRules = FISCAL_RULES_BY_COUNTRY[country];
    const registeredYears = countryRules ? Object.keys(countryRules) : [];
    const currentYear = new Date().getFullYear();
    // Ensure current year and previous 2 years are in the list
    const candidateYears = new Set([...registeredYears, String(currentYear - 1), String(currentYear)]);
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
