/**
 * Legal levers in France (Epic E55 — TGLA-364): the choices the law gives a household investor, and the ones that
 * fit the user's figures this year. Optimisation only: each lever is an option written in the code or a doctrine,
 * and the texts recall where the abus de droit (LPF, art. L64) starts. Every amount and rate comes from the registry.
 */
import type { FrTaxProfile } from '../../../../types';
import { resolveRegistryEntry } from '../../registry/loadRegistry';
import type { FrParams, RegistryEntry } from '../../registry/schema';
import { ageOn } from '../../household/household';
import { filesApart } from './household';
import { frWealthTax } from './wealthTax';
import { addYears, beforeYearEnd, dayAfter, estateAdvice, maturesSoon, reportFigure, yearIsClosing, type LeverContext, type TaxLever } from '../../engine/levers';
import { frStudentExemption } from './studentIncome';
import { round2 } from '../../engine/report';

/** Accounts outside any tax wrapper: their gains are taxed in the year of the sale */
const TAXABLE_WRAPPERS = new Set(['', 'CTO', 'OTHER']);

type FrEntry = Extract<RegistryEntry, { countryCode: 'FR' }>;

const sourceUrl = (entry: FrEntry, id: string): string | undefined => entry.sources.find(source => source.id === id)?.sourceUrl;

/** Social contributions on an income or a gain, whose CSG rate depends on what it is */
export const frSocialRate = ({ socialContributions }: FrParams, csg: 'csgCapitalGains' | 'csgInvestmentIncome' | 'csgReducedCategories'): number =>
    socialContributions[csg].value + socialContributions.crds.value + socialContributions.solidarityLevy.value;

/** Flat tax on securities gains: income tax part plus the social contributions on capital gains */
export const frFlatTaxRate = (params: FrParams): number => params.pfu.incomeTax.value + frSocialRate(params, 'csgCapitalGains');

/** Marginal income-tax rate of the household (barème, per share), 0 below the first taxed bracket */
export function frMarginalRate(params: FrParams, income: number, shares: number): number {
    const perShare = Math.max(0, income) / Math.max(1, shares);
    const bracket = params.incomeTax.brackets.value.find(item => perShare >= item.from && (item.to === null || perShare < item.to));
    return bracket?.rate ?? 0;
}

