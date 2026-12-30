/**
 * Legal levers (Epic E55 — TGLA-364): which ones fit the user's figures, what they would save, and that every text
 * has the values it shows.
 */
import { describe, expect, it } from 'vitest';
import frTax from '../../../../locales/fr/tax.json';
import enTax from '../../../../locales/en/tax.json';
import { addYears, groupLevers, sortLevers, type LeverAccount, type LeverContext, type LeverHoldings, type LeverPosition, type TaxLever } from '../../../../src/services/tax/engine/levers';
import { emptyHouseholdYear, type HouseholdYear } from '../../../../src/services/tax/household/household';
import type { CalcStep, TaxReport } from '../../../../src/services/tax/engine/report';
import { buildFrLevers, frFlatTaxRate } from '../../../../src/services/tax/jurisdictions/fr/levers';
import { buildUkLevers } from '../../../../src/services/tax/jurisdictions/uk/levers';
import { resolveRegistryEntry } from '../../../../src/services/tax/registry/loadRegistry';

type Figures = Record<string, number>;

/** A report holding only what the levers read: summary and section figures, carried losses */
function report(jurisdiction: 'FR' | 'UK', taxYear: string, summary: Figures, sections: Record<string, Figures> = {}, steps: CalcStep[] = []): TaxReport {
    const figures = (values: Figures) => Object.entries(values).map(([key, amount]) => ({ key, amount }));
    return {
        jurisdiction,
        taxYear,
        currency: jurisdiction === 'FR' ? 'EUR' : 'GBP',
        sections: Object.entries(sections).map(([id, values]) => ({ id, figures: figures(values), lines: [], notes: [] })),
        forms: [],
        summary: { figures: figures(summary), steps },
        anomalies: [],
        carryforwards: [],
    } as unknown as TaxReport;
}

function context(base: TaxReport, overrides: Partial<LeverContext> = {}): LeverContext {
    const uk = base.jurisdiction === 'UK';
    return {
        report: base,
        profile: {},
        today: '2026-12-21',
        yearOpen: true,
        yearEnd: uk ? '2027-04-05' : '2026-12-31',
        positions: [],
        accounts: [],
        ...overrides,
    };
}

const position = (wrapper: string, value: number, unrealized: number, taxClass: LeverPosition['taxClass'] = 'securities'): LeverPosition =>
    ({ symbol: 'TEST', accountId: `acc-${wrapper}`, wrapper, taxClass, value, unrealized });
const account = (wrapper: string, overrides: Partial<LeverAccount> = {}): LeverAccount =>
    ({ id: `acc-${wrapper}`, wrapper, paidInThisYear: 0, paidInTotal: 0, ...overrides });
const byId = (levers: readonly TaxLever[], id: string): TaxLever | undefined => levers.find(lever => lever.id === id);

describe('sortLevers', () => {
    it('puts levers to act on first, then the largest saving, then keeps the catalogue order', () => {
        const sorted = sortLevers([
            { id: 'a', category: 'losses', status: 'info' },
            { id: 'b', category: 'losses', status: 'check' },
            { id: 'c', category: 'losses', status: 'act', saving: 10 },
            { id: 'd', category: 'losses', status: 'act', saving: 50 },
            { id: 'e', category: 'losses', status: 'info' },
        ]);
        expect(sorted.map(lever => lever.id)).toEqual(['d', 'c', 'b', 'a', 'e']);
    });

    it('moves a date by whole years, 29 February falling back to 28', () => {
        expect(addYears('2027-04-05', 4)).toBe('2031-04-05');
        expect(addYears('2024-02-29', 1)).toBe('2025-02-28');
    });
});

