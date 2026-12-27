/** The French return prepared from every source, and the cheapest way to file it (Epic E58 — TGLA-380, 382, 383). */
import { describe, expect, it } from 'vitest';
import type { Declaration } from '../../../../../src/services/tax/declaration/declaration';
import { frDeclaration } from '../../../../../src/services/tax/jurisdictions/fr/declaration';
import { declarationContext, document, line, rental, returnsOf, report, salary, type ContextInput } from '../../../helpers/declarationContext';

const build = (input: ContextInput = {}): Declaration => frDeclaration.build(declarationContext(input));
const amountOf = (declaration: Declaration, concept: string) => declaration.amounts.find(amount => amount.concept === concept);
const boxes = (declaration: Declaration): Record<string, number | string> =>
    Object.fromEntries(declaration.forms.flatMap(form => form.boxes.map(box => [box.boxId, box.kind === 'text' ? 'X' : box.amount])));
const choice = (declaration: Declaration, id: string) => declaration.choices.find(item => item.id === id);
const taxLine = (declaration: Declaration, key: string): number | undefined => declaration.tax.lines.find(item => item.key === key)?.amount;

describe('a student', () => {
    const student = { status: 'single', filing: 'own', studying: true, birthDate: '2003-03-03' } as const;

    it('declares only what exceeds the exemption, and explains the difference with the pre-filled return', () => {
        const declaration = build({ household: student, income: [salary(9_000, { nature: 'student_job' })], documents: [document({ kind: 'fr_prefilled', amounts: { salaries: 9_000 } })] });
        expect(boxes(declaration)).toMatchObject({ '1AJ': 3_595, C: 'X' });
        expect(declaration.checks).toContainEqual(expect.objectContaining({ key: 'studentExemption', params: { declared: 3_595, exempt: 5_405, gross: 9_000 } }));
        expect(declaration.checks.some(check => check.key === 'prefilledDiffers')).toBe(false);
        expect(declaration.duty).toEqual({ status: 'choiceStudent', attachable: true });
        expect(declaration.tax.balance).toBe(0);
    });

    it('gets back the tax withheld', () => {
        expect(build({ household: student, income: [salary(9_000, { nature: 'student_job', taxWithheld: 120 })] }).tax).toMatchObject({ total: 0, balance: -120 });
    });

    it('explains being attached without figures, then compares it once the parents are known', () => {
        const income = [salary(9_000, { nature: 'student_job' })];
        expect(choice(build({ household: student, income }), 'filing')).toMatchObject({ advisory: true, chosen: 'own', saving: 0, options: [{ value: 'own' }, { value: 'support' }, { value: 'attached' }] });
        // At 30 %, a pension of 6 855 € beats half a share, capped at 1 807 €
        const known = choice(build({ household: { ...student, parents: { taxableIncome: 90_000, shares: 2, couple: true } }, income }), 'filing')!;
        expect(known.best).toBe('support');
        const total = Object.fromEntries(known.options.map(option => [option.value, option.total!]));
        expect(total.own - total.support).toBeGreaterThan(2_000);
        expect(total.own - total.attached).toBeLessThanOrEqual(1_807);
        expect(known.saving).toBe(total.own - total.support);
    });

    it('never offers to be attached past the age', () => {
        expect(choice(build({ household: { ...student, birthDate: '1998-01-01' }, income: [salary(20_000)] }), 'filing')).toBeUndefined();
    });

    it('gives an attached student the boxes for their parents', () => {
        const declaration = build({ household: { ...student, filing: 'attached' }, income: [salary(9_000, { nature: 'student_job' })] });
        expect(boxes(declaration)).toMatchObject({ '1CJ': 3_595 });
        expect(boxes(declaration)).not.toHaveProperty('1AJ');
    });
});

