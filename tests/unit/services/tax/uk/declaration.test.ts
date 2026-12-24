/** The British return prepared from every source (Epic E58 — TGLA-380 to TGLA-383). */
import { describe, expect, it } from 'vitest';
import type { Declaration } from '../../../../../src/services/tax/declaration/declaration';
import { summarizeEarnedIncome } from '../../../../../src/services/tax/engine/earnedIncome';
import { ukDeclaration } from '../../../../../src/services/tax/jurisdictions/uk/declaration';
import { declarationContext, line, rental, salary, type ContextInput } from '../../../helpers/declarationContext';

const build = (input: ContextInput = {}): Declaration => ukDeclaration.build(declarationContext({ jurisdiction: 'UK', ...input }));
const boxes = (declaration: Declaration): Record<string, number> => Object.fromEntries(declaration.forms.flatMap(form => form.boxes.map(box => [`${form.formId} ${box.boxId}`, box.amount])));
const ukRental = (over: Parameters<typeof rental>[0]) => rental({ jurisdiction: 'UK', taxYear: '2025-26', kind: 'let', ...over });

describe('the British return', () => {
    it('refunds a student taxed on a small job', () => {
        const declaration = build({ household: { studying: true }, income: [salary(9_000, { taxWithheld: 320 })] });
        expect(declaration.tax).toMatchObject({ total: 0, balance: -320 });
        expect(declaration.duty.status).toBe('ukRefund');
        expect(declaration.checks.map(check => check.key)).toContain('ukStudent');
        expect(boxes(declaration)).toMatchObject({ 'SA102 1': 9_000, 'SA102 2': 320 });
    });

    it('needs no return when everything was taxed at source', () => {
        expect(build({ income: [salary(40_000, { taxWithheld: 5_486 })] }).duty.status).toBe('ukNotRequired');
    });

    it('declares savings, dividends and small foreign income', () => {
        const declaration = build({
            income: [salary(40_000, { taxWithheld: 5_486 })],
            lines: [line('uk_dividends', 3_000), line('uk_interest_untaxed', 1_500), line('foreign_dividends_small', 400)],
        });
        expect(boxes(declaration)).toMatchObject({ 'SA100 4': 3_000, 'SA100 2': 1_500, 'SA100 6': 400 });
        expect(declaration.duty.status).toBe('ukRequired');
        // £2,900 of dividends at 8.75 % above the allowance, £500 of interest at 20 % above its own
        expect(declaration.tax.balance).toBeCloseTo(253.75 + 100, 2);
    });

    it('takes the trading allowance off miscellaneous income', () => {
        expect(boxes(build({ income: [salary(30_000)], lines: [line('other_taxable_income', 1_600)] }))['SA100 17']).toBe(600);
    });

    it('chooses between the costs and the property allowance', () => {
        const income = [salary(40_000, { taxWithheld: 5_486 })];
        const costly = build({ income, rentals: [ukRental({ amounts: { rents: 9_000, repairs: 2_500, loanInterest: 3_000 } })] });
        expect(costly.choices).toEqual([expect.objectContaining({ id: 'letting', best: 'actual', chosen: 'actual' })]);
        expect(boxes(costly)).toMatchObject({ 'SA105 20': 9_000, 'SA105 25': 2_500, 'SA105 44': 3_000 });
        const cheap = build({ income, rentals: [ukRental({ amounts: { rents: 9_000, repairs: 100 } })] });
        expect(cheap.choices[0]).toMatchObject({ best: 'allowance', saving: 180 });
    });

    it('compares the Marriage Allowance once the income of the partner is known', () => {
        const household = { status: 'married' as const };
        const householdMembers = [{ id: 'partner', relation: 'partner' as const, name: 'Alex' }];
        const income = [salary(20_000)];
        expect(build({ household, householdMembers, income }).choices[0]).toMatchObject({ id: 'marriageAllowance', chosen: 'none', saving: 0, advisory: true });
        const known = build({ household, householdMembers, income, partnerIncome: summarizeEarnedIncome([salary(11_500)]) });
        expect(known.choices[0]).toMatchObject({ best: 'receive', chosen: 'none', saving: 214 });
        expect(build({ household, householdMembers, income: [salary(60_000)], partnerIncome: summarizeEarnedIncome([salary(11_500)]) }).choices).toEqual([]);
    });

    it('asks about child benefit above the threshold', () => {
        const input: ContextInput = { householdMembers: [{ id: 'kid', relation: 'child', name: 'Lou' }], household: { dependants: [{ memberId: 'kid', care: 'full' }] }, income: [salary(70_000)] };
        expect(build(input).checks.map(check => check.key)).toContain('ukChildBenefit');
        const typed = build({ ...input, answers: { amounts: { child_benefit_received: 1_354 }, keepApp: [], choices: {} } });
        expect(typed.checks.map(check => check.key)).not.toContain('ukChildBenefit');
        expect(typed.tax.lines).toContainEqual(expect.objectContaining({ key: 'ukChildBenefitCharge', amount: 677 }));
    });

    describe('every kind of couple (TGLA-388)', () => {
        const householdMembers = [{ id: 'partner', relation: 'partner' as const, name: 'Alex' }, { id: 'kid', relation: 'child' as const, name: 'Lou' }];
        const partnerIncome = summarizeEarnedIncome([salary(11_500)]);

        it('gives no Marriage Allowance to two people living together, and says so', () => {
            const declaration = build({ household: { status: 'single', cohabiting: true }, householdMembers, income: [salary(20_000)], partnerIncome });
            expect(declaration.choices).toEqual([]);
            expect(declaration.checks.map(check => check.key)).toContain('ukCohabiting');
        });

        it('still offers it the year a partner dies', () => {
            const household = { status: 'widowed' as const, deathDate: '2025-09-10' };
            expect(build({ household, householdMembers, income: [salary(20_000)], partnerIncome }).choices[0]).toMatchObject({ id: 'marriageAllowance', best: 'receive', saving: 214 });
            expect(build({ household: { status: 'widowed' }, householdMembers, income: [salary(20_000)], partnerIncome }).choices).toEqual([]);
        });

        it('leaves the allowance of a survivor who had given part of it as it was', () => {
            const household = { status: 'widowed' as const, deathDate: '2025-09-10' };
            const input: ContextInput = { household, householdMembers, income: [salary(12_500)], partnerIncome: summarizeEarnedIncome([salary(20_000)]) };
            const given = build({ ...input, answers: { amounts: {}, keepApp: [], choices: { marriageAllowance: 'give' } } });
            expect(given.choices[0]).toMatchObject({ best: 'give', chosen: 'give', saving: 252 });
            expect(given.tax.total).toBe(0);
        });

        it('leaves the child benefit charge to the partner who earns more, married or not', () => {
            const household = { status: 'single' as const, cohabiting: true, dependants: [{ memberId: 'kid', care: 'full' as const }] };
            const keys = (theirs: number): string[] => build({ household, householdMembers, income: [salary(70_000)], partnerIncome: summarizeEarnedIncome([salary(theirs)]) }).checks.map(check => check.key);
            expect(keys(80_000)).toContain('ukChildBenefitPartner');
            expect(keys(80_000)).not.toContain('ukChildBenefit');
            expect(keys(40_000)).toContain('ukChildBenefit');
        });
    });

    it('lists the documents to get', () => {
        expect(build({ income: [salary(30_000)], rentals: [ukRental({ name: 'Flat' })] }).documents).toEqual([
            { kind: 'uk_p60', received: true }, { kind: 'uk_rental_statement', name: 'Flat', received: false }, { kind: 'uk_mortgage_interest', name: 'Flat', received: false },
        ]);
    });
});
