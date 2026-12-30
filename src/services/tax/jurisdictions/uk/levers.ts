/**
 * Legal levers in the United Kingdom (Epic E55 — TGLA-364): allowances and reliefs a resident investor can use, and
 * the ones that fit the user's figures this tax year. Optimisation only: HMRC's General Anti-Abuse Rule (Finance
 * Act 2013, Part 5) is recalled in the texts. Every amount and rate comes from the registry.
 */
import type { UkTaxProfile } from '../../../../types';
import { resolveRegistryEntry } from '../../registry/loadRegistry';
import type { RegistryEntry, UkParams } from '../../registry/schema';
import { addYears, beforeYearEnd, dayAfter, ESTATE_SAVINGS_PAGE, estateAdvice, reportFigure, yearIsClosing, type LeverContext, type TaxLever } from '../../engine/levers';
import { round2 } from '../../engine/report';
import { amountsOf } from '../../estate/sharing';
import { sharesAllowance } from './household';
import { computeUkIncomeTax, isScottish, scheduleRateAt } from './taxBands';

/** Accounts whose gains and income are taxed: a General Investment Account, or an account without a wrapper */
const TAXABLE_WRAPPERS = new Set(['', 'GIA', 'CTO', 'OTHER']);
const ISA_WRAPPERS = new Set(['ISA', 'LISA']);

type UkEntry = Extract<RegistryEntry, { countryCode: 'UK' }>;

const sourceUrl = (entry: UkEntry, id: string): string | undefined => entry.sources.find(source => source.id === id)?.sourceUrl;

/** Income tax on employment or other non-savings income alone, after the personal allowance and its taper */
const incomeTaxOn = (income: number, params: UkParams, scottish: boolean): number =>
    computeUkIncomeTax({ otherIncome: Math.max(0, income), miscIncome: 0, savings: 0, dividends: 0, scottish }, params).nonSavingsTax;