describe('investments', () => {
    const lines = [line('dividends_with_allowance', 1_000), line('other_investment_income', 200), line('securities_net', 3_000), line('securities_net', -500, 'abroad-account')];

    it('fills the boxes, and what French banks already took as an estimate', () => {
        const declaration = build({ income: [salary(30_000)], lines });
        expect(boxes(declaration)).toMatchObject({ '1AJ': 30_000, '2DC': 1_000, '2TR': 200, '3VG': 2_500, '2BH': 1_200, '2CK': 154 });
        expect(amountOf(declaration, 'advance_flat_tax_paid')).toMatchObject({ source: 'estimate' });
        expect(amountOf(declaration, 'securities_net_gain')).toMatchObject({ source: 'app' });
    });

    it('takes losses of earlier years off the gain, and a net loss in 3VH', () => {
        const figures = [{ key: 'lossesBroughtForward', amount: 1_000 }];
        const carried = report('FR', '2025');
        carried.sections = [{ id: 'securities', figures, lines: [line('securities_net', 2_500)], notes: [] }];
        expect(boxes(build({ income: [salary(30_000)], report: carried }))['3VG']).toBe(1_500);
        expect(boxes(build({ income: [salary(30_000)], lines: [line('securities_net', -500)] }))['3VH']).toBe(500);
    });

    it("uses a bank's statement for that bank, and reports the gap", () => {
        const declaration = build({ income: [salary(30_000)], lines, documents: [document({ issuer: 'Courtier Paris', instituteId: 'broker', amounts: { dividends_with_allowance: 1_050, advance_flat_tax_paid: 160 } })] });
        expect(amountOf(declaration, 'dividends_with_allowance')).toMatchObject({ amount: 1_050, app: 1_000, source: 'document' });
        expect(boxes(declaration)['2CK']).toBe(160);
        expect(declaration.checks).toContainEqual(expect.objectContaining({ key: 'documentDiffers', params: expect.objectContaining({ box: '2DC', app: 1_000, amount: 1_050 }) }));
        expect(declaration.documents).toContainEqual({ kind: 'fr_ifu', instituteId: 'broker', name: 'Courtier Paris', received: true });
    });

    it('ticks the progressive scale when it costs less, and not otherwise', () => {
        const low = build({ income: [salary(10_000)], lines });
        expect(choice(low, 'investments')).toMatchObject({ best: 'scale', chosen: 'scale' });
        expect(boxes(low)['2OP']).toBe('X');
        const high = build({ income: [salary(120_000)], lines });
        expect(choice(high, 'investments')).toMatchObject({ best: 'flat', chosen: 'flat' });
        expect(boxes(high)).not.toHaveProperty('2OP');
    });

    it('lets the user keep another option', () => {
        const kept = build({ income: [salary(10_000)], lines, answers: { amounts: {}, keepApp: [], choices: { investments: 'flat' } } });
        expect(choice(kept, 'investments')).toMatchObject({ best: 'scale', chosen: 'flat' });
        expect(kept.tax.total).toBe(choice(kept, 'investments')!.options.find(option => option.value === 'flat')!.total);
    });

    it('chooses for digital assets apart', () => {
        const crypto = report('FR', '2025', [], { forms: [{ formId: '2042-C', boxes: [{ boxId: '3AN', labelKey: '', amount: 5_000, confidence: 'determined', steps: [] }] }, { formId: '2086', boxes: [], rows: [{ key: 'a', boxes: [] }] }] });
        const declaration = build({ income: [salary(8_000)], report: crypto });
        expect(choice(declaration, 'crypto')).toMatchObject({ best: 'scale' });
        expect(choice(declaration, 'investments')).toBeUndefined();
        expect(boxes(declaration)).toMatchObject({ '3AN': 5_000, '3CN': 'X' });
        expect(declaration.forms.map(form => form.formId)).toContain('2086');
    });

    it('proposes the cheapest of every combination, never a dearer one', () => {
        const declaration = build({
            income: [salary(38_000)], costs: { self: 5_000 }, lines,
            rentals: [rental({ amounts: { rents: 9_000, management: 600, repairs: 3_000, propertyTax: 900, loanInterest: 1_200 } })],
        });
        const totals = declaration.choices.flatMap(item => item.options.map(option => option.total ?? Infinity));
        expect(declaration.tax.total).toBe(Math.min(...totals));
        expect(declaration.choices.map(({ id, best }) => [id, best])).toEqual([['investments', 'flat'], ['expenses', 'actual'], ['unfurnished', 'real']]);
        expect(declaration.saving).toBeGreaterThan(0);
    });
});

