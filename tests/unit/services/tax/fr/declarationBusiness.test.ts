/** Self-employed people, veterans and overseas investments on the French return (Epic E63 — TGLA-414 to 418). */
import { describe, expect, it } from 'vitest';
import type { Declaration } from '../../../../../src/services/tax/declaration/declaration';
import { frDeclaration } from '../../../../../src/services/tax/jurisdictions/fr/declaration';
import { business, declarationContext, document, rental, returnsOf, salary, type ContextInput } from '../../../helpers/declarationContext';

const build = (input: ContextInput = {}): Declaration => frDeclaration.build(declarationContext(input));
const boxes = (declaration: Declaration): Record<string, number | string> =>
    Object.fromEntries(declaration.forms.flatMap(form => form.boxes.map(box => [box.boxId, box.kind === 'text' ? 'X' : box.amount])));
const choice = (declaration: Declaration, id: string) => declaration.choices.find(item => item.id === id);
const check = (declaration: Declaration, key: string) => declaration.checks.find(item => item.key === key);
const taxLine = (declaration: Declaration, key: string): number | undefined => declaration.tax.lines.find(item => item.key === key)?.amount;
const totals = (declaration: Declaration, id: string): Record<string, number | undefined> => Object.fromEntries(choice(declaration, id)!.options.map(({ value, total }) => [value, total]));