describe('buildFrLevers', () => {
    it('advises box 2OP when the progressive scale costs less than the flat tax', () => {
        const levers = buildFrLevers(context(report('FR', '2026', { frPfuTotal: 500, frBaremeTotal: 300 }, {}, [{ key: 'frRecommendation', params: { recommendation: 'BAREME' } }])));
        const lever = byId(levers, 'frScaleCheaper');
        expect(lever?.status).toBe('act');
        expect(lever?.saving).toBe(200);
        expect(byId(levers, 'frRegimeChoice')).toBeUndefined();
    });

    it('warns when box 2OP is ticked but the flat tax costs less', () => {
        const levers = buildFrLevers(context(report('FR', '2026', { frPfuTotal: 300, frBaremeTotal: 500 }, {}, [{ key: 'frRecommendation', params: { recommendation: 'PFU' } }]), { profile: { hasOpted2OP: true } }));
        expect(byId(levers, 'frFlatCheaper')?.saving).toBe(200);
    });

    it('follows the report when it calls the gap negligible or the other income unknown', () => {
        const neutral = [{ key: 'frRecommendation', params: { recommendation: 'NEUTRAL' } }];
        const levers = buildFrLevers(context(report('FR', '2026', { frPfuTotal: 111.21, frBaremeTotal: 102.19 }, {}, neutral)));
        expect(byId(levers, 'frScaleCheaper')).toBeUndefined();
        expect(byId(levers, 'frRegimeChoice')?.status).toBe('info');
    });

    it('proposes selling losing securities while the year is open, up to the taxable gain', () => {
        const entry = resolveRegistryEntry('FR', '2026');
        if (!entry || entry.entry.countryCode !== 'FR') throw new Error('No French rules for 2026');
        const flatRate = frFlatTaxRate(entry.entry.params);
        const base = report('FR', '2026', {}, { securities: { net: 1000 } });
        const positions = [position('CTO', 2000, -400), position('PEA', 3000, -900)];

        const open = byId(buildFrLevers(context(base, { positions })), 'frHarvestLosses');
        expect(open?.status).toBe('act');
        // The PEA loss does not count: only taxable accounts reduce the gain
        expect(open?.params?.harvestable).toBe(400);
        expect(open?.saving).toBeCloseTo(400 * flatRate, 2);

        const closed = byId(buildFrLevers(context(base, { positions, yearOpen: false })), 'frHarvestLosses');
        expect(closed?.status).toBe('info');
        expect(closed?.saving).toBeUndefined();
    });

    it('lists the rental, furniture and estate levers for everyone', () => {
        const levers = buildFrLevers(context(report('FR', '2026', {})));
        for (const id of ['frRentalRegime', 'frPropertyDeficit', 'frLmnpFurniture', 'frLmnpResale', 'frGiftPurge', 'frLifeInsuranceEstate']) {
            expect(byId(levers, id), id).toBeDefined();
        }
        expect(byId(levers, 'frLmnpFurniture')?.simulator).toBe('rental');
    });
});