describe('a family', () => {
    const members = [
        { id: 'partner', relation: 'partner' as const, name: 'Alex', birthDate: '1988-01-01' },
        { id: 'kid', relation: 'child' as const, name: 'Lou', birthDate: '2012-01-01' },
        { id: 'grown', relation: 'child' as const, name: 'Sam', birthDate: '2002-01-01' },
    ];
    const household = {
        status: 'married' as const,
        dependants: [{ memberId: 'kid', care: 'full' as const, schooling: 'lower_secondary' as const }, { memberId: 'grown', care: 'supported' as const, supportPaid: 4_000 }],
    };

    it('counts shares, children, schooling and support', () => {
        const declaration = build({ household, householdMembers: members, income: [salary(30_000), salary(25_000, { memberId: 'partner', taxWithheld: 900 })] });
        expect(declaration.shares).toBe(2.5);
        expect(boxes(declaration)).toMatchObject({ M: 'X', F: 1, '1AJ': 30_000, '1BJ': 25_000, '8IV': 900, '6EL': 4_000, '7EA': 1 });
        expect(taxLine(declaration, 'reductions')).toBe(-61);
    });

    it('uses donations spotted in the cash flow until they are typed', () => {
        const spotted = [{ concept: 'donations', amount: 300, estimated: true }];
        expect(amountOf(build({ income: [salary(30_000)], spotted }), 'donations')).toMatchObject({ amount: 300, source: 'estimate', step: 'charges' });
        expect(amountOf(build({ income: [salary(30_000)], spotted, answers: { amounts: { donations: 350 }, keepApp: [], choices: {} } }), 'donations')).toMatchObject({ amount: 350, app: 300, source: 'manual' });
    });

    it('compares one return with two the year of a marriage', () => {
        const income = [salary(60_000), salary(5_000, { memberId: 'partner' })];
        const [{ context }] = returnsOf({ household: { ...household, dependants: [], unionDate: '2025-06-14' }, householdMembers: members, income });
        const declaration = frDeclaration.build(context);
        const union = declaration.choices.find(item => item.id === 'union')!;
        expect(union).toMatchObject({ best: 'joint', chosen: 'joint', advisory: true });
        expect(union.saving).toBeGreaterThan(1_000);
    });
});

describe('what is missing', () => {
    it('says when nothing is known', () => {
        const declaration = build({ household: null });
        expect(declaration.complete).toBe(false);
        expect(declaration.duty.status).toBe('unknown');
        expect(declaration.checks.map(check => check.key)).toEqual(expect.arrayContaining(['householdMissing', 'incomeMissing']));
    });

    it("compares each box with the pre-filled return, which doesn't replace anything", () => {
        const declaration = build({ income: [salary(30_000)], documents: [document({ kind: 'fr_prefilled', issuer: '', amounts: { salaries: 31_200, withholding_tax: 1_500 } })] });
        expect(boxes(declaration)).toMatchObject({ '1AJ': 30_000, '8HV': 1_500 });
        expect(declaration.checks).toContainEqual(expect.objectContaining({ key: 'prefilledDiffers', params: { box: '1AJ', prefilled: 31_200, amount: 30_000 } }));
    });

    it('lists the documents to get', () => {
        const declaration = build({
            income: [salary(30_000)], lines: [line('other_investment_income', 10)],
            rentals: [rental({ name: 'Studio', instrumentId: 'p1' })], properties: [{ id: 'p1', name: 'Studio', hasLoan: true, kind: 'longTerm' }],
        });
        expect(declaration.documents.map(({ kind, name, taxYear }) => [kind, name, taxYear])).toEqual([
            ['fr_prefilled', undefined, undefined], ['fr_assessment', undefined, '2024'], ['fr_payslip', undefined, undefined], ['fr_ifu', 'Courtier Paris', undefined],
            ['fr_rental_statement', 'Studio', undefined], ['fr_loan_interest', 'Studio', undefined],
        ]);
    });

    it('no longer deducts retirement savings paid from 70 on, since 2026', () => {
        const paid = (taxYear: string, birthDate: string): Declaration => build({ taxYear, income: [salary(60_000)], household: { status: 'single', filing: 'own', birthDate }, birthDates: { self: birthDate }, answers: { amounts: { retirement_savings: 4_000 }, keepApp: [], choices: {} } });
        const [older, younger, before] = [paid('2026', '1950-05-05'), paid('2026', '1980-05-05'), paid('2025', '1950-05-05')];
        expect(older.tax.referenceIncome! - younger.tax.referenceIncome!).toBe(0);
        expect(older.tax.total).toBeGreaterThan(younger.tax.total);
        expect(older.checks).toContainEqual(expect.objectContaining({ key: 'retirementAge', params: { age: 70 } }));
        expect([younger, before].some(({ checks }) => checks.some(({ key }) => key === 'retirementAge'))).toBe(false);
    });

    it("uses last year's notice: retirement savings limit and property losses", () => {
        const previousNotice = document({ kind: 'fr_assessment', taxYear: '2024', facts: { retirementCaps: [9_000], propertyDeficits: 2_000 } });
        const declaration = build({
            income: [salary(60_000)], previousNotice, answers: { amounts: { retirement_savings: 8_000 }, keepApp: [], choices: { unfurnished: 'real' } },
            rentals: [rental({ amounts: { rents: 9_000 } })],
        });
        expect(boxes(declaration)).toMatchObject({ '6NS': 8_000, '6PS': 9_000, '4BD': 2_000 });
        expect(taxLine(declaration, 'taxableIncome')).toBe(54_000 + 8_980 - 2_000 - 8_000);
    });
});
