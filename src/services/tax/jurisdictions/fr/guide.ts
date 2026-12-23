/**
 * The French tax guide (Epic E55 — TGLA-365): one topic per subject, every figure from the year's registry entry.
 * Texts under `tax:guideTopics.<id>`.
 */
import { resolveRegistryEntry } from '../../registry/loadRegistry';
import type { FrParams, RegistryEntry } from '../../registry/schema';
import type { GuideTopic } from '../../engine/guide';
import { round2 } from '../../engine/report';
import { frFlatTaxRate } from './levers';

type FrEntry = Extract<RegistryEntry, { countryCode: 'FR' }>;

const sourceUrl = (entry: FrEntry, id: string): string | undefined => entry.sources.find(source => source.id === id)?.sourceUrl;
const socialRate = (params: FrParams, csg: number): number =>
    csg + params.socialContributions.crds.value + params.socialContributions.solidarityLevy.value;

export function buildFrGuide(taxYear: string): GuideTopic[] {
    const resolved = resolveRegistryEntry('FR', taxYear);
    if (!resolved || resolved.entry.countryCode !== 'FR') return [];
    const entry = resolved.entry;
    const params = entry.params;
    const social = params.socialContributions;
    const pfuRate = frFlatTaxRate(params);
    const incomeTaxRate = params.pfu.incomeTax.value;
    const gainsSocialRate = socialRate(params, social.csgCapitalGains.value);
    const incomeSocialRate = socialRate(params, social.csgInvestmentIncome.value);
    const reducedSocialRate = socialRate(params, social.csgReducedCategories.value);
    const movables = params.movables;
    const rental = params.rentalIncome;
    const furnished = params.furnishedLetting;
    const brochure = sourceUrl(entry, 'brochure-ir');

    // Worked examples: fixed amounts written in the texts, results computed with the year's rates
    const bracketRate = params.incomeTax.brackets.value[1]?.rate ?? 0;
    const dividendAmount = 1000;
    const metalsSale = 10000;
    const metalsGain = 4000;
    const metalsHeld = 10;
    const metalsAbatement = Math.min(1, Math.max(0, metalsHeld - movables.abatementStartsAfter.value) * movables.abatementPerYear.value);
    const metalsTaxable = metalsGain * (1 - metalsAbatement);
    const furnishedRents = 12000;
    const furnishedBeforeDepreciation = furnishedRents - 3000;
    const furnishedDepreciation = 200000 * (1 - furnished.landShare.value) / furnished.buildingUsefulLife.value + 7000 / furnished.furnitureUsefulLife.value;
    const lifeInsuranceGainShare = 20000 * 10000 / 50000;

    return [
        {
            id: 'frSecurities',
            category: 'securities',
            params: { pfuRate, incomeTaxRate, socialRate: gainsSocialRate, reducedSocialRate, year: entry.taxYear, exampleGain: 800, exampleTax: round2(800 * pfuRate) },
            notes: gainsSocialRate > reducedSocialRate ? ['socialExceptions'] : undefined,
            legalRef: 'CGI, art. 150-0 A ; 150-0 D',
            officialUrl: brochure,
            forms: ['2042-C', '2074'],
            levers: ['frHarvestLosses', 'frRegimeChoice'],
            example: true,
            pitfalls: true,
        },
        {
            id: 'frRegime',
            category: 'securities',
            params: {
                pfuRate,
                incomeTaxRate,
                allowanceRate: params.incomeTax.dividendAllowanceRate.value,
                deductibleRate: social.deductibleCsg.value,
                bracketRate,
                exampleAmount: dividendAmount,
                examplePfu: round2(dividendAmount * incomeTaxRate),
                exampleScale: round2(dividendAmount * (1 - params.incomeTax.dividendAllowanceRate.value) * bracketRate),
                exampleDeduction: round2(dividendAmount * social.deductibleCsg.value * bracketRate),
            },
            legalRef: 'CGI, art. 200 A, 2 ; 158, 3-2°',
            officialUrl: brochure,
            forms: ['2042-C'],
            levers: ['frRegimeChoice'],
            example: true,
        },
        {
            id: 'frLosses',
            category: 'losses',
            params: { years: params.securities.lossCarryForward.value },
            legalRef: 'CGI, art. 150-0 D, 11 ; 150 VH bis',
            officialUrl: brochure,
            forms: ['2074', '2042-C'],
            levers: ['frCarriedLosses', 'frHarvestLosses', 'frCryptoSameYearLoss'],
            pitfalls: true,
        },
        {
            id: 'frDividends',
            category: 'income',
            params: { pfuRate: incomeTaxRate + incomeSocialRate, incomeTaxRate, socialRate: incomeSocialRate, reducedSocialRate, allowanceRate: params.incomeTax.dividendAllowanceRate.value },
            notes: incomeSocialRate > reducedSocialRate ? ['socialExceptions'] : undefined,
            legalRef: 'CGI, art. 117 quater, 125 A ; 158, 3-2°',
            officialUrl: brochure,
            forms: ['2042', '2042-C'],
            levers: ['frForeignTaxCredit', 'frRegimeChoice'],
            pitfalls: true,
        },
        {
            id: 'frPea',
            category: 'wrappers',
            params: { years: params.pea.taxFreeAfter.value, cap: params.pea.depositCap.value, combinedCap: params.pea.combinedCapWithPme.value, pfuRate, socialRate: gainsSocialRate },
            legalRef: 'CGI, art. 150-0 A, II-2 ; 157, 5° bis ; CMF, art. L221-30',
            officialUrl: sourceUrl(entry, 'pea'),
            levers: ['frOpenPea'],
            pitfalls: true,
        },
        {
            id: 'frLifeInsurance',
            category: 'wrappers',
            params: {
                years: params.lifeInsurance.reducedRateAfter.value,
                single: params.lifeInsurance.allowanceSingle.value,
                couple: params.lifeInsurance.allowanceCouple.value,
                reducedRate: params.lifeInsurance.reducedRate.value,
                incomeTaxRate,
                threshold: params.lifeInsurance.premiumsThreshold.value,
                socialRate: reducedSocialRate,
                exampleGainShare: lifeInsuranceGainShare,
                exampleTaxable: Math.max(0, lifeInsuranceGainShare - params.lifeInsurance.allowanceSingle.value),
            },
            legalRef: 'CGI, art. 125-0 A ; 200 A',
            officialUrl: sourceUrl(entry, 'assurance-vie'),
            forms: ['2042'],
            levers: ['frLifeInsuranceAllowance', 'frOpenLifeInsurance'],
            example: true,
        },
        {
            id: 'frPer',
            category: 'wrappers',
            params: {},
            legalRef: 'CGI, art. 163 quatervicies',
            officialUrl: brochure,
            forms: ['2042'],
            levers: ['frPerDeduction'],
            pitfalls: true,
        },
        {
            id: 'frCrypto',
            category: 'crypto',
            params: { threshold: params.crypto.exemptionThreshold.value, pfuRate, penalty: params.foreignAccounts.cryptoAccountPenalty.value, exampleGain: 2500, exampleTax: round2(2500 * pfuRate) },
            legalRef: 'CGI, art. 150 VH bis',
            officialUrl: sourceUrl(entry, 'crypto'),
            forms: ['2086', '2042-C', '3916'],
            levers: ['frCryptoThreshold', 'frCryptoSameYearLoss'],
            example: true,
            pitfalls: true,
        },
        {
            id: 'frMetals',
            category: 'movables',
            params: {
                metalsRate: movables.metalsFlatTax.value + movables.flatTaxCrds.value,
                objectsRate: movables.objectsFlatTax.value + movables.flatTaxCrds.value,
                threshold: movables.objectsExemptionThreshold.value,
                gainsRate: movables.gainsIncomeTax.value,
                socialRate: gainsSocialRate,
                abatementRate: movables.abatementPerYear.value,
                after: movables.abatementStartsAfter.value,
                exemptAfter: movables.exemptAfter.value,
                exampleFlat: round2(metalsSale * (movables.metalsFlatTax.value + movables.flatTaxCrds.value)),
                exampleAbatementRate: metalsAbatement,
                exampleTaxable: round2(metalsTaxable),
                exampleReal: round2(metalsTaxable * (movables.gainsIncomeTax.value + gainsSocialRate)),
            },
            legalRef: 'CGI, art. 150 UA, 150 VI–150 VM',
            officialUrl: sourceUrl(entry, 'objets-precieux'),
            forms: ['2091-SD', '2092-SD'],
            levers: ['frMetalsRegime', 'frCollectiblesThreshold'],
            example: true,
        },
        {
            id: 'frRentalUnfurnished',
            category: 'property',
            params: {
                threshold: rental.microThreshold.value,
                allowanceRate: rental.microAllowance.value,
                cap: rental.deficitCap.value,
                energyCap: rental.deficitEnergyCap.value,
                years: rental.deficitCarryForward.value,
                socialRate: reducedSocialRate,
            },
            legalRef: 'CGI, art. 14–33 quinquies ; 156, I-3°',
            officialUrl: sourceUrl(entry, 'revenus-fonciers'),
            forms: ['2042', '2044'],
            levers: ['frRentalRegime', 'frPropertyDeficit'],
            pitfalls: true,
        },
        {
            id: 'frRentalFurnished',
            category: 'property',
            params: {
                threshold: furnished.longTermThreshold.value,
                allowanceRate: furnished.longTermAllowance.value,
                touristThreshold: furnished.touristUnclassifiedThreshold.value,
                touristRate: furnished.touristUnclassifiedAllowance.value,
                smallEquipment: furnished.smallEquipmentThreshold.value,
                furnitureYears: furnished.furnitureUsefulLife.value,
                buildingYears: furnished.buildingUsefulLife.value,
                landShare: furnished.landShare.value,
                professional: furnished.professionalThreshold.value,
                years: furnished.deficitCarryForward.value,
                exampleMicro: round2(furnishedRents * (1 - furnished.longTermAllowance.value)),
                exampleDepreciation: round2(furnishedDepreciation),
                exampleReal: round2(Math.max(0, furnishedBeforeDepreciation - furnishedDepreciation)),
            },
            legalRef: 'CGI, art. 35, 39 C, 50-0 ; 155, IV',
            officialUrl: sourceUrl(entry, 'lmnp'),
            forms: ['2042-C-PRO'],
            levers: ['frLmnpFurniture', 'frLmnpResale'],
            example: true,
            pitfalls: true,
        },
        {
            id: 'frHousehold',
            category: 'household',
            params: {},
            legalRef: 'CGI, art. 199 sexdecies, 200 ; 200 quater B',
            officialUrl: brochure,
            forms: ['2042-RICI'],
            levers: ['frHouseholdCredits'],
        },
        {
            id: 'frEstate',
            category: 'estate',
            params: {
                childAllowance: params.gifts.childAllowance.value,
                renewalYears: params.gifts.renewalAfter.value,
                deathAllowance: params.lifeInsurance.deathAllowancePerBeneficiary.value,
                premiumsAge: params.lifeInsurance.premiumsBeforeAge.value,
            },
            legalRef: 'CGI, art. 150-0 D, 1, 757 B, 779, 784 ; 990 I',
            officialUrl: sourceUrl(entry, 'donations'),
            levers: ['frGiftPurge', 'frLifeInsuranceEstate'],
        },
        {
            id: 'frWealthTax',
            category: 'estate',
            params: { threshold: params.wealthTax.realEstateThreshold.value },
            legalRef: 'CGI, art. 964–983',
            officialUrl: sourceUrl(entry, 'ifi'),
            forms: ['2042-IFI'],
            levers: ['frWealthTaxThreshold'],
        },
        {
            id: 'frForeign',
            category: 'compliance',
            params: { bank: params.foreignAccounts.bankAccountPenalty.value, crypto: params.foreignAccounts.cryptoAccountPenalty.value },
            legalRef: 'CGI, art. 1649 A, 1649 bis C ; 1736, IV',
            officialUrl: sourceUrl(entry, 'comptes-etrangers'),
            forms: ['3916', '2042'],
            levers: ['frForeignAccounts', 'frForeignTaxCredit'],
            pitfalls: true,
        },
        {
            id: 'frCalendar',
            category: 'calendar',
            params: { year: entry.taxYear },
            officialUrl: brochure,
            forms: ['2042'],
            calendar: true,
        },
    ];
}