describe('buildUkLevers', () => {
    it('shows the ISA allowance left when taxable holdings could move into it', () => {
        const levers = buildUkLevers(context(report('UK', '2026-27', {}), {
            positions: [position('GIA', 5000, 300)],
            accounts: [account('ISA', { paidInThisYear: 5000 })],
        }));
        const lever = byId(levers, 'ukIsaAllowance');
        expect(lever?.status).toBe('act');
        expect(lever?.params?.room).toBe(15000);
        expect(byId(levers, 'ukBedAndIsa')?.params?.room).toBe(5000);
    });

    it('uses the rest of the annual exempt amount with latent gains, at the CGT rate of the band', () => {
        const levers = buildUkLevers(context(report('UK', '2026-27', { ukAnnualExemptUsed: 1000 }), {
            profile: { otherTaxableIncome: 40000 },
            positions: [position('GIA', 4000, 500), position('ISA', 4000, 2000)],
        }));
        const lever = byId(levers, 'ukUseAnnualExempt');
        expect(lever?.status).toBe('act');
        expect(lever?.params?.realisable).toBe(500);
        expect(lever?.saving).toBeCloseTo(500 * Number(lever?.params?.rate), 2);
    });

    it('puts no figure on a saving that depends on the tax band while the income of the year is unknown', () => {
        const base = { ...report('UK', '2026-27', { ukTaxableGains: 1000, ukDividendTax: 50 }), anomalies: [{ key: 'earnedIncomeMissing', severity: 'warning', transactionIds: [] }] } as TaxReport;
        const levers = buildUkLevers(context(base, { positions: [position('GIA', 4000, 500), position('GIA', 4000, -2000)] }));
        for (const id of ['ukUseAnnualExempt', 'ukHarvestLosses']) expect(byId(levers, id)).toMatchObject({ status: 'act', saving: undefined });
        expect(byId(levers, 'ukIncomeAllowances')).toMatchObject({ status: 'check', saving: undefined });
    });

    it('points to pension contributions when income is in the personal allowance taper', () => {
        const levers = buildUkLevers(context(report('UK', '2026-27', {}), { profile: { otherTaxableIncome: 110000 } }));
        const lever = byId(levers, 'ukPensionTaper');
        expect(lever?.status).toBe('act');
        expect(Number(lever?.saving)).toBeGreaterThan(0);
        expect(byId(levers, 'ukPensionRelief')).toBeUndefined();
    });

    it('gives the deadline to report a loss of the year', () => {
        const levers = buildUkLevers(context(report('UK', '2026-27', { ukNetGains: -800 })));
        const lever = byId(levers, 'ukReportLosses');
        expect(lever?.status).toBe('check');
        expect(lever?.params?.date).toBe('2031-04-05');
    });
});

describe('levers of a student and of a couple (TGLA-383)', () => {
    const student = (overrides: Partial<HouseholdYear> = {}, more: Partial<LeverContext> = {}): TaxLever[] => buildFrLevers(context(report('FR', '2026', {}), {
        household: { ...emptyHouseholdYear(), studying: true, birthDate: '2006-05-01', ...overrides }, ...more,
    }));

    it('reminds a student of the exemption and of filing even without income', () => {
        const levers = student();
        expect(byId(levers, 'frStudentExemption')).toMatchObject({ status: 'check' });
        expect(byId(levers, 'frFileWithoutIncome')).toMatchObject({ status: 'check' });
        expect(byId(buildFrLevers(context(report('FR', '2026', {}))), 'frStudentExemption')?.status).toBe('info');
    });

    it('counts a partner who studies on the return they share, not on two separate ones (TGLA-389)', () => {
        const exemption = (overrides: Partial<HouseholdYear>): string | undefined => byId(student({ studying: false, partnerStudying: true, ...overrides }), 'frStudentExemption')?.status;
        expect(exemption({ status: 'married' })).toBe('check');
        expect(exemption({ status: 'married', unionDate: '2026-05-02', separateReturns: true })).toBe('info');
        expect(exemption({ cohabiting: true })).toBe('info');
    });

    it('does not tell someone taxed on their income to file without income', () => {
        const levers = student({}, { profile: { otherTaxableIncome: 30_000, fiscalShares: 1 } });
        expect(byId(levers, 'frFileWithoutIncome')?.status).toBe('info');
        expect(byId(levers, 'frStudentExemption')?.status).toBe('check');
    });

    it('points to the plans whose clock is worth starting early', () => {
        expect(byId(student(), 'frOpenPea')?.status).toBe('check');
        expect(byId(student(), 'frPeac')?.status).toBe('check');
        // 21 already
        expect(byId(student({ birthDate: '2004-05-01' }), 'frPeac')?.status).toBe('info');
    });

    it('offers the LEP to a student who files alone, never to one attached to their parents', () => {
        expect(byId(student(), 'frLep')?.status).toBe('check');
        expect(byId(student({ filing: 'attached' }), 'frLep')?.status).toBe('info');
    });

    it('says that a PER is of little use while no tax is due', () => {
        expect(byId(student(), 'frPerNoTax')).toBeDefined();
        expect(byId(buildFrLevers(context(report('FR', '2026', {}), { profile: { otherTaxableIncome: 40000 } })), 'frPerNoTax')).toBeUndefined();
    });

    it('does not take an unknown income for a zero rate', () => {
        const unknown = { ...report('FR', '2026', {}), anomalies: [{ key: 'earnedIncomeMissing', severity: 'warning' }] } as unknown as TaxReport;
        const levers = buildFrLevers(context(unknown, { household: { ...emptyHouseholdYear(), studying: true } }));
        expect(byId(levers, 'frZeroBand')?.status).toBe('info');
        expect(byId(levers, 'frPerNoTax')).toBeUndefined();
    });

    it('suggests the Marriage Allowance to a British couple and a refund to a student', () => {
        const of = (household: Partial<HouseholdYear>): TaxLever[] => buildUkLevers(context(report('UK', '2026-27', {}), { profile: { otherTaxableIncome: 9000 }, household: { ...emptyHouseholdYear(), ...household } }));
        expect(byId(of({ status: 'married' }), 'ukMarriageAllowance')).toMatchObject({ status: 'check', saving: 252 });
        expect(byId(of({}), 'ukMarriageAllowance')).toMatchObject({ status: 'info' });
        expect(byId(of({ studying: true }), 'ukRefund')?.status).toBe('check');
    });
});