export function buildFrLevers(context: LeverContext): TaxLever[] {
    const resolved = resolveRegistryEntry('FR', context.report.taxYear);
    if (!resolved) return [];
    const entry = resolved.entry;
    const params = entry.params;
    const profile = context.profile as Partial<FrTaxProfile>;
    const report = context.report;
    const levers: TaxLever[] = [];
    const flatRate = frFlatTaxRate(params);
    const marginal = frMarginalRate(params, profile.otherTaxableIncome ?? 0, profile.fiscalShares ?? 1);

    // No tax on the income of the year: known, not merely missing
    const noTax = marginal === 0 && !report.anomalies.some(anomaly => anomaly.key === 'earnedIncomeMissing');
    const { household } = context;
    const studying = household?.studying === true || (household?.partnerStudying === true && !filesApart(household));
    const attached = context.household?.filing === 'attached';

    // ---- Students (Epic E58 — TGLA-383) ----
    const youth = params.youth;
    const worker = context.people?.find(person => person.byNature.student_job > 0);
    const exempt = worker ? frStudentExemption(worker, youth, context.birthDates?.[worker.memberId], report.taxYear) : undefined;
    const earned = worker?.byNature.student_job ?? 0;
    // Too old: nothing is exempt, and there is no room left to announce
    const jobRoom = exempt && exempt.studentJob > 0 ? round2(youth.studentJobExemption.value - exempt.studentJob) : 0;
    levers.push({
        id: 'frStudentExemption',
        category: 'income',
        status: studying || worker ? 'check' : 'info',
        params: { job: youth.studentJobExemption.value, age: youth.studentMaximumAge.value, training: youth.apprenticeExemption.value, earned, room: jobRoom, over: round2(Math.max(0, earned - youth.studentJobExemption.value)) },
        ...(exempt && exempt.studentJob > 0 ? { detailKey: jobRoom > 0 ? 'room' : 'reached' } : {}),
        ...beforeYearEnd(context, jobRoom > 0),
        legalRef: 'CGI, art. 81, 36° ; art. 81 bis',
        officialUrl: sourceUrl(entry, 'jeunes'),
    });
    levers.push({ id: 'frFileWithoutIncome', category: 'compliance', status: studying && !attached && marginal === 0 ? 'check' : 'info', legalRef: 'CGI, art. 170', officialUrl: sourceUrl(entry, 'rattachement') });
    // Gains that would be taxed if they were sold today
    const latentGains = round2(context.positions
        .filter(({ taxClass, wrapper, unrealized }) => (taxClass === 'securities' || taxClass === 'crypto') && TAXABLE_WRAPPERS.has(wrapper) && unrealized > 0)
        .reduce((sum, { unrealized }) => sum + unrealized, 0));
    const firstTaxed = params.incomeTax.brackets.value.find(item => item.rate > 0)?.from ?? 0;
    const taxableHoldings = context.positions.some(position => position.taxClass !== 'cash' && position.value > 0 && TAXABLE_WRAPPERS.has(position.wrapper));
    levers.push({
        id: 'frZeroBand',
        category: 'regime',
        status: noTax && taxableHoldings ? 'check' : 'info',
        params: { rate: params.pfu.incomeTax.value, ceiling: firstTaxed },
        ...beforeYearEnd(context, noTax && latentGains > 0),
        concerns: { taxClasses: ['securities', 'crypto'] },
        legalRef: 'CGI, art. 197 ; 200 A, 2 ; 200 C',
        officialUrl: sourceUrl(entry, 'brochure-ir'),
    });
    const waiver = params.advanceWaiver;
    levers.push({
        id: 'frAdvanceWaiver',
        category: 'income',
        status: noTax && context.positions.some(position => position.value > 0 && TAXABLE_WRAPPERS.has(position.wrapper) && (position.taxClass === 'cash' || position.taxClass === 'securities')) ? 'check' : 'info',
        params: {
            rate: params.pfu.incomeTax.value,
            interestSingle: waiver.interestSingle.value,
            interestCouple: waiver.interestCouple.value,
            dividendsSingle: waiver.dividendsSingle.value,
            dividendsCouple: waiver.dividendsCouple.value,
        },
        concerns: { taxClasses: ['cash', 'securities'] },
        legalRef: 'CGI, art. 125 A ; 117 quater ; 242 quater',
        officialUrl: sourceUrl(entry, 'dispense-acompte'),
    });

    // ---- Savings plans with a condition of income or age ----
    // The LEP looks at today's limit, whatever the year of the report
    const current = resolveRegistryEntry('FR', context.today.slice(0, 4))?.entry;
    const lep = current?.params.popularSavings.lep;
    if (current && lep) {
        levers.push({
            id: 'frLep',
            category: 'wrappers',
            status: noTax && !attached ? 'check' : 'info',
            params: { limit: lep.oneShare.value, half: lep.perHalfShare.value },
            concerns: { taxClasses: ['cash'] },
            legalRef: 'CMF, art. L221-13 à L221-17-2',
            officialUrl: sourceUrl(current, 'lep'),
        });
    }
    const peac = params.popularSavings.peac;
    const age = context.household?.birthDate ? ageOn(context.household.birthDate, context.today) : undefined;
    levers.push({
        id: 'frPeac',
        category: 'wrappers',
        status: age !== undefined && age < peac.openBeforeAge.value ? 'check' : 'info',
        params: { cap: peac.depositCap.value, age: peac.openBeforeAge.value },
        legalRef: 'CMF, art. L221-34-2 à L221-34-4',
        officialUrl: sourceUrl(entry, 'peac'),
    });

    // ---- Flat tax or progressive scale (option 2OP) ----
    const pfu = reportFigure(report, 'frPfuTotal');
    const bareme = reportFigure(report, 'frBaremeTotal');
    const optedScale = profile.hasOpted2OP === true;
    // The report's own verdict, so the page and the summary agree: no advice on a small gap, nor while the
    // household's other income, which sets the marginal rate, is unknown
    const recommendation = report.summary.steps.find(step => step.key === 'frRecommendation')?.params?.recommendation;
    const scaleCheaper = recommendation === 'BAREME';
    const flatCheaper = recommendation === 'PFU';
    levers.push({
        id: scaleCheaper && !optedScale ? 'frScaleCheaper' : flatCheaper && optedScale ? 'frFlatCheaper' : 'frRegimeChoice',
        category: 'regime',
        status: (scaleCheaper && !optedScale) || (flatCheaper && optedScale) ? 'act' : 'info',
        saving: (scaleCheaper && !optedScale) || (flatCheaper && optedScale) ? round2(Math.abs(pfu - bareme)) : undefined,
        params: { pfu, bareme, rate: flatRate, allowanceRate: params.incomeTax.dividendAllowanceRate.value, deductible: params.socialContributions.deductibleCsg.value },
        concerns: { taxClasses: ['securities'] },
        legalRef: 'CGI, art. 200 A, 2 ; 158, 3-2°',
        officialUrl: sourceUrl(entry, 'brochure-ir'),
    });

    // ---- Selling positions at a loss before the year ends ----
    const securitiesNet = reportFigure(report, 'net', 'securities');
    const carriedUsed = reportFigure(report, 'lossesUsed', 'securities');
    const taxedGain = Math.max(0, securitiesNet - carriedUsed);
    const latentLosses = context.positions
        .filter(position => position.taxClass === 'securities' && TAXABLE_WRAPPERS.has(position.wrapper) && position.unrealized < 0)
        .reduce((sum, position) => sum - position.unrealized, 0);
    const harvestable = Math.min(taxedGain, latentLosses);
    levers.push({
        id: 'frHarvestLosses',
        category: 'losses',
        status: context.yearOpen && harvestable > 0 ? 'act' : 'info',
        saving: context.yearOpen && harvestable > 0 ? round2(harvestable * flatRate) : undefined,
        params: { gain: round2(taxedGain), losses: round2(latentLosses), harvestable: round2(harvestable), date: context.yearEnd },
        ...beforeYearEnd(context, harvestable > 0),
        concerns: { taxClasses: ['securities'] },
        legalRef: 'CGI, art. 150-0 D, 11 ; LPF, art. L64',
        officialUrl: sourceUrl(entry, 'brochure-ir'),
    });

    // ---- Carried losses: oldest first, ten years ----
    const carried = report.carryforwards.filter(item => item.amount > 0);
    const carriedTotal = carried.reduce((sum, item) => sum + item.amount, 0);
    const firstExpiry = carried.map(item => item.expiresAfter).filter((year): year is string => Boolean(year)).sort()[0];
    const lastYear = firstExpiry === report.taxYear;
    const expiringSoon = firstExpiry !== undefined && Number(firstExpiry) <= Number(context.today.slice(0, 4)) + 1;
    levers.push({
        id: 'frCarriedLosses',
        category: 'losses',
        status: expiringSoon ? 'check' : carriedTotal > 0 ? 'check' : 'info',
        params: {
            amount: round2(carriedTotal),
            expiring: round2(carried.filter(item => item.expiresAfter === firstExpiry).reduce((sum, item) => sum + item.amount, 0)),
            year: firstExpiry ?? '',
            years: params.securities.lossCarryForward.value,
        },
        ...beforeYearEnd(context, lastYear),
        concerns: { taxClasses: ['securities'] },
        legalRef: 'CGI, art. 150-0 D, 11',
        officialUrl: sourceUrl(entry, 'brochure-ir'),
    });

    // ---- A gain cashed in January is declared, and taxed, a year later (TGLA-402) ----
    const waiting = yearIsClosing(context) && latentGains > 0 && !noTax && !lastYear;
    levers.push({
        id: 'frSellNextYear',
        category: 'losses',
        status: waiting ? 'check' : 'info',
        params: { gain: latentGains, year: report.taxYear, nextYear: String(Number(report.taxYear) + 1), declared: String(Number(report.taxYear) + 2) },
        ...(waiting ? { when: { kind: 'from', date: dayAfter(context.yearEnd) } } : {}),
        concerns: { taxClasses: ['securities', 'crypto'] },
        legalRef: 'CGI, art. 12 ; 150-0 A',
        officialUrl: sourceUrl(entry, 'brochure-ir'),
    });

    // ---- Crypto: the yearly threshold, and losses that only count in their own year ----
    const cryptoSales = reportFigure(report, 'cessionsTotal', 'crypto');
    const threshold = params.crypto.exemptionThreshold.value;
    levers.push({
        id: 'frCryptoThreshold',
        category: 'crypto',
        status: context.yearOpen && cryptoSales < threshold && context.positions.some(position => position.taxClass === 'crypto') ? 'check' : 'info',
        params: { threshold, sales: round2(cryptoSales), room: round2(Math.max(0, threshold - cryptoSales)), rate: flatRate },
        ...beforeYearEnd(context, cryptoSales < threshold),
        concerns: { taxClasses: ['crypto'] },
        legalRef: 'CGI, art. 150 VH bis',
        officialUrl: sourceUrl(entry, 'crypto'),
    });
    const cryptoNet = reportFigure(report, 'net', 'crypto');
    const cryptoLatent = context.positions.filter(position => position.taxClass === 'crypto').reduce((sum, position) => sum + position.unrealized, 0);
    levers.push({
        id: 'frCryptoSameYearLoss',
        category: 'crypto',
        status: context.yearOpen && cryptoNet > 0 && cryptoLatent < 0 ? 'check' : 'info',
        params: { gain: round2(Math.max(0, cryptoNet)), latent: round2(Math.max(0, -cryptoLatent)), date: context.yearEnd },
        ...beforeYearEnd(context, true),
        concerns: { taxClasses: ['crypto'] },
        legalRef: 'CGI, art. 150 VH bis, VI',
        officialUrl: sourceUrl(entry, 'crypto'),
    });

    // ---- PEA: the five-year clock and the deposit cap ----
    const peas = context.accounts.filter(account => account.wrapper === 'PEA' || account.wrapper === 'PEA_PME');
    const taxableSecurities = context.positions.some(position => position.taxClass === 'securities' && TAXABLE_WRAPPERS.has(position.wrapper));
    const peaYears = params.pea.taxFreeAfter.value;
    const youngest = peas.map(account => account.openedAt?.slice(0, 10)).filter((day): day is string => Boolean(day)).sort().pop();
    const peaPaidIn = peas.filter(account => account.wrapper === 'PEA').reduce((sum, account) => sum + account.paidInTotal, 0);
    const peaMatures = youngest ? addYears(youngest, peaYears) : '';
    levers.push({
        id: peas.length === 0 ? 'frOpenPea' : peaMatures > context.today ? 'frPeaClock' : 'frPeaMature',
        category: 'wrappers',
        status: (peas.length === 0 && (taxableSecurities || studying)) || maturesSoon(peaMatures, context.today) ? 'check' : 'info',
        ...(maturesSoon(peaMatures, context.today) ? { when: { kind: 'from', date: peaMatures } } : {}),
        params: {
            years: peaYears,
            date: peaMatures,
            cap: params.pea.depositCap.value,
            combinedCap: params.pea.combinedCapWithPme.value,
            room: round2(Math.max(0, params.pea.depositCap.value - peaPaidIn)),
        },
        concerns: peas.length === 0 ? { taxClasses: ['securities'] } : { wrappers: ['PEA', 'PEA_PME'] },
        inPlace: peas.length > 0,
        legalRef: 'CMF, art. L221-30 ; CGI, art. 157, 5° bis',
        officialUrl: sourceUrl(entry, 'pea'),
    });

    // ---- Life insurance: the eight-year allowance on withdrawn gains ----
    const contracts = context.accounts.filter(account => account.wrapper === 'ASSURANCE_VIE');
    const avYears = params.lifeInsurance.reducedRateAfter.value;
    const couple = profile.familyStatus === 'married' || profile.familyStatus === 'pacs';
    const allowance = couple ? params.lifeInsurance.allowanceCouple.value : params.lifeInsurance.allowanceSingle.value;
    const oldest = contracts.map(account => account.openedAt?.slice(0, 10)).filter((day): day is string => Boolean(day)).sort()[0];
    const avMatures = oldest ? addYears(oldest, avYears) : '';
    levers.push({
        id: contracts.length === 0 ? 'frOpenLifeInsurance' : avMatures && avMatures <= context.today ? 'frLifeInsuranceAllowance' : 'frLifeInsuranceClock',
        category: 'wrappers',
        status: avMatures && (avMatures <= context.today || maturesSoon(avMatures, context.today)) ? 'check' : 'info',
        ...(maturesSoon(avMatures, context.today) ? { when: { kind: 'from', date: avMatures } } : beforeYearEnd(context, avMatures !== '' && avMatures <= context.today)),
        params: {
            years: avYears,
            date: avMatures,
            allowance,
            single: params.lifeInsurance.allowanceSingle.value,
            couple: params.lifeInsurance.allowanceCouple.value,
            rate: params.lifeInsurance.reducedRate.value,
            threshold: params.lifeInsurance.premiumsThreshold.value,
        },
        concerns: contracts.length === 0 ? { taxClasses: ['securities', 'cash'] } : { wrappers: ['ASSURANCE_VIE'] },
        inPlace: contracts.length > 0,
        legalRef: 'CGI, art. 125-0 A',
        officialUrl: sourceUrl(entry, 'assurance-vie'),
    });

    // ---- Retirement savings plan: deductible now, taxed on the way out. Paying in needs a plan: open one first ----
    const hasPer = context.accounts.some(account => account.wrapper === 'PER');
    const reliefEnds = params.credits.retirementSavings.noReliefFromAge;
    const pastRelief = reliefEnds !== undefined && age !== undefined && age >= reliefEnds.value;
    if (pastRelief) {
        levers.push({ id: 'frPerAge', category: 'retirement', status: 'info', params: { age: reliefEnds.value }, concerns: hasPer ? { wrappers: ['PER'] } : { earnedIncome: true }, inPlace: hasPer, legalRef: 'CGI, art. 163 quatervicies', officialUrl: sourceUrl(entry, 'per-2026') });
    } else levers.push({
        id: hasPer ? 'frPerDeduction' : 'frOpenPer',
        category: 'retirement',
        status: marginal >= frSecondBracketRate(params) ? 'check' : 'info',
        params: { rate: marginal },
        ...beforeYearEnd(context, true),
        concerns: hasPer ? { wrappers: ['PER'] } : { earnedIncome: true },
        inPlace: hasPer,
        legalRef: 'CGI, art. 163 quatervicies',
        officialUrl: sourceUrl(entry, 'brochure-ir'),
    });

    if (noTax && !pastRelief) {
        levers.push({ id: 'frPerNoTax', category: 'retirement', status: 'info', concerns: { earnedIncome: true }, legalRef: 'CGI, art. 163 quatervicies', officialUrl: sourceUrl(entry, 'brochure-ir') });
    }

    // ---- Property ----
    const rental = params.rentalIncome;
    const furnished = params.furnishedLetting;
    levers.push({
        id: 'frRentalRegime',
        category: 'property',
        status: 'info',
        concerns: { propertyTypes: ['rental'] },
        simulator: 'rental',
        params: { threshold: rental.microThreshold.value, allowanceRate: rental.microAllowance.value },
        legalRef: 'CGI, art. 32 ; 28',
        officialUrl: sourceUrl(entry, 'revenus-fonciers'),
    });
    levers.push({
        id: 'frPropertyDeficit',
        category: 'property',
        status: 'info',
        concerns: { propertyTypes: ['rental'] },
        simulator: 'rental',
        params: { cap: rental.deficitCap.value, energyCap: rental.deficitEnergyCap.value, years: rental.deficitCarryForward.value },
        legalRef: 'CGI, art. 156, I-3°',
        officialUrl: sourceUrl(entry, 'deficit-foncier'),
    });
    levers.push({
        id: 'frLmnpFurniture',
        category: 'property',
        status: 'info',
        concerns: { propertyTypes: ['rental'] },
        simulator: 'rental',
        params: {
            smallEquipment: furnished.smallEquipmentThreshold.value,
            furnitureYears: furnished.furnitureUsefulLife.value,
            buildingYears: furnished.buildingUsefulLife.value,
            landShare: furnished.landShare.value,
            threshold: furnished.longTermThreshold.value,
            allowanceRate: furnished.longTermAllowance.value,
            professional: furnished.professionalThreshold.value,
        },
        legalRef: 'CGI, art. 39 C ; 39, 1-2° ; art. 50-0',
        officialUrl: sourceUrl(entry, 'lmnp-amortissement'),
    });
    levers.push({
        id: 'frLmnpResale',
        category: 'property',
        status: 'info',
        concerns: { propertyTypes: ['rental'] },
        legalRef: 'CGI, art. 150 VB, II (loi n° 2025-127, art. 84)',
        officialUrl: sourceUrl(entry, 'lmnp'),
    });

    // ---- Gold, silver and collectibles ----
    const movables = params.movables;
    levers.push({
        id: 'frMetalsRegime',
        category: 'movables',
        status: report.sections.some(section => section.id === 'movables') ? 'check' : 'info',
        concerns: { taxClasses: ['movable'] },
        params: {
            flatRate: movables.metalsFlatTax.value + movables.flatTaxCrds.value,
            abatement: movables.abatementPerYear.value,
            after: movables.abatementStartsAfter.value,
            exemptAfter: movables.exemptAfter.value,
        },
        legalRef: 'CGI, art. 150 VI ; 150 UA',
        officialUrl: sourceUrl(entry, 'objets-precieux'),
    });
    levers.push({
        id: 'frCollectiblesThreshold',
        category: 'movables',
        status: 'info',
        concerns: { taxClasses: ['movable'] },
        params: { threshold: movables.objectsExemptionThreshold.value, flatRate: movables.objectsFlatTax.value + movables.flatTaxCrds.value },
        legalRef: 'CGI, art. 150 VJ ; 150 UA',
        officialUrl: sourceUrl(entry, 'objets-precieux'),
    });

    // ---- Household credits found in the cash flow ----
    levers.push({ id: 'frHouseholdCredits', category: 'household', status: 'info', concerns: { earnedIncome: true }, legalRef: 'CGI, art. 200, 199 sexdecies ; 200 quater B', officialUrl: sourceUrl(entry, 'brochure-ir') });

    // ---- Passing wealth on ----
    const plan = estateAdvice(context);
    levers.push({
        id: 'frEstatePlan',
        ...plan,
        params: { ...plan.params, childAllowance: params.gifts.childAllowance.value },
        legalRef: 'CGI, art. 757 B, 777, 779 ; 784 ; 990 I',
        officialUrl: sourceUrl(entry, 'successions'),
    });
    levers.push({
        id: 'frGiftPurge',
        category: 'estate',
        status: 'info',
        concerns: { taxClasses: ['securities'] },
        params: { allowance: params.gifts.childAllowance.value, years: params.gifts.renewalAfter.value },
        legalRef: 'CGI, art. 150-0 D, 1 ; art. 779 ; 784 ; LPF, art. L64',
        officialUrl: sourceUrl(entry, 'donations'),
    });
    levers.push({
        id: 'frLifeInsuranceEstate',
        category: 'estate',
        status: 'info',
        concerns: { wrappers: ['ASSURANCE_VIE'] },
        params: { allowance: params.lifeInsurance.deathAllowancePerBeneficiary.value, age: params.lifeInsurance.premiumsBeforeAge.value },
        legalRef: 'CGI, art. 990 I ; 757 B',
        officialUrl: sourceUrl(entry, 'assurance-vie-deces'),
    });
    const wealth = frWealthTax(context.properties ?? [], params);
    levers.push({
        id: 'frWealthTaxThreshold',
        category: 'estate',
        // Only the loans keep the household under the limit: worth a look every year
        status: wealth.due ? 'act' : wealth.gross > params.wealthTax.realEstateThreshold.value ? 'check' : 'info',
        concerns: { taxClasses: ['realEstate'] },
        ...(wealth.gross > 0 ? { detailKey: wealth.due ? 'due' : 'below' } : {}),
        params: { threshold: params.wealthTax.realEstateThreshold.value, net: wealth.net, debts: wealth.debts, tax: wealth.tax, allowanceRate: params.wealthTax.mainResidenceAllowance.value },
        legalRef: 'CGI, art. 964',
        officialUrl: sourceUrl(entry, 'ifi'),
    });

    // ---- Foreign tax and accounts ----
    const withheld = reportFigure(report, 'withholdingTax', 'income');
    levers.push({
        id: 'frForeignTaxCredit',
        category: 'compliance',
        status: withheld > 0 ? 'check' : 'info',
        concerns: { taxClasses: ['securities'] },
        params: { amount: round2(withheld) },
        legalRef: 'CGI, art. 199 ter ; conventions fiscales',
        officialUrl: sourceUrl(entry, 'brochure-ir'),
    });
    const foreignToCheck = report.anomalies.some(anomaly => anomaly.key === 'institutionCountryMissing') || report.forms.some(form => form.formId === '3916');
    levers.push({
        id: 'frForeignAccounts',
        category: 'compliance',
        status: foreignToCheck ? 'check' : 'info',
        concerns: { taxClasses: ['securities', 'crypto', 'cash'] },
        params: { bank: params.foreignAccounts.bankAccountPenalty.value, crypto: params.foreignAccounts.cryptoAccountPenalty.value },
        legalRef: 'CGI, art. 1649 A ; 1649 bis C ; art. 1736, IV',
        officialUrl: sourceUrl(entry, 'comptes-etrangers'),
    });

    return levers;
}

/** Rate of the second taxed bracket: from there, a deduction saves a meaningful share of what is paid in */
function frSecondBracketRate(params: FrParams): number {
    const taxed = params.incomeTax.brackets.value.filter(item => item.rate > 0).map(item => item.rate);
    return taxed[1] ?? taxed[0] ?? Number.POSITIVE_INFINITY;
}
