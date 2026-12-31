import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RegistryBundleSchema, RegistryEntrySchema, expectedPeriod, listParams, type RegistryEntry } from '../../../../../src/services/tax/registry/schema';

const DATA_DIR = join(process.cwd(), 'src/services/tax/registry/data');
const FILES = readdirSync(DATA_DIR).filter(file => file.endsWith('.json')).sort();
const read = (file: string): unknown => JSON.parse(readFileSync(join(DATA_DIR, file), 'utf8'));
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const fr2025 = (): RegistryEntry => clone(read('FR-2025.json')) as RegistryEntry;
const uk2024 = (): RegistryEntry => clone(read('UK-2024-25.json')) as RegistryEntry;

describe('tax registry schema (TGLA-351)', () => {
    it('bundles France 2024 to 2026 and the UK 2024-25 to 2026-27', () => {
        expect(FILES).toEqual(['FR-2024.json', 'FR-2025.json', 'FR-2026.json', 'UK-2024-25.json', 'UK-2025-26.json', 'UK-2026-27.json']);
    });

    it.each(FILES)('%s is a valid entry whose name matches its country and tax year', file => {
        const result = RegistryEntrySchema.safeParse(read(file));
        expect(result.success, result.success ? '' : JSON.stringify(result.error.issues, null, 2)).toBe(true);
        const entry = result.data as RegistryEntry;
        expect(file).toBe(`${entry.countryCode}-${entry.taxYear}.json`);
        expect(entry.revision).toBeGreaterThanOrEqual(1);
    });

    it.each(FILES)('every value of %s names a source with an https link and a verification date', file => {
        const entry = read(file) as RegistryEntry;
        const sources = new Map(entry.sources.map(source => [source.id, source]));
        for (const { path, param } of listParams(entry.params)) {
            const source = sources.get(param.sourceId);
            expect(source, path).toBeDefined();
            expect(source?.sourceUrl.startsWith('https://'), path).toBe(true);
            expect(source?.lastVerifiedAt, path).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        }
    });

    it('the bundle as published is valid too', () => {
        const bundle = { schemaVersion: 1, publishedAt: '2026-12-21', entries: FILES.map(read) };
        expect(RegistryBundleSchema.safeParse(bundle).success).toBe(true);
        const duplicated = { ...bundle, entries: [...bundle.entries, read('FR-2025.json')] };
        expect(RegistryBundleSchema.safeParse(duplicated).success).toBe(false);
    });

    it('refuses a value whose source is missing', () => {
        const entry = fr2025();
        entry.sources = entry.sources.filter(source => source.id !== 'crypto');
        const result = RegistryEntrySchema.safeParse(entry);
        expect(result.success).toBe(false);
        expect(JSON.stringify(result.error?.issues)).toContain('Unknown source crypto for crypto.exemptionThreshold');
    });

    it('refuses an entry without any source', () => {
        const entry = fr2025();
        entry.sources = [];
        expect(RegistryEntrySchema.safeParse(entry).success).toBe(false);
    });

    it('refuses a rate above 1 or below 0', () => {
        const above = fr2025() as Extract<RegistryEntry, { countryCode: 'FR' }>;
        above.params.pfu.incomeTax.value = 12.8;
        expect(RegistryEntrySchema.safeParse(above).success).toBe(false);
        const below = fr2025() as Extract<RegistryEntry, { countryCode: 'FR' }>;
        below.params.socialContributions.crds.value = -0.005;
        expect(RegistryEntrySchema.safeParse(below).success).toBe(false);
    });

    it('refuses unknown keys anywhere (strict)', () => {
        const top = { ...fr2025(), extra: true };
        expect(RegistryEntrySchema.safeParse(top).success).toBe(false);
        const nested = fr2025() as unknown as { params: { pfu: Record<string, unknown> } };
        nested.params.pfu.unexpected = { kind: 'rate', value: 0.1, sourceId: 'brochure-ir' };
        expect(RegistryEntrySchema.safeParse(nested).success).toBe(false);
    });

    it('refuses a source link that is not https', () => {
        const entry = fr2025();
        entry.sources[0].sourceUrl = 'http://www.impots.gouv.fr/';
        expect(RegistryEntrySchema.safeParse(entry).success).toBe(false);
    });

    it('refuses a non-contiguous barème or one that does not end open', () => {
        const gap = fr2025() as Extract<RegistryEntry, { countryCode: 'FR' }>;
        gap.params.incomeTax.brackets.value[2].from += 1;
        expect(RegistryEntrySchema.safeParse(gap).success).toBe(false);
        const closed = fr2025() as Extract<RegistryEntry, { countryCode: 'FR' }>;
        closed.params.incomeTax.brackets.value[4].to = 999999;
        expect(RegistryEntrySchema.safeParse(closed).success).toBe(false);
    });

    it('refuses a period that is not the tax year', () => {
        const fr = fr2025();
        fr.period.end = '2025-12-30';
        expect(RegistryEntrySchema.safeParse(fr).success).toBe(false);
        const uk = uk2024();
        uk.period.start = '2024-04-05';
        expect(RegistryEntrySchema.safeParse(uk).success).toBe(false);
    });

    it('refuses a UK rate schedule that does not start the tax year or goes backwards', () => {
        const late = uk2024() as Extract<RegistryEntry, { countryCode: 'UK' }>;
        late.params.capitalGains.basicRate.value[0].from = '2024-05-01';
        expect(RegistryEntrySchema.safeParse(late).success).toBe(false);
        const backwards = uk2024() as Extract<RegistryEntry, { countryCode: 'UK' }>;
        backwards.params.capitalGains.higherRate.value[1].from = '2024-04-06';
        expect(RegistryEntrySchema.safeParse(backwards).success).toBe(false);
    });

    it('refuses a revision that is not a positive integer', () => {
        expect(RegistryEntrySchema.safeParse({ ...fr2025(), revision: 0 }).success).toBe(false);
        expect(RegistryEntrySchema.safeParse({ ...fr2025(), revision: 1.5 }).success).toBe(false);
    });

    it('computes the tax year periods (calendar year in France, 6 April – 5 April in the UK)', () => {
        expect(expectedPeriod('FR', '2025')).toEqual({ start: '2025-01-01', end: '2025-12-31' });
        expect(expectedPeriod('UK', '2025-26')).toEqual({ start: '2025-04-06', end: '2026-04-05' });
        expect(expectedPeriod('UK', '2099-00')).toEqual({ start: '2099-04-06', end: '2100-04-05' });
        expect(expectedPeriod('UK', '2025-27')).toBeNull();
        expect(expectedPeriod('FR', '25')).toBeNull();
    });
});

