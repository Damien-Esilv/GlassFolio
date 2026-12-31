/**
 * The UK tax guide (Epic E55 — TGLA-365): one topic per subject, every figure from
 * the year's registry entry. Texts under `tax:guideTopics.<id>`.
 */
import { resolveRegistryEntry } from '../../registry/loadRegistry';
import type { RegistryEntry } from '../../registry/schema';
import type { GuideTopic } from '../../engine/guide';
import { round2 } from '../../engine/report';
import { scheduleRateAt } from './taxBands';

type UkEntry = Extract<RegistryEntry, { countryCode: 'UK' }>;

const sourceUrl = (entry: UkEntry, id: string): string | undefined => entry.sources.find(source => source.id === id)?.sourceUrl;

export function buildUkGuide(taxYear: string): GuideTopic[] {
    const resolved = resolveRegistryEntry('UK', taxYear);
    if (!resolved || resolved.entry.countryCode !== 'UK') return [];
    const entry = resolved.entry;
    const params = entry.params;
    const gains = params.capitalGains;
    const end = entry.period.end;
    // The rates of the end of the year; a year where they changed also shows the earlier ones
    const basicRate = scheduleRateAt(gains.basicRate, end);
    const higherRate = scheduleRateAt(gains.higherRate, end);
    const change = gains.basicRate.value.length > 1 ? gains.basicRate.value[gains.basicRate.value.length - 1].from : null;
    const cgt: Record<string, string | number> = { exempt: gains.annualExemptAmount.value, basicRate, higherRate, days: gains.bedAndBreakfastWindow.value };
    if (change) Object.assign(cgt, { changeDate: change, earlierBasicRate: gains.basicRate.value[0].rate, earlierHigherRate: gains.higherRate.value[0].rate });
    const notes = change ? ['rateChange'] : undefined;
    const chattelsFactor = params.chattels.marginalReliefFactor;

    // Worked examples: fixed amounts written in the texts, results computed with the year's figures
    const sharesGain = 650;
    const dividends = 2000;
    const dividendsTaxable = Math.max(0, dividends - params.dividends.allowance.value);
    const chattelsGain = 8000 - 3000;
    const chattelsCap = Math.max(0, 8000 - params.chattels.exemption.value) * chattelsFactor.numerator / chattelsFactor.denominator;
    const { gifts, estates } = params;
    const estateValue = 500000;
    const estateTaxed = Math.max(0, estateValue - gifts.estateThreshold.value);
    const thresholdWithHome = gifts.estateThreshold.value + estates.residenceBand.value;

    return [
        {
            id: 'ukShares',
            category: 'securities',
            params: { ...cgt, exampleGain: sharesGain, exampleTaxable: Math.max(0, sharesGain - gains.annualExemptAmount.value) },
            notes,
            legalRef: 'TCGA 1992, ss. 1H, 104–106A',
            officialUrl: sourceUrl(entry, 'hmrc-share-identification'),
            forms: ['SA108', 'SA100'],
            levers: ['ukUseAnnualExempt', 'ukHarvestLosses', 'ukBedAndIsa'],
            example: true,
            pitfalls: true,
        },
        {
            id: 'ukCrypto',
            category: 'crypto',
            params: { ...cgt, tradingAllowance: params.incomeTax.tradingAllowance.value },
            notes,
            legalRef: 'TCGA 1992, ss. 21, 104; ITTOIA 2005, Part 6A; HMRC Cryptoassets Manual',
            officialUrl: sourceUrl(entry, 'govuk-cgt-rates'),
            forms: ['SA108', 'SA100'],
            levers: ['ukCryptoRecords', 'ukUseAnnualExempt'],
            pitfalls: true,
        },
        {
            id: 'ukLosses',
            category: 'losses',
            params: { years: gains.lossClaimYears.value, exempt: gains.annualExemptAmount.value, days: gains.bedAndBreakfastWindow.value },
            legalRef: 'TCGA 1992, ss. 2, 16, 24(2)',
            officialUrl: sourceUrl(entry, 'govuk-cgt-losses'),
            forms: ['SA108'],
            levers: ['ukReportLosses', 'ukHarvestLosses', 'ukNegligibleValue'],
            pitfalls: true,
        },
        {
            id: 'ukDividendsInterest',
            category: 'income',
            params: {
                dividendAllowance: params.dividends.allowance.value,
                ordinaryRate: params.dividends.ordinaryRate.value,
                upperRate: params.dividends.upperRate.value,
                additionalRate: params.dividends.additionalRate.value,
                psaBasic: params.savings.personalSavingsAllowanceBasic.value,
                psaHigher: params.savings.personalSavingsAllowanceHigher.value,
                startingBand: params.savings.startingRateBand.value,
                personalAllowance: params.incomeTax.personalAllowance.value,
                exampleDividends: dividends,
                exampleTaxable: dividendsTaxable,
                exampleTax: round2(dividendsTaxable * params.dividends.ordinaryRate.value),
            },
            legalRef: 'ITA 2007, ss. 8, 12A–13A; ITTOIA 2005, Part 4',
            officialUrl: sourceUrl(entry, 'govuk-dividends'),
            forms: ['SA100'],
            levers: ['ukIncomeAllowances'],
            example: true,
        },
        {
            id: 'ukIsa',
            category: 'wrappers',
            params: { allowance: params.isa.annualAllowance.value, lisaAllowance: params.isa.lifetimeIsaAllowance.value, bonusRate: params.isa.lifetimeIsaBonus.value },
            legalRef: 'ISA Regulations 1998 (SI 1998/1870)',
            officialUrl: sourceUrl(entry, 'govuk-isa'),
            levers: ['ukIsaAllowance', 'ukBedAndIsa', 'ukLifetimeIsa'],
            pitfalls: true,
        },
        {
            id: 'ukPensions',
            category: 'wrappers',
            params: {
                allowance: params.pension.annualAllowance.value,
                years: params.pension.carryForwardYears.value,
                threshold: params.incomeTax.allowanceTaperThreshold.value,
                basicRate: params.incomeTax.basicRate.value,
                higherRate: params.incomeTax.higherRate.value,
            },
            legalRef: 'Finance Act 2004, Part 4',
            officialUrl: sourceUrl(entry, 'govuk-pension-annual-allowance'),
            forms: ['SA100'],
            levers: ['ukPensionRelief', 'ukPensionTaper'],
        },
        {
            id: 'ukProperty',
            category: 'property',
            params: {
                allowance: params.property.propertyAllowance.value,
                rentARoom: params.property.rentARoomRelief.value,
                basicRate: params.incomeTax.basicRate.value,
                reportingDays: params.property.residentialReportingDays.value,
                gainsBasicRate: basicRate,
                gainsHigherRate: higherRate,
            },
            legalRef: 'ITTOIA 2005, Part 3; ITA 2007, s. 272A; TCGA 1992, s. 222',
            officialUrl: sourceUrl(entry, 'govuk-property-allowance'),
            forms: ['SA105', 'SA108'],
            levers: ['ukPropertyAllowance', 'ukReplacementItems', 'ukFinanceCosts'],
            pitfalls: true,
        },
        {
            id: 'ukChattels',
            category: 'movables',
            params: {
                exemption: params.chattels.exemption.value,
                factor: `${chattelsFactor.numerator}/${chattelsFactor.denominator}`,
                exampleGain: chattelsGain,
                exampleCap: round2(chattelsCap),
                exampleTaxable: round2(Math.min(chattelsGain, chattelsCap)),
            },
            legalRef: 'TCGA 1992, ss. 21(1)(b), 44–45, 262',
            officialUrl: sourceUrl(entry, 'govuk-chattels'),
            forms: ['SA108'],
            levers: ['ukChattels'],
            example: true,
        },
        {
            id: 'ukGiving',
            category: 'household',
            params: { basicRate: params.incomeTax.basicRate.value, exempt: gains.annualExemptAmount.value },
            legalRef: 'ITA 2007, ss. 413–430; TCGA 1992, s. 58',
            officialUrl: sourceUrl(entry, 'hmrc-sa100'),
            forms: ['SA100'],
            levers: ['ukGiftAid', 'ukSpouseTransfer'],
        },
        {
            id: 'ukEstate',
            category: 'estate',
            params: {
                threshold: gifts.estateThreshold.value,
                taxRate: gifts.estateRate.value,
                homeBand: estates.residenceBand.value,
                taperAbove: estates.residenceTaperAbove.value,
                giftYears: gifts.forgottenAfter.value,
                taperYears: estates.giftTaper.value[1].from,
                yearly: estates.annualExemption.value,
                smallGift: estates.smallGift.value,
                charityShareRate: estates.charityShare.value,
                charityRate: estates.charityRate.value,
                pensionsDate: estates.pensionsCount.start,
                reportMonths: estates.reportWithin.value,
                payMonths: estates.payWithin.value,
                exampleTaxed: estateTaxed,
                exampleTax: round2(estateTaxed * gifts.estateRate.value),
                exampleThreshold: thresholdWithHome,
                exampleHomeTax: round2(Math.max(0, estateValue - thresholdWithHome) * gifts.estateRate.value),
            },
            legalRef: 'Inheritance Tax Act 1984, ss. 3A, 7, 8A–8M, 18–23 and Sch. 1A',
            officialUrl: sourceUrl(entry, 'govuk-inheritance-tax'),
            levers: ['ukEstatePlan', 'ukAnnualGifts'],
            page: '/tax/estate',
            example: true,
            pitfalls: true,
        },
        {
            id: 'ukForeign',
            category: 'compliance',
            params: { interest: params.selfAssessment.foreignInterestOnMainReturn.value, dividends: params.selfAssessment.foreignDividendsOnMainReturn.value },
            legalRef: 'TIOPA 2010, Part 2',
            officialUrl: sourceUrl(entry, 'hmrc-sa100'),
            forms: ['SA106', 'SA100'],
            levers: ['ukForeignTaxCredit'],
            pitfalls: true,
        },
        {
            id: 'ukSelfAssessment',
            category: 'calendar',
            params: { year: entry.taxYear },
            officialUrl: sourceUrl(entry, 'hmrc-sa100'),
            forms: ['SA100'],
            calendar: true,
        },
    ];
}