describe('the estate of the household (TGLA-435)', () => {
    const saves = (id: string, saving: number, over: object = {}): object => ({ id, topic: 'gifts', tax: { before: 36_000, after: 36_000 - saving, saving }, legalRef: '', officialUrl: '', ...over });
    const fr = (estate?: object): TaxLever | undefined => byId(buildFrLevers(context(report('FR', '2026', {}), { estate } as Partial<LeverContext>)), 'frEstatePlan');
    const uk = (estate?: object, over: Partial<LeverContext> = {}): TaxLever[] => buildUkLevers(context(report('UK', '2026-27', {}), { ...over, estate } as Partial<LeverContext>));

    it('gives the tax and the most one choice can save, and where to see it', () => {
        const estate = { tax: 36_000, savings: [saves('allowance', 20_000), saves('inventory', 500)] };
        for (const lever of [fr(estate), byId(uk(estate), 'ukEstatePlan')]) {
            expect(lever).toMatchObject({ status: 'check', category: 'estate', params: { tax: 36_000, saving: 20_000 }, page: '/tax/estate?step=savings' });
            // It is not the tax of the year: it is never added to what the return saves
            expect(lever).not.toHaveProperty('saving');
        }
    });

    it('promises nothing from a law that is not in force', () => {
        const later = (period: object): object => ({ tax: 36_000, savings: [saves('reducedGift', 30_000, { period: { end: '2027-12-31', ...period } }), saves('allowance', 20_000)] });
        expect(fr(later({ start: '2026-01-01', pending: true }))?.params?.saving).toBe(20_000);
        expect(fr(later({ start: '2027-01-01' }))?.params?.saving).toBe(20_000);
        expect(fr(later({ start: '2026-01-01' }))?.params?.saving).toBe(30_000);
    });

    it('says when nothing would be due, and gives the rules when it does not know', () => {
        for (const lever of [fr({ tax: 0, savings: [] }), byId(uk({ tax: 0, savings: [] }), 'ukEstatePlan')]) expect(lever).toMatchObject({ status: 'info', detailKey: 'none' });
        for (const lever of [fr(), byId(uk(), 'ukEstatePlan')]) {
            expect(lever?.status).toBe('info');
            expect(lever?.detailKey).toBeUndefined();
        }
    });

    it('reminds of the yearly gifts before the British tax year ends, when some tax would be due', () => {
        const estate = { tax: 36_000, savings: [saves('annual', 2_400, { given: [{ personId: 'kid', amount: 6_000 }] })] };
        expect(byId(uk(estate), 'ukAnnualGifts')).toMatchObject({ status: 'check', when: { kind: 'before', date: '2027-04-05' }, params: { yearly: 3_000, amount: 6_000, saving: 2_400 } });
        for (const levers of [uk(), uk({ tax: 0, savings: [] })]) {
            expect(byId(levers, 'ukAnnualGifts')?.status).toBe('info');
            expect(byId(levers, 'ukAnnualGifts')).not.toHaveProperty('when');
        }
    });
});