describe('bundled values checked by hand against the sources (TGLA-351)', () => {
    const fr = (year: string) => read(`FR-${year}.json`) as Extract<RegistryEntry, { countryCode: 'FR' }>;
    const uk = (year: string) => read(`UK-${year}.json`) as Extract<RegistryEntry, { countryCode: 'UK' }>;
    const social = (entry: Extract<RegistryEntry, { countryCode: 'FR' }>, csg: 'csgCapitalGains' | 'csgInvestmentIncome' | 'csgReducedCategories') => {
        const sc = entry.params.socialContributions;
        return Math.round((sc[csg].value + sc.crds.value + sc.solidarityLevy.value) * 1e6) / 1e6;
    };

    it('#1 France: social contributions 17.2 % in 2024; 18.6 % on 2025 capital gains (LFSS 2026), 17.2 % on 2025 dividends', () => {
        expect(social(fr('2024'), 'csgCapitalGains')).toBe(0.172);
        expect(social(fr('2024'), 'csgInvestmentIncome')).toBe(0.172);
        expect(social(fr('2025'), 'csgCapitalGains')).toBe(0.186);
        expect(social(fr('2025'), 'csgInvestmentIncome')).toBe(0.172);
    });

    it('#2 France 2026: 18.6 % on every item but life insurance, home savings and property (17.2 %)', () => {
        expect(social(fr('2026'), 'csgCapitalGains')).toBe(0.186);
        expect(social(fr('2026'), 'csgInvestmentIncome')).toBe(0.186);
        expect(social(fr('2026'), 'csgReducedCategories')).toBe(0.172);
    });

    it('#3 France: barème of 2025 income (LF 2026, +0.9 %), carried over and flagged provisional for 2026', () => {
        const limits = (year: string) => fr(year).params.incomeTax.brackets.value.map(bracket => bracket.from);
        expect(limits('2024')).toEqual([0, 11497, 29315, 83823, 180294]);
        expect(limits('2025')).toEqual([0, 11600, 29579, 84577, 181917]);
        expect(limits('2026')).toEqual(limits('2025'));
        expect(fr('2025').status).toBe('final');
        expect(fr('2026').status).toBe('provisional');
    });

    it('#4 France: flat tax 12.8 % + crypto threshold €305 + 3916 penalties', () => {
        for (const year of ['2024', '2025', '2026']) {
            expect(fr(year).params.pfu.incomeTax.value).toBe(0.128);
            expect(fr(year).params.crypto.exemptionThreshold.value).toBe(305);
            expect(fr(year).params.foreignAccounts.bankAccountPenalty.value).toBe(1500);
            expect(fr(year).params.foreignAccounts.cryptoAccountPenalty.value).toBe(750);
        }
    });

    it('#5 UK: CGT 10 % / 20 % until 29 October 2024, then 18 % / 24 %; AEA £3,000', () => {
        const schedule = uk('2024-25').params.capitalGains;
        expect(schedule.basicRate.value).toEqual([{ from: '2024-04-06', rate: 0.10 }, { from: '2024-10-30', rate: 0.18 }]);
        expect(schedule.higherRate.value).toEqual([{ from: '2024-04-06', rate: 0.20 }, { from: '2024-10-30', rate: 0.24 }]);
        for (const year of ['2024-25', '2025-26', '2026-27']) expect(uk(year).params.capitalGains.annualExemptAmount.value).toBe(3000);
        expect(uk('2026-27').params.capitalGains.basicRate.value).toEqual([{ from: '2026-04-06', rate: 0.18 }]);
    });

    it('#6 UK: dividends 8.75 % / 33.75 % / 39.35 % until 2025-26, 10.75 % / 35.75 % from 2026-27; allowance £500', () => {
        expect(uk('2025-26').params.dividends.ordinaryRate.value).toBe(0.0875);
        expect(uk('2025-26').params.dividends.upperRate.value).toBe(0.3375);
        expect(uk('2026-27').params.dividends.ordinaryRate.value).toBe(0.1075);
        expect(uk('2026-27').params.dividends.upperRate.value).toBe(0.3575);
        expect(uk('2026-27').params.dividends.additionalRate.value).toBe(0.3935);
        expect(uk('2026-27').params.dividends.allowance.value).toBe(500);
    });

    it('#7 UK: savings allowance £1,000 / £500, ISA £20,000, chattels £6,000 with 5/3 marginal relief', () => {
        const entry = uk('2026-27');
        expect(entry.params.savings.personalSavingsAllowanceBasic.value).toBe(1000);
        expect(entry.params.savings.personalSavingsAllowanceHigher.value).toBe(500);
        expect(entry.params.isa.annualAllowance.value).toBe(20000);
        expect(entry.params.chattels.exemption.value).toBe(6000);
        expect(entry.params.chattels.marginalReliefFactor).toMatchObject({ numerator: 5, denominator: 3 });
    });
});