describe('a micro-business on the return', () => {
    it('fills its box, corrected in the business, and makes the return complete without a salary', () => {
        const declaration = build({ businesses: [business({ amounts: { liberal: 20_000 } })], answers: { amounts: { micro_liberal_receipts: 5 }, keepApp: [], choices: {} } });
        expect(boxes(declaration)).toMatchObject({ '5HQ': 20_000 });
        expect(declaration.amounts.find(({ concept }) => concept === 'micro_liberal_receipts')).toMatchObject({ amount: 20_000, derived: 'business', formId: '2042-C-PRO', step: 'income' });
        expect(declaration.complete).toBe(true);
        expect(check(declaration, 'incomeMissing')).toBeUndefined();
        expect(taxLine(declaration, 'netIncome')).toBe(13_200);
    });

    it('lets a box be typed while there is no business', () => {
        const declaration = build({ income: [salary(20_000)], answers: { amounts: { micro_services_receipts: 4_000 }, keepApp: [], choices: {} } });
        expect(boxes(declaration)).toMatchObject({ '5KP': 4_000 });
        expect(taxLine(declaration, 'netIncome')).toBe(20_000);
    });

    it('compares the tax paid on receipts with the scale, what was already paid included', () => {
        const input: ContextInput = { income: [salary(30_000)], businesses: [business({ flags: ['flatTax'], amounts: { liberal: 20_000 } })] };
        const declaration = build(input);
        expect(boxes(declaration)).toMatchObject({ '5TE': 20_000 });
        // 3 468 € is the official simulator's figure; 2,2 % of the receipts was paid with the contributions
        expect(declaration.tax.total).toBe(3_468);
        expect(choice(declaration, 'flatTax')).toMatchObject({ chosen: 'flat', best: 'flat', advisory: true, settledIn: 'income' });
        expect(totals(declaration, 'flatTax').flat).toBe(3_908);
        const scale = build({ ...input, businesses: [business({ amounts: { liberal: 20_000 } })] });
        expect(totals(scale, 'flatTax')).toEqual(totals(declaration, 'flatTax'));
        expect(scale.tax.total).toBe(totals(declaration, 'flatTax').scale);
        expect(check(declaration, 'flatTaxPaid')).toMatchObject({ params: { amount: 440 } });
    });

    it('says who may choose that tax, and checks it on the notice of two years before', () => {
        const input: ContextInput = { businesses: [business({ flags: ['flatTax'], amounts: { liberal: 20_000 } })] };
        expect(check(build(input), 'flatTaxRight')).toMatchObject({ tone: 'info', params: { year: '2023', limit: 28_797 } });
        const notice = (referenceIncome: number) => document({ kind: 'fr_assessment', taxYear: '2023', facts: { referenceIncome } });
        expect(check(build({ ...input, noticeTwoYearsBefore: notice(40_000) }), 'flatTaxNotAllowed')).toMatchObject({ tone: 'warning', params: { income: 40_000, limit: 28_797 } });
        const allowed = build({ ...input, noticeTwoYearsBefore: notice(10_000) });
        expect([check(allowed, 'flatTaxRight'), check(allowed, 'flatTaxNotAllowed')]).toEqual([undefined, undefined]);
        // Not open to them: nothing to compare
        expect(choice(build({ businesses: [business({ amounts: { liberal: 20_000 } })], noticeTwoYearsBefore: notice(40_000) }), 'flatTax')).toBeUndefined();
    });

    it('warns above the limit, with the years before', () => {
        const over = business({ amounts: { liberal: 80_000 } });
        expect(check(build({ businesses: [over] }), 'microOver')).toMatchObject({ params: { limit: 77_700, year: '2026' } });
        expect(check(build({ businesses: [over], earlierBusinesses: [{ ...over, taxYear: '2024' }] }), 'microOverTwice')).toMatchObject({ tone: 'warning' });
    });

    it("puts an attached student's receipts in the column of their parents' dependants", () => {
        const household = { studying: true, birthDate: '2003-03-03', filing: 'attached' } as const;
        const declaration = build({ household, businesses: [business({ amounts: { services: 6_000 } })] });
        expect(boxes(declaration)).toMatchObject({ '5MP': 6_000 });
        expect(boxes(declaration)).not.toHaveProperty('5KP');
        expect(choice(declaration, 'flatTax')).toBeUndefined();
    });

    it("puts an attached student's furnished letting in that column too, and counts it with the parents", () => {
        const attached = { studying: true, birthDate: '2003-03-03', filing: 'attached' } as const;
        const rentals = [rental({ kind: 'longTerm', amounts: { rents: 6_000 } })];
        expect(boxes(build({ household: attached, rentals, answers: { amounts: {}, keepApp: [], choices: { furnished: 'micro' } } }))).toMatchObject({ '5PI': 6_000 });
        const real = boxes(build({ household: attached, rentals, answers: { amounts: {}, keepApp: [], choices: { furnished: 'real' } } }));
        expect(real).toMatchObject({ '5PA': 6_000 });
        expect(real).not.toHaveProperty('5NA');
        const parents = { taxableIncome: 60_000, shares: 2, couple: true };
        const compare = (rents: number): number => totals(build({ household: { studying: true, birthDate: '2003-03-03', parents }, rentals: [rental({ kind: 'longTerm', amounts: { rents } })], answers: { amounts: {}, keepApp: [], choices: { furnished: 'micro' } } }), 'filing').attached!;
        expect(compare(12_000)).toBeGreaterThan(compare(8_000));
    });

    it('gives the furnished letting of a child in charge their own column', () => {
        const child = { id: 'child-1', name: 'Léa', relation: 'child', birthDate: '2008-01-01' } as const;
        const household = { dependants: [{ memberId: 'child-1', care: 'full' as const }] };
        const answers = { amounts: {}, keepApp: [], choices: { furnished: 'micro' } };
        const theirs = build({ household, householdMembers: [child], income: [salary(40_000)], rentals: [rental({ kind: 'longTerm', holderId: 'child-1', amounts: { rents: 6_000 } })], answers });
        const mine = build({ household, householdMembers: [child], income: [salary(40_000)], rentals: [rental({ kind: 'longTerm', amounts: { rents: 6_000 } })], answers });
        expect(boxes(theirs)).toMatchObject({ '5PI': 6_000 });
        expect(theirs.tax.total).toBe(mine.tax.total);
        // Nothing to offer to someone without a child
        expect(build({ income: [salary(40_000)] }).fields.some(({ boxId }) => boxId === '5PI')).toBe(false);
    });

    it("counts the student's profit when comparing with the parents' return", () => {
        const parents = { taxableIncome: 60_000, shares: 2, couple: true };
        const compare = (services: number): number => {
            const declaration = build({ household: { studying: true, birthDate: '2003-03-03', parents }, businesses: [business({ amounts: { services } })] });
            return totals(declaration, 'filing').attached!;
        };
        // Half of the 4 000 € more is taxed at 30 %, the saving of the half share being at its limit
        expect(compare(24_000) - compare(20_000)).toBe(600);
    });

    it('gives a child in charge their own column', () => {
        const child = { id: 'child-1', name: 'Léa', relation: 'child', birthDate: '2008-01-01' } as const;
        const declaration = build({ household: { dependants: [{ memberId: 'child-1', care: 'full' }] }, householdMembers: [child], income: [salary(40_000)], businesses: [business({ holderId: 'child-1', amounts: { liberal: 2_000 } })] });
        expect(boxes(declaration)).toMatchObject({ '5JQ': 2_000, F: 1 });
        expect(declaration.amounts.find(({ boxId }) => boxId === '5JQ')).toMatchObject({ memberId: 'child-1' });
    });
});