describe('lever texts', () => {
    // Several situations, so that every lever and every variant of it is produced at least once
    const fr = [
        context(report('FR', '2026', { frPfuTotal: 500, frBaremeTotal: 300 }, { securities: { net: 1000 }, crypto: { net: 200, cessionsTotal: 100 }, income: { withholdingTax: 30 } }, [{ key: 'frRecommendation', params: { recommendation: 'BAREME' } }]), {
            profile: { familyStatus: 'married', fiscalShares: 2, otherTaxableIncome: 90000 },
            positions: [position('CTO', 2000, -400), position('', 500, -50, 'crypto')],
            accounts: [account('PEA', { openedAt: '2024-03-01', paidInTotal: 10000 }), account('ASSURANCE_VIE', { openedAt: '2022-01-10' })],
        }),
        context(report('FR', '2026', { frPfuTotal: 300, frBaremeTotal: 500 }, {}, [{ key: 'frRecommendation', params: { recommendation: 'PFU' } }]), {
            profile: { hasOpted2OP: true },
            accounts: [account('PEA', { openedAt: '2015-03-01' }), account('ASSURANCE_VIE', { openedAt: '2010-01-10' }), account('PER', { openedAt: '2020-01-10' })],
        }),
        context(report('FR', '2026', {}), { positions: [position('CTO', 1000, 10)] }),
        context(report('FR', '2026', {}), { household: { status: 'single', filing: 'own', birthDate: '1950-05-05', dependants: [] } }),
    ];
    const uk = [
        context(report('UK', '2026-27', { ukAnnualExemptUsed: 1000, ukTaxableGains: 500, ukNetGains: 500 }), {
            profile: { otherTaxableIncome: 110000 },
            positions: [position('GIA', 5000, 500), position('GIA', 2000, -300)],
        }),
        context(report('UK', '2026-27', { ukNetGains: -800 }), { profile: { otherTaxableIncome: 30000 } }),
        context(report('UK', '2026-27', { ukAnnualExemptUsed: 3000 }), { today: '2027-03-01', profile: { otherTaxableIncome: 9000 }, positions: [position('GIA', 5000, 500)] }),
    ];
    const levers = [...fr.flatMap(buildFrLevers), ...uk.flatMap(buildUkLevers)];
    const locales = { fr: frTax.levers as Record<string, Record<string, string>>, en: enTax.levers as Record<string, Record<string, string>> };

    it('produces every lever that has texts, so each text is checked below', () => {
        expect([...new Set(levers.map(lever => lever.id))].sort()).toEqual(Object.keys(locales.fr).sort());
    });

    it('has a title, a text and steps in both languages for every lever', () => {
        for (const id of new Set(levers.map(lever => lever.id))) {
            for (const [language, texts] of Object.entries(locales)) {
                expect(texts[id]?.title, `${language} ${id}.title`).toBeTruthy();
                expect(texts[id]?.text, `${language} ${id}.text`).toBeTruthy();
                expect(texts[id]?.how, `${language} ${id}.how`).toBeTruthy();
            }
        }
    });

    it('fills every value a text shows from the lever', () => {
        for (const lever of levers) {
            for (const [language, texts] of Object.entries(locales)) {
                for (const [field, text] of Object.entries(texts[lever.id] ?? {})) {
                    for (const [, name] of text.matchAll(/{{(\w+)}}/g)) {
                        expect(lever.params ?? {}, `${language} ${lever.id}.${field} shows {{${name}}}`).toHaveProperty(name);
                    }
                }
            }
        }
    });
});