describe('household, credits and high-income rules (TGLA-377)', () => {
    type Fr = Extract<RegistryEntry, { countryCode: 'FR' }>;
    type Uk = Extract<RegistryEntry, { countryCode: 'UK' }>;
    const fr = (year: string): Fr => read(`FR-${year}.json`) as Fr;
    const uk = (year: string): Uk => read(`UK-${year}.json`) as Uk;
    const boxOf = (entry: RegistryEntry, concept: string): string[] => entry.forms.filter(box => box.concept === concept).map(box => `${box.formId}:${box.boxId}`);

    it('holds the youth exemptions of each income year', () => {
        expect(fr('2024').params.youth).toMatchObject({ studentJobExemption: { value: 5318 }, apprenticeExemption: { value: 21273 } });
        expect(fr('2025').params.youth).toMatchObject({
            studentJobExemption: { value: 5405 }, studentMaximumAge: { value: 25, unit: 'years' }, apprenticeExemption: { value: 21622 },
            attachmentBeforeAge: { value: 21 }, studentAttachmentBeforeAge: { value: 25 },
        });
    });

    it('holds the family quotient caps and the discount of each income year', () => {
        expect(fr('2025').params.familyQuotient).toMatchObject({
            halfShareCap: { value: 1807 }, singleParentCap: { value: 4262 }, formerSingleParentCap: { value: 1079 }, disabilityComplement: { value: 1801 }, widowedComplement: { value: 2011 },
        });
        expect(fr('2024').params.familyQuotient.halfShareCap.value).toBe(1791);
        expect(fr('2025').params.taxDiscount).toMatchObject({ single: { value: 897 }, couple: { value: 1483 }, rate: { value: 0.4525 }, collectionThreshold: { value: 61 } });
        expect(fr('2024').params.taxDiscount).toMatchObject({ single: { value: 889 }, couple: { value: 1470 } });
    });

    it('caps the higher rate of aid donations by date in 2025', () => {
        expect(fr('2025').params.credits.donations.aidCap.value).toEqual([{ from: '2025-01-01', amount: 1000 }, { from: '2025-10-14', amount: 2000 }]);
        const backwards = clone(fr('2025'));
        backwards.params.credits.donations.aidCap.value[1].from = '2025-01-01';
        expect(RegistryEntrySchema.safeParse(backwards).success).toBe(false);
    });

    it('has a minimum tax on high incomes from 2025 only', () => {
        expect(fr('2024').params.highIncome.minimumTax).toBeUndefined();
        expect(fr('2025').params.highIncome.minimumTax).toMatchObject({ rate: { value: 0.2 }, coupleIncrease: { value: 12500 } });
        expect(fr('2025').params.highIncome.single.value).toEqual([{ from: 0, to: 250000, rate: 0 }, { from: 250000, to: 500000, rate: 0.03 }, { from: 500000, to: null, rate: 0.04 }]);
    });

    it('holds the UK allowances shared by a couple and the child benefit charge', () => {
        expect(uk('2025-26').params.marriageAllowance.transfer.value).toBe(1260);
        expect(uk('2025-26').params.childBenefitCharge).toMatchObject({ threshold: { value: 60000 }, fullChargeFrom: { value: 80000 }, eldestWeekly: { value: 26.05 }, otherWeekly: { value: 17.25 } });
        expect(uk('2024-25').params.childBenefitCharge.eldestWeekly.value).toBe(25.6);
        expect(uk('2026-27').params.childBenefitCharge.eldestWeekly.value).toBe(27.05);
        expect(uk('2025-26').params.selfAssessment).toMatchObject({ paymentOnAccountFrom: { value: 1000 }, taxedAtSourceShare: { value: 0.8 } });
    });

    it('names the box of each person and of each rental regime', () => {
        const entry = fr('2025');
        expect(boxOf(entry, 'salaries_spouse')).toEqual(['2042:1BJ']);
        expect(boxOf(entry, 'actual_expenses')).toEqual(['2042:1AK']);
        expect(boxOf(entry, 'withholding_tax')).toEqual(['2042:8HV']);
        expect(boxOf(entry, 'micro_property_income')).toEqual(['2042:4BE']);
        expect(boxOf(entry, 'crypto_progressive_scale_option')).toEqual(['2042-C:3CN']);
        expect(boxOf(entry, 'furnished_long_term_receipts')).toEqual(['2042-C-PRO:5NI']);
        expect(boxOf(uk('2025-26'), 'employment_pay')).toEqual(['SA102:1']);
        expect(boxOf(uk('2025-26'), 'property_income')).toEqual(['SA105:20']);
    });

    it.each(FILES)('%s gives each concept one box per form', file => {
        const seen = new Set<string>();
        for (const box of (read(file) as RegistryEntry).forms) {
            const key = `${box.formId}:${box.concept}`;
            expect(seen.has(key), key).toBe(false);
            seen.add(key);
        }
    });
});