export function buildUkLevers(context: LeverContext): TaxLever[] {
    const resolved = resolveRegistryEntry('UK', context.report.taxYear);
    if (!resolved) return [];
    const entry = resolved.entry;
    const params = entry.params;
    const profile = context.profile as Partial<UkTaxProfile>;
    const report = context.report;
    const scottish = isScottish(context.subdivisionId);
    const levers: TaxLever[] = [];

    const income = Math.max(0, profile.otherTaxableIncome ?? 0);
    // Without the year's income the band is unknown: a lever that depends on it still shows, without a figure
    const bandKnown = !report.anomalies.some(anomaly => anomaly.key === 'earnedIncomeMissing');
    const higherRateTaxpayer = income - params.incomeTax.personalAllowance.value > params.incomeTax.basicRateBand.value;
    const cgtRate = scheduleRateAt(higherRateTaxpayer ? params.capitalGains.higherRate : params.capitalGains.basicRate, context.today);
    const taxable = context.positions.filter(position => TAXABLE_WRAPPERS.has(position.wrapper) && (position.taxClass === 'securities' || position.taxClass === 'crypto'));
    const latentGains = taxable.filter(position => position.unrealized > 0).reduce((sum, position) => sum + position.unrealized, 0);
    const latentLosses = taxable.filter(position => position.unrealized < 0).reduce((sum, position) => sum - position.unrealized, 0);
    const days = params.capitalGains.bedAndBreakfastWindow.value;

    // ---- ISA allowance of the year ----
    const hasIsa = context.accounts.some(account => ISA_WRAPPERS.has(account.wrapper));
    const hasSipp = context.accounts.some(account => account.wrapper === 'SIPP');
    const isaPaidIn = context.accounts.filter(account => ISA_WRAPPERS.has(account.wrapper)).reduce((sum, account) => sum + account.paidInThisYear, 0);
    const isaRoom = Math.max(0, params.isa.annualAllowance.value - isaPaidIn);
    const taxableValue = taxable.reduce((sum, position) => sum + Math.max(0, position.value), 0);
    levers.push({
        id: 'ukIsaAllowance',
        category: 'wrappers',
        status: context.yearOpen && isaRoom > 0 && taxableValue > 0 ? 'act' : 'info',
        concerns: { taxClasses: ['securities', 'crypto', 'cash'] },
        inPlace: hasIsa,
        params: { allowance: params.isa.annualAllowance.value, used: round2(isaPaidIn), room: round2(isaRoom), date: context.yearEnd },
        ...beforeYearEnd(context, isaRoom > 0),
        legalRef: 'ISA Regulations 1998 (SI 1998/1870)',
        officialUrl: sourceUrl(entry, 'govuk-isa'),
    });
    levers.push({
        id: 'ukBedAndIsa',
        category: 'wrappers',
        status: context.yearOpen && isaRoom > 0 && taxableValue > 0 ? 'check' : 'info',
        concerns: { taxClasses: ['securities'] },
        params: { room: round2(Math.min(isaRoom, taxableValue)), days },
        ...beforeYearEnd(context, isaRoom > 0),
        legalRef: 'TCGA 1992, s. 106A',
        officialUrl: sourceUrl(entry, 'govuk-isa'),
    });

    // ---- Annual exempt amount still unused ----
    const exempt = params.capitalGains.annualExemptAmount.value;
    const exemptUsed = reportFigure(report, 'ukAnnualExemptUsed');
    const exemptLeft = Math.max(0, exempt - exemptUsed);
    const realisable = Math.min(exemptLeft, latentGains);
    levers.push({
        id: 'ukUseAnnualExempt',
        category: 'losses',
        status: context.yearOpen && realisable > 0 ? 'act' : 'info',
        concerns: { taxClasses: ['securities', 'crypto'] },
        saving: bandKnown && context.yearOpen && realisable > 0 ? round2(realisable * cgtRate) : undefined,
        params: { exempt, left: round2(exemptLeft), realisable: round2(realisable), days, date: context.yearEnd, rate: cgtRate },
        ...beforeYearEnd(context, realisable > 0),
        legalRef: 'TCGA 1992, s. 1K',
        officialUrl: sourceUrl(entry, 'govuk-cgt-allowances'),
    });
    // The year's exempt amount is used up: the next one starts on 6 April (TGLA-402)
    const waiting = yearIsClosing(context) && exemptLeft === 0 && latentGains > 0;
    const newYear = dayAfter(context.yearEnd);
    levers.push({
        id: 'ukSellNextYear',
        category: 'losses',
        status: waiting ? 'check' : 'info',
        concerns: { taxClasses: ['securities', 'crypto'] },
        saving: waiting && bandKnown ? round2(Math.min(exempt, latentGains) * cgtRate) : undefined,
        params: { exempt, gain: round2(latentGains), date: newYear, rate: cgtRate },
        ...(waiting ? { when: { kind: 'from', date: newYear } } : {}),
        legalRef: 'TCGA 1992, s. 1K',
        officialUrl: sourceUrl(entry, 'govuk-cgt-allowances'),
    });

    // ---- Selling at a loss to bring taxable gains down ----
    const taxableGains = reportFigure(report, 'ukTaxableGains');
    const harvestable = Math.min(taxableGains, latentLosses);
    levers.push({
        id: 'ukHarvestLosses',
        category: 'losses',
        status: context.yearOpen && harvestable > 0 ? 'act' : 'info',
        concerns: { taxClasses: ['securities', 'crypto'] },
        saving: bandKnown && context.yearOpen && harvestable > 0 ? round2(harvestable * cgtRate) : undefined,
        params: { gains: round2(taxableGains), losses: round2(latentLosses), harvestable: round2(harvestable), days, date: context.yearEnd },
        ...beforeYearEnd(context, harvestable > 0),
        legalRef: 'TCGA 1992, ss. 2, 106A',
        officialUrl: sourceUrl(entry, 'hmrc-share-identification'),
    });

    // ---- Reporting losses in time ----
    const claimYears = params.capitalGains.lossClaimYears.value;
    const netGains = reportFigure(report, 'ukNetGains');
    const yearLoss = Math.max(0, -netGains);
    levers.push({
        id: 'ukReportLosses',
        category: 'losses',
        status: yearLoss > 0 || report.carryforwards.length > 0 ? 'check' : 'info',
        concerns: { taxClasses: ['securities', 'crypto'] },
        params: { loss: round2(yearLoss), years: claimYears, date: addYears(context.yearEnd, claimYears) },
        legalRef: 'TCGA 1992, s. 16; TMA 1970, s. 43',
        officialUrl: sourceUrl(entry, 'govuk-cgt-losses'),
    });
    levers.push({ id: 'ukNegligibleValue', category: 'losses', status: 'info', concerns: { taxClasses: ['securities', 'crypto'] }, params: { years: claimYears }, legalRef: 'TCGA 1992, s. 24(2)', officialUrl: sourceUrl(entry, 'govuk-cgt-losses') });

    // ---- Income allowances ----
    const dividendTax = reportFigure(report, 'ukDividendTax');
    const savingsTax = reportFigure(report, 'ukSavingsTax');
    levers.push({
        id: 'ukIncomeAllowances',
        category: 'income',
        status: dividendTax + savingsTax > 0 ? 'check' : 'info',
        concerns: { taxClasses: ['securities', 'cash'] },
        saving: bandKnown && dividendTax + savingsTax > 0 ? round2(dividendTax + savingsTax) : undefined,
        params: {
            dividendAllowance: params.dividends.allowance.value,
            psaBasic: params.savings.personalSavingsAllowanceBasic.value,
            psaHigher: params.savings.personalSavingsAllowanceHigher.value,
            startingBand: params.savings.startingRateBand.value,
        },
        legalRef: 'ITA 2007, ss. 12A–13A',
        officialUrl: sourceUrl(entry, 'govuk-dividends'),
    });

    // ---- Pension contributions, and the band where the personal allowance is withdrawn ----
    const taperFrom = params.incomeTax.allowanceTaperThreshold.value;
    const taperTo = params.incomeTax.additionalRateThreshold.value;
    const inTaper = income > taperFrom;
    const contribution = inTaper ? Math.min(income, taperTo) - taperFrom : 0;
    const pensionSaving = inTaper ? incomeTaxOn(income, params, scottish) - incomeTaxOn(income - contribution, params, scottish) : 0;
    levers.push({
        id: inTaper ? 'ukPensionTaper' : 'ukPensionRelief',
        category: 'retirement',
        status: inTaper ? 'act' : 'info',
        concerns: hasSipp ? { wrappers: ['SIPP'] } : { earnedIncome: true },
        inPlace: hasSipp,
        saving: inTaper ? round2(pensionSaving) : undefined,
        ...beforeYearEnd(context, inTaper),
        params: {
            allowance: params.pension.annualAllowance.value,
            years: params.pension.carryForwardYears.value,
            threshold: taperFrom,
            contribution: round2(contribution),
            saving: round2(pensionSaving),
        },
        legalRef: 'FA 2004, ss. 188–194, 228A',
        officialUrl: sourceUrl(entry, 'govuk-pension-annual-allowance'),
    });
    levers.push({
        id: 'ukLifetimeIsa',
        category: 'retirement',
        status: 'info',
        concerns: { wrappers: ['LISA'] },
        inPlace: context.accounts.some(account => account.wrapper === 'LISA'),
        params: { allowance: params.isa.lifetimeIsaAllowance.value, bonus: params.isa.lifetimeIsaBonus.value },
        legalRef: 'ISA Regulations 1998, Part 2A',
        officialUrl: sourceUrl(entry, 'govuk-lisa'),
    });

    // ---- Household ----
    const couple = sharesAllowance(context.household);
    const transfer = params.marriageAllowance.transfer.value;
    levers.push({
        id: 'ukMarriageAllowance',
        category: 'household',
        status: couple && bandKnown && !higherRateTaxpayer ? 'check' : 'info',
        concerns: { earnedIncome: true },
        saving: couple && bandKnown && !higherRateTaxpayer ? round2(transfer * params.incomeTax.basicRate.value) : undefined,
        params: { transfer, saving: round2(transfer * params.incomeTax.basicRate.value), allowance: params.incomeTax.personalAllowance.value },
        legalRef: 'ITA 2007, ss. 55A–55E',
        officialUrl: sourceUrl(entry, 'govuk-marriage-allowance'),
    });
    // What a low earner can still earn before any Income Tax (TGLA-402)
    const allowance = params.incomeTax.personalAllowance.value;
    const room = bandKnown && income > 0 ? round2(Math.max(0, allowance - income)) : 0;
    levers.push({
        id: 'ukAllowanceRoom',
        category: 'income',
        status: context.yearOpen && room > 0 ? 'check' : 'info',
        concerns: { earnedIncome: true },
        params: { allowance, earned: round2(income), room, date: context.yearEnd },
        ...beforeYearEnd(context, room > 0),
        legalRef: 'ITA 2007, s. 35',
        officialUrl: sourceUrl(entry, 'govuk-income-tax-rates'),
    });
    levers.push({
        id: 'ukRefund',
        category: 'income',
        status: context.household?.studying || (bandKnown && income > 0 && income <= params.incomeTax.personalAllowance.value) ? 'check' : 'info',
        concerns: { earnedIncome: true },
        params: { allowance: params.incomeTax.personalAllowance.value },
        legalRef: 'ITEPA 2003, Part 11',
        officialUrl: 'https://www.gov.uk/claim-tax-refund',
    });
    levers.push({ id: 'ukSpouseTransfer', category: 'household', status: 'info', concerns: { taxClasses: ['securities', 'crypto'] }, params: { exempt }, legalRef: 'TCGA 1992, s. 58', officialUrl: sourceUrl(entry, 'govuk-cgt-allowances') });
    levers.push({ id: 'ukGiftAid', category: 'household', status: higherRateTaxpayer ? 'check' : 'info', concerns: { earnedIncome: true }, params: { basicRate: params.incomeTax.basicRate.value }, legalRef: 'ITA 2007, ss. 413–430', officialUrl: sourceUrl(entry, 'govuk-income-tax-rates') });

    // ---- Property ----
    levers.push({
        id: 'ukPropertyAllowance',
        category: 'property',
        status: 'info',
        concerns: { propertyTypes: ['rental'] },
        simulator: 'rental',
        params: { allowance: params.property.propertyAllowance.value, rentARoom: params.property.rentARoomRelief.value },
        legalRef: 'ITTOIA 2005, ss. 783A–783BQ, 784–802',
        officialUrl: sourceUrl(entry, 'govuk-property-allowance'),
    });
    levers.push({ id: 'ukReplacementItems', category: 'property', status: 'info', concerns: { propertyTypes: ['rental'] }, simulator: 'rental', legalRef: 'ITTOIA 2005, s. 311A', officialUrl: sourceUrl(entry, 'govuk-property-allowance') });
    levers.push({ id: 'ukFinanceCosts', category: 'property', status: 'info', concerns: { propertyTypes: ['rental'] }, simulator: 'rental', params: { basicRate: params.incomeTax.basicRate.value }, legalRef: 'ITTOIA 2005, ss. 272A, 274A', officialUrl: sourceUrl(entry, 'govuk-property-allowance') });

    // ---- Crypto and chattels ----
    levers.push({ id: 'ukCryptoRecords', category: 'crypto', status: 'info', concerns: { taxClasses: ['crypto'] }, params: { days }, legalRef: 'HMRC Cryptoassets Manual, CRYPTO22000', officialUrl: sourceUrl(entry, 'hmrc-share-identification') });
    levers.push({ id: 'ukChattels', category: 'movables', status: 'info', concerns: { taxClasses: ['movable'] }, params: { exemption: params.chattels.exemption.value }, legalRef: 'TCGA 1992, ss. 44, 262', officialUrl: sourceUrl(entry, 'govuk-chattels') });

    // ---- Passing wealth on ----
    const plan = estateAdvice(context);
    levers.push({
        id: 'ukEstatePlan',
        ...plan,
        params: { ...plan.params, threshold: params.gifts.estateThreshold.value, homeBand: params.estates.residenceBand.value, taxRate: params.gifts.estateRate.value },
        legalRef: 'Inheritance Tax Act 1984, ss. 7, 8D, 18, 23',
        officialUrl: sourceUrl(entry, 'govuk-inheritance-tax'),
    });
    const yearly = context.estate?.savings.find(({ id }) => id === 'annual');
    levers.push({
        id: 'ukAnnualGifts',
        category: 'estate',
        status: yearly ? 'check' : 'info',
        params: { yearly: params.estates.annualExemption.value, small: params.estates.smallGift.value, amount: amountsOf(yearly?.given ?? []), saving: yearly?.tax?.saving ?? 0 },
        page: ESTATE_SAVINGS_PAGE,
        ...beforeYearEnd(context, yearly !== undefined),
        legalRef: 'Inheritance Tax Act 1984, ss. 19, 20',
        officialUrl: sourceUrl(entry, 'govuk-gifts'),
    });

    // ---- Foreign income ----
    levers.push({
        id: 'ukForeignTaxCredit',
        category: 'compliance',
        status: 'info',
        concerns: { taxClasses: ['securities'] },
        params: { interest: params.selfAssessment.foreignInterestOnMainReturn.value, dividends: params.selfAssessment.foreignDividendsOnMainReturn.value },
        legalRef: 'TIOPA 2010, ss. 18–19',
        officialUrl: sourceUrl(entry, 'hmrc-sa100'),
    });

    return levers;
}