describe('lever groups (TGLA-364)', () => {
    const none: LeverHoldings = { taxClasses: [], propertyTypes: [], wrappers: [], earnedIncome: false };

    it('sorts the catalogue into this year, what is held, what is in place and what is left to discover', () => {
        const levers = buildFrLevers(context(report('FR', '2026', {}), {
            profile: { fiscalShares: 1, otherTaxableIncome: 60000 },
            positions: [position('CTO', 5000, 300)],
            accounts: [account('PEA', { openedAt: '2016-01-04' })],
        }));
        const groups = groupLevers(levers, { ...none, taxClasses: ['securities'], wrappers: ['PEA', 'CTO'], earnedIncome: true });
        const ids = (group: keyof typeof groups): string[] => groups[group].map(lever => lever.id);
        expect(ids('inPlace')).toContain('frPeaMature');
        expect(ids('holdings')).toEqual(expect.arrayContaining(['frRegimeChoice', 'frHarvestLosses', 'frGiftPurge']));
        expect(ids('discover')).toEqual(expect.arrayContaining(['frRentalRegime', 'frMetalsRegime', 'frCryptoThreshold', 'frWealthTaxThreshold']));
        // A lever to act on or check stays at the top, whatever it concerns
        expect(ids('personal')).toEqual(levers.filter(lever => lever.status !== 'info').map(lever => lever.id));
        // Every lever is in exactly one group
        expect(Object.values(groups).flat()).toHaveLength(levers.length);
    });

    it('moves the property levers up once a let property is held', () => {
        const levers = buildFrLevers(context(report('FR', '2026', {})));
        const groups = groupLevers(levers, { ...none, propertyTypes: ['rental'] });
        expect(groups.holdings.map(lever => lever.id)).toEqual(['frRentalRegime', 'frPropertyDeficit', 'frLmnpFurniture', 'frLmnpResale']);
    });

    it('asks to open a PER when there is none, and keeps an existing one with what is in place', () => {
        const high = { profile: { fiscalShares: 1, otherTaxableIncome: 90000 } };
        const without = buildFrLevers(context(report('FR', '2026', {}), high));
        expect(byId(without, 'frOpenPer')).toMatchObject({ status: 'check', inPlace: false });
        expect(byId(without, 'frPerDeduction')).toBeUndefined();
        const withPer = buildFrLevers(context(report('FR', '2026', {}), { ...high, accounts: [account('PER', { openedAt: '2021-05-01' })] }));
        expect(byId(withPer, 'frPerDeduction')).toMatchObject({ status: 'check', inPlace: true });
        const low = buildFrLevers(context(report('FR', '2026', {}), { profile: { fiscalShares: 1, otherTaxableIncome: 0 }, accounts: [account('PER')] }));
        expect(groupLevers(low, none).inPlace.map(lever => lever.id)).toContain('frPerDeduction');
    });

    it('no longer advises a PER once the law gives no deduction for it', () => {
        const older = { status: 'single', filing: 'own', birthDate: '1950-05-05', dependants: [] } as HouseholdYear;
        const levers = buildFrLevers(context(report('FR', '2026', {}), { profile: { fiscalShares: 1, otherTaxableIncome: 90_000 }, household: older }));
        expect(byId(levers, 'frPerAge')).toMatchObject({ status: 'info', params: { age: 70 } });
        expect([byId(levers, 'frOpenPer'), byId(levers, 'frPerDeduction')]).toEqual([undefined, undefined]);
        expect(byId(buildFrLevers(context(report('FR', '2025', {}), { profile: { fiscalShares: 1, otherTaxableIncome: 90_000 }, household: older })), 'frPerAge')).toBeUndefined();
    });

    it('marks the British wrappers already used', () => {
        const levers = buildUkLevers(context(report('UK', '2026-27', {}), { profile: { otherTaxableIncome: 40000 }, accounts: [account('SIPP'), account('LISA')] }));
        expect(byId(levers, 'ukPensionRelief')).toMatchObject({ inPlace: true });
        expect(byId(levers, 'ukLifetimeIsa')).toMatchObject({ inPlace: true });
    });
});