describe('gifts and estates (TGLA-429)', () => {
    type Fr = Extract<RegistryEntry, { countryCode: 'FR' }>;
    type Uk = Extract<RegistryEntry, { countryCode: 'UK' }>;
    const FR_YEARS = ['2024', '2025', '2026'];
    const UK_YEARS = ['2024-25', '2025-26', '2026-27'];
    const fr = (year: string): Fr => read(`FR-${year}.json`) as Fr;
    const uk = (year: string): Uk => read(`UK-${year}.json`) as Uk;

    it.each(FR_YEARS)('France %s: what a usufruct is worth at each age (CGI, art. 669)', year => {
        const { byAge } = fr(year).params.usufruct;
        expect(byAge.unit).toBe('years');
        expect(byAge.value.map(({ from, rate }) => [from, rate])).toEqual([[0, 0.9], [21, 0.8], [31, 0.7], [41, 0.6], [51, 0.5], [61, 0.4], [71, 0.3], [81, 0.2], [91, 0.1]]);
    });

    it.each(FR_YEARS)('France %s: what is taken off an estate before the duties', year => {
        expect(fr(year).params.estates).toMatchObject({
            mainResidenceReduction: { value: 0.2 }, movablesFlatRate: { value: 0.05 }, funeralCosts: { value: 1500 },
            siblingLivedTogether: { value: 5, unit: 'years' }, siblingOlderThan: { value: 50, unit: 'years' },
            declaredWithinAbroad: { value: 12, unit: 'months' }, lateInterestMonthly: { value: 0.002 }, latePenalty: { value: 0.1 },
        });
    });

    it.each(FR_YEARS)('France %s: the shares the law gives, and those it reserves, as exact fractions', year => {
        const shares = Object.fromEntries(Object.entries(fr(year).params.heirs).map(([key, { numerator, denominator }]) => [key, `${numerator}/${denominator}`]));
        expect(shares).toEqual({
            spouseWithChildren: '1/4', eachParent: '1/4', reservedOneChild: '1/2', reservedTwoChildren: '2/3', reservedMoreChildren: '3/4', reservedSpouse: '1/4',
        });
    });

    it('France 2026: what a family business, leased land and managed woods take off, and how long they are kept (CGI, art. 787 B to 793 bis)', () => {
        expect(fr('2026').params.reliefs).toMatchObject({
            business: { value: 0.75 }, businessTogether: { value: 2, unit: 'years' }, businessKept: { value: 6, unit: 'years' }, businessRun: { value: 3, unit: 'years' }, businessSignedWithin: { value: 6, unit: 'months' },
            businessGift: { value: 0.5 }, businessGiftBeforeAge: { value: 70, unit: 'years' },
            farmland: { value: 0.75 }, farmlandLimit: { value: 600_000 }, farmlandLongLimit: { value: 20_000_000 }, farmlandAbove: { value: 0.5 },
            farmlandKept: { value: 5, unit: 'years' }, farmlandKeptLonger: { value: 18, unit: 'years' }, farmlandLease: { value: 18, unit: 'years' },
            woodland: { numerator: 3, denominator: 4 }, woodlandManaged: { value: 30, unit: 'years' },
        });
        // Longer commitments and higher limits came with the budgets of 2025 and 2026: earlier years had other rules
        for (const year of ['2024', '2025']) expect(fr(year).params.reliefs).toBeUndefined();
    });

    it('France 2026: what a notaire takes for a gift of money or securities, taxes included', () => {
        expect(fr('2026').params.notary?.givenMoney.value.map(({ from, rate }) => [from, rate])).toEqual([[0, 0.02786], [6500, 0.01149], [17_000, 0.00767], [60_000, 0.00575]]);
    });

    it.each(FR_YEARS)('France %s: what heirs pay in parts, and the savings of a company they ask for', year => {
        expect(fr(year).params.afterDeath).toMatchObject({
            instalmentsWithin: { value: 1, unit: 'years' }, hardToSellShare: { value: 0.5 }, hardToSellWithin: { value: 3, unit: 'years' }, companySavingsWithin: { value: 6, unit: 'months' },
        });
    });

    it.each(UK_YEARS)('United Kingdom %s: what a child is given in an account of theirs, how long an ISA outlives its owner, and what is sold at a loss', year => {
        const { isa, estates, afterDeath } = uk(year).params;
        expect(isa).toMatchObject({ juniorAllowance: { value: 9000 }, keptAfterDeath: { value: 3, unit: 'years' } });
        expect(estates).toMatchObject({ reliefHeldFor: { value: 2, unit: 'years' }, letLandHeldFor: { value: 7, unit: 'years' } });
        expect(afterDeath).toMatchObject({ sharesLossWithin: { value: 12, unit: 'months' }, landLossWithin: { value: 3, unit: 'years' } });
    });

    it.each(UK_YEARS)('United Kingdom %s: the home band, the exempt gifts, the taper and the charity rate', year => {
        const { estates } = uk(year).params;
        expect(estates).toMatchObject({
            residenceBand: { value: 175_000 }, residenceTaperAbove: { value: 2_000_000 }, residenceTaperRate: { value: 0.5 },
            charityRate: { value: 0.36 }, charityShare: { value: 0.1 }, annualExemption: { value: 3000 }, annualCarryForward: { value: 1, unit: 'years' },
            smallGift: { value: 250 }, weddingChild: { value: 5000 }, weddingGrandchild: { value: 2500 }, weddingOther: { value: 1000 },
            spouseLegacy: { value: 322_000 }, payWithin: { value: 6, unit: 'months' }, reportWithin: { value: 12, unit: 'months' },
        });
        expect(estates.giftTaper.unit).toBe('years');
        expect(estates.giftTaper.value.map(({ from, rate }) => [from, rate])).toEqual([[0, 0.4], [3, 0.32], [4, 0.24], [5, 0.16], [6, 0.08], [7, 0]]);
    });

    it('United Kingdom: business and farm reliefs are capped from 6 April 2026 only, and AIM shares halved', () => {
        for (const year of ['2024-25', '2025-26']) {
            expect(uk(year).params.estates.fullReliefCap).toBeUndefined();
            expect(uk(year).params.estates.marketSharesRelief.value).toBe(1);
        }
        expect(uk('2026-27').params.estates).toMatchObject({ fullReliefCap: { value: 2_500_000 }, reliefAboveCap: { value: 0.5 }, marketSharesRelief: { value: 0.5 } });
    });

    it('United Kingdom: unused pensions join the estate from 6 April 2027', () => {
        for (const year of UK_YEARS) expect(uk(year).params.estates.pensionsCount).toMatchObject({ kind: 'period', start: '2027-04-06' });
    });

    it('refuses a period that ends before it starts', () => {
        const entry = clone(uk('2026-27'));
        entry.params.estates.pensionsCount.end = '2027-04-05';
        expect(RegistryEntrySchema.safeParse(entry).success).toBe(false);
        entry.params.estates.pensionsCount.end = '2028-04-05';
        expect(RegistryEntrySchema.safeParse(entry).success).toBe(true);
    });
});