describe('a business with accounts on the return', () => {
    it('compares its result with the micro regime when that is open', () => {
        const declaration = build({ income: [salary(20_000)], businesses: [business({ kind: 'liberal', amounts: { turnover: 30_000, premises: 3_000 } })] });
        expect(boxes(declaration)).toMatchObject({ '5QC': 27_000 });
        expect(choice(declaration, 'microRegime')).toMatchObject({ chosen: 'real', best: 'micro', advisory: true, settledIn: 'income' });
        expect(check(declaration, 'realAccounts')).toMatchObject({ tone: 'info' });
        expect(choice(build({ businesses: [business({ kind: 'liberal', amounts: { turnover: 90_000 } })] }), 'microRegime')).toBeUndefined();
    });

    it('takes a loss off the salary, and keeps for later what is left', () => {
        const loss = (goods: number): Declaration => build({ income: [salary(20_000)], businesses: [business({ kind: 'commercial', amounts: { goods } })] });
        expect(taxLine(loss(5_000), 'netIncome')).toBe(13_000);
        expect(check(loss(5_000), 'globalDeficit')).toBeUndefined();
        expect(check(loss(30_000), 'globalDeficit')).toMatchObject({ params: { amount: 12_000 } });
    });

    it('says that losses of several years have a box each', () => {
        expect(check(build({ businesses: [business({ kind: 'commercial', amounts: { sales: 9_000, earlierLosses: 1_000 } })] }), 'earlierLossYears')).toMatchObject({ tone: 'info' });
    });
});

describe('investments overseas', () => {
    const invested = (amounts: Record<string, number>, income = 60_000): Declaration => build({ income: [salary(income)], answers: { amounts, keepApp: [], choices: {} } });
    it('takes the amounts of the certificate off the tax, on the form 2042-IOM', () => {
        const declaration = invested({ overseas_leased_56: 3_000 });
        expect(declaration.forms.find(({ formId }) => formId === '2042-IOM')?.boxes).toMatchObject([{ boxId: 'HLS', amount: 3_000 }]);
        expect(taxLine(declaration, 'overseasInvestment')).toBe(-3_000);
    });
    it('ticks the limits by income when they save more, and says what is left for later', () => {
        const declaration = invested({ overseas_leased_66: 150_000 }, 1_500_000);
        expect(choice(declaration, 'overseas')).toMatchObject({ best: 'share', chosen: 'share' });
        expect(boxes(declaration)).toMatchObject({ HQA: 'X' });
        const small = invested({ overseas_own_business: 20_000 });
        expect(choice(small, 'overseas')).toBeUndefined();
        expect(boxes(small)).not.toHaveProperty('HQA');
        expect(check(small, 'overseasCarried')?.params?.amount).toBeGreaterThan(5_000);
    });
});

describe('veterans and war widows', () => {
    const old = '1945-06-01';
    it('ticks the box of someone alone, or of a couple', () => {
        expect(boxes(build({ household: { birthDate: old, veteran: true } }))).toMatchObject({ W: 'X' });
        expect(build({ household: { birthDate: old, veteran: true } }).shares).toBe(1.5);
        const partner = { id: 'partner', name: 'Ana', relation: 'partner', birthDate: old } as const;
        const couple = build({ household: { status: 'married', partnerVeteran: true }, householdMembers: [partner] });
        expect(boxes(couple)).toMatchObject({ S: 'X' });
        expect(couple.shares).toBe(2.5);
        expect(boxes(build({ household: { status: 'widowed', birthDate: old, warWidow: true } }))).toMatchObject({ 'G (A)': 'X' });
    });
    it('explains why there is nothing yet before that age', () => {
        const declaration = build({ household: { birthDate: '1960-01-01', veteran: true } });
        expect(boxes(declaration)).not.toHaveProperty('W');
        expect(check(declaration, 'veteranAge')).toBeDefined();
    });
    it("moves with the partner's own return", () => {
        const partner = { id: 'partner', name: 'Ana', relation: 'partner', birthDate: old } as const;
        const returns = returnsOf({ household: { status: 'married', unionDate: '2025-05-05', separateReturns: true, partnerVeteran: true }, householdMembers: [partner] });
        expect(returns.map(({ context }) => 'W' in boxes(frDeclaration.build(context)))).toEqual([false, true]);
    });
});
