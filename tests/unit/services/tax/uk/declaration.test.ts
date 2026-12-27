/** The British return prepared from every source (Epic E58 — TGLA-380 to TGLA-383). */
import { describe, expect, it } from 'vitest';
import type { Declaration } from '../../../../../src/services/tax/declaration/declaration';
import { summarizeEarnedIncome } from '../../../../../src/services/tax/engine/earnedIncome';
import { ukDeclaration } from '../../../../../src/services/tax/jurisdictions/uk/declaration';
import { business, declarationContext, line, rental, salary, type ContextInput } from '../../../helpers/declarationContext';

const build = (input: ContextInput = {}): Declaration => ukDeclaration.build(declarationContext({ jurisdiction: 'UK', ...input }));
const boxes = (declaration: Declaration): Record<string, number | string> => Object.fromEntries(declaration.forms.flatMap(form =>
    [...form.boxes, ...(form.rows ?? []).flatMap(row => row.boxes)].map(box => [`${form.formId} ${box.boxId}`, box.textKey ?? box.text ?? box.amount])));
const keys = (declaration: Declaration): string[] => declaration.checks.map(check => check.key);
const linesOf = (declaration: Declaration): Record<string, number> => Object.fromEntries(declaration.tax.lines.map(({ key, amount }) => [key, amount]));
const trade = (over: Parameters<typeof business>[0]) => business({ jurisdiction: 'UK', taxYear: '2025-26', kind: 'trade', ...over });
const choiceOf = (declaration: Declaration, id: string) => declaration.choices.find(choice => choice.id === id);
const answering = (choices: Record<string, string>, amounts: Record<string, number> = {}): Pick<ContextInput, 'answers'> => ({ answers: { amounts, keepApp: [], choices } });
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

    it('writes income down to the pound, and what lowers the tax up', () => {
        const declaration = build({ income: [salary(30_000.9, { taxWithheld: 3_486.1 })], lines: [line('uk_interest_untaxed', 120.99)], ...answering({}, { gift_aid_payments: 40.2 }) });
        expect(boxes(declaration)).toEqual({ 'SA102 1': 30_000, 'SA102 2': 3_487, 'SA100 2': 120, 'SA100 TR 4 · 5': 41 });
    });

    it('moves all of the foreign income to its own pages as soon as one part is above its limit', () => {
        const small = build({ income: [salary(30_000)], lines: [line('foreign_dividends_small', 500), line('foreign_interest_small', 2_000)] });
        expect(boxes(small)).toMatchObject({ 'SA100 3': 2_000, 'SA100 6': 500 });
        const large = build({ income: [salary(30_000)], lines: [line('foreign_dividends_small', 501, 'broker-account', { tax: 75 }), line('foreign_interest_small', 100)] });
        expect(boxes(large)).not.toHaveProperty('SA100 3');
        expect(boxes(large)).not.toHaveProperty('SA100 6');
        expect(large.forms.find(({ formId }) => formId === 'SA106')?.boxes.map(({ labelKey, amount }) => [labelKey, amount])).toEqual([
            ['tax:report.boxes.SA106.foreign_interest', 100], ['tax:report.boxes.SA106.foreign_dividends', 501], ['tax:report.boxes.SA106.foreign_tax_paid', 75],
        ]);
    });

    describe('what the app did not work out before (E63)', () => {
        it('uses the Scottish bands for pay, and those of the United Kingdom for dividends', () => {
            const declaration = build({ subdivisionId: 'scotland', income: [salary(45_000, { taxWithheld: 7_000 })], lines: [line('uk_interest_untaxed', 3_000), line('uk_dividends', 4_000)] });
            expect(declaration.tax).toMatchObject({ total: 8_152.54, balance: 1_152.54 });
            expect(linesOf(declaration)).toHaveProperty('ukScottish');
            expect(keys(declaration)).not.toContain('ukScotland');
        });

        it('estimates what an employer already took for a student loan, until the user types it', () => {
            const input: ContextInput = { household: { studentLoan: { plan: 'plan2' } }, income: [salary(40_000, { taxWithheld: 5_486 })], lines: [line('uk_interest_untaxed', 2_001)] };
            const estimated = build(input);
            expect(linesOf(estimated)).toMatchObject({ ukStudentLoan: 180 });
            expect(estimated.amounts.find(({ concept }) => concept === 'student_loan_deducted')).toMatchObject({ amount: 1_037, source: 'estimate', step: 'charges' });
            expect(boxes(estimated)).toMatchObject({ 'SA100 TR 5 · SL 1': 'X', 'SA100 TR 5 · SL 2': 1_037 });
            expect(keys(estimated)).toContain('ukStudentLoanDeducted');
            const typed = build({ ...input, ...answering({}, { student_loan_deducted: 900 }) });
            expect(linesOf(typed)).toMatchObject({ ukStudentLoan: 317 });
            expect(keys(typed)).not.toContain('ukStudentLoanDeducted');
            expect(build({ income: [salary(40_000)] }).fields.map(({ concept }) => concept)).not.toContain('student_loan_deducted');
        });

        it("gives the Blind Person's Allowance, and what a blind partner cannot use", () => {
            expect(boxes(build({ household: { blind: true }, income: [salary(30_000, { taxWithheld: 2_860 })] }))).toMatchObject({ 'SA100 TR 4 · 13': 'X' });
            expect(build({ household: { blind: true }, income: [salary(30_000, { taxWithheld: 2_860 })] }).tax).toMatchObject({ total: 2_860, balance: 0 });
            const couple: ContextInput = { household: { status: 'married', partnerBlind: true }, householdMembers: [{ id: 'partner', relation: 'partner', name: 'Alex' }], income: [salary(22_000)] };
            const helped = build({ ...couple, partnerIncome: summarizeEarnedIncome([salary(14_200)]) });
            // 12,570 + 3,130 − 14,200 = 1,500 left to the partner who is not blind
            expect(helped.tax.total).toBe(1_586);
            expect(boxes(helped)).toMatchObject({ 'SA100 TR 4 · 15': 'X' });
            expect(keys(build(couple))).toContain('ukBlindPartner');
            const giving = build({ ...couple, household: { status: 'married', blind: true }, income: [salary(14_200)], partnerIncome: summarizeEarnedIncome([salary(30_000)]) });
            expect(giving.checks).toContainEqual(expect.objectContaining({ key: 'ukBlindGive', params: { amount: 1_500 } }));
            expect(boxes(giving)).toMatchObject({ 'SA100 TR 4 · 16': 'X' });
        });

        it('takes back the winter fuel payment above its limit', () => {
            const declaration = build({ income: [{ kind: 'pension', amount: 37_000, taxWithheld: 4_886, source: 'manual' }], ...answering({}, { winter_fuel_payment: 200 }) });
            expect(linesOf(declaration)).toMatchObject({ ukWinterFuelCharge: 200 });
        });

        it('adds the tax trustees already paid to what was received', () => {
            const declaration = build({ income: [salary(20_000, { taxWithheld: 1_486 })], ...answering({}, { trust_discretionary: 5_500 }) });
            expect(declaration.tax).toMatchObject({ total: 3_486, balance: -2_500 });
            expect(boxes(declaration)).toMatchObject({ 'SA107 1': 5_500 });
        });
    });

    describe('the self-employed (TGLA-413)', () => {
        it('adds a trade to a job, with its Class 4 contributions', () => {
            const declaration = build({ income: [salary(25_000, { taxWithheld: 2_486 })], businesses: [trade({ amounts: { turnover: 18_000, goods: 3_000 } })] });
            expect(declaration.tax).toMatchObject({ total: 5_631.8, balance: 3_145.8, paymentsOnAccount: 1_572.9 });
            expect(linesOf(declaration)).toMatchObject({ ukClass4: 145.8 });
            expect(boxes(declaration)).toMatchObject({ 'SA103S 9': 18_000, 'SA103S 11': 3_000, 'SA103S 31': 15_000 });
            expect(declaration.forms.find(({ formId }) => formId === 'SA103S')).toMatchObject({ boxes: [], rows: [{ key: 'b', title: 'Design' }] });
            expect(declaration.duty.status).toBe('ukBusiness');
        });

        it('compares the trading allowance with the real costs', () => {
            const income = [salary(30_000)];
            const cheap = build({ income, businesses: [trade({ amounts: { turnover: 5_000, office: 200 } })] });
            expect(choiceOf(cheap, 'trading')).toMatchObject({ best: 'allowance', chosen: 'allowance', saving: 160 });
            expect(boxes(cheap)).toMatchObject({ 'SA103S 10.1': 1_000, 'SA103S 31': 4_000 });
            const kept = build({ income, businesses: [trade({ amounts: { turnover: 5_000, office: 200 } })], ...answering({ trading: 'actual' }) });
            expect(choiceOf(kept, 'trading')).toMatchObject({ best: 'allowance', chosen: 'actual' });
            expect(choiceOf(build({ income, businesses: [trade({ amounts: { turnover: 5_000, office: 2_000 } })] }), 'trading')).toMatchObject({ best: 'actual' });
            expect(choiceOf(build({ income, businesses: [trade({ kind: 'partnership', amounts: { share: 5_000 } })] }), 'trading')).toBeUndefined();
        });

        it('shares the allowance with coins received, and declares nothing up to it', () => {
            const input: ContextInput = { income: [salary(30_000)], lines: [line('other_taxable_income', 700)] };
            const small = build({ ...input, businesses: [trade({ amounts: { turnover: 300 } })] });
            expect(small.forms.map(({ formId }) => formId)).toEqual(['SA102']);
            expect(boxes(build({ ...input, businesses: [trade({ amounts: { turnover: 900 } })] }))).toMatchObject({ 'SA100 17': 600, 'SA103S 10.1': 900 });
        });

        it('sets a loss against the other income when that lowers the tax, never when it is lost', () => {
            const businesses = [trade({ amounts: { turnover: 1_000, goods: 9_000 } })];
            const used = build({ income: [salary(50_000, { taxWithheld: 7_486 })], businesses });
            expect(used.tax).toMatchObject({ total: 5_886, balance: -1_600 });
            expect(choiceOf(used, 'businessLoss')).toMatchObject({ best: 'otherIncome', chosen: 'otherIncome', saving: 1_600 });
            expect(boxes(used)).toMatchObject({ 'SA103S 32': 8_000, 'SA103S 33': 8_000 });
            const kept = build({ income: [salary(12_000)], businesses });
            expect(choiceOf(kept, 'businessLoss')).toMatchObject({ best: 'carryForward', chosen: 'carryForward', saving: 0 });
            expect(boxes(kept)).toMatchObject({ 'SA103S 35': 8_000 });
        });

        it('pays Class 2 by choice only under the threshold', () => {
            const flags = { flags: ['voluntaryClass2' as const] };
            expect(linesOf(build({ income: [salary(9_000)], businesses: [trade({ amounts: { turnover: 5_000, goods: 1_500 }, ...flags })] }))).toMatchObject({ ukClass2: 185.5 });
            const counted = build({ businesses: [trade({ amounts: { turnover: 15_000 }, ...flags })] });
            expect(linesOf(counted)).not.toHaveProperty('ukClass2');
            expect(keys(counted)).toContain('ukClass2Counted');
        });

        it('copies a partner share, its interest and the tax already taken', () => {
            const declaration = build({ businesses: [trade({ kind: 'partnership', name: 'Smith', amounts: { share: 28_000, partnershipInterest: 1_200, taxWithheld: 500 } })] });
            expect(declaration.tax).toMatchObject({ total: 4_051.8, balance: 3_551.8 });
            expect(boxes(declaration)).toMatchObject({ 'SA104S 8': 28_000, 'SA104S 20': 28_000, 'SA104S 28': 1_200, 'SA104S 30': 500 });
        });
    });

    describe('where the user lived (SA109)', () => {
        const lets = [ukRental({ amounts: { rents: 24_000 } })];
        it('taxes someone who lives abroad without the allowances, unless they may claim them', () => {
            const abroad = build({ household: { residence: { status: 'abroad' } }, rentals: lets, ...answering({ letting: 'actual' }) });
            expect(abroad.tax.total).toBe(4_800);
            expect(boxes(abroad)).toMatchObject({ 'SA109 1': 'X', 'SA109 10': 'tax:report.toComplete' });
            expect(keys(abroad)).toEqual(expect.arrayContaining(['ukResidencePaper', 'ukAbroad']));
            const claiming = build({ household: { residence: { status: 'abroad', allowances: true } }, rentals: lets, ...answering({ letting: 'actual' }) });
            expect(claiming.tax.total).toBe(2_286);
            expect(boxes(claiming)).toMatchObject({ 'SA109 16': 'X', 'SA109 17': 'tax:report.toComplete' });
        });

        it('splits the year of an arrival or a departure, every allowance kept', () => {
            const arrived = build({ household: { residence: { status: 'arrived', date: '2025-09-01' } }, income: [salary(20_000)] });
            expect(boxes(arrived)).toMatchObject({ 'SA109 3': 'X', 'SA109 6': '2025-09-01' });
            expect(boxes(arrived)).not.toHaveProperty('SA109 4');
            expect(arrived.tax.total).toBe(1_486);
            expect(boxes(build({ household: { residence: { status: 'left', date: '2025-09-01' } }, income: [salary(20_000)] }))).toMatchObject({ 'SA109 3': 'X', 'SA109 4': 'X' });
        });

        it('compares the regime of newcomers: no tax on foreign income, no allowance either', () => {
            const newcomer = { household: { residence: { status: 'arrived' as const, date: '2025-09-01', newcomer: true } } };
            const dividends = [line('foreign_dividends_small', 60_000, 'broker-account', { noteKey: 'ukForeignDividend' })];
            const claiming = build({ ...newcomer, income: [salary(30_000)], lines: dividends });
            expect(choiceOf(claiming, 'foreignRegime')).toMatchObject({ best: 'claim', chosen: 'claim' });
            expect(claiming.tax.total).toBe(6_000);
            expect(boxes(claiming)).toMatchObject({ 'SA109 23': '2025-09-01', 'SA109 28': 'X' });
            expect(claiming.forms.map(({ formId }) => formId)).toContain('SA106');
            const small = build({ ...newcomer, income: [salary(30_000)], lines: [line('foreign_dividends_small', 400)] });
            expect(choiceOf(small, 'foreignRegime')).toMatchObject({ best: 'worldwide', chosen: 'worldwide' });
            expect(choiceOf(build({ ...newcomer, income: [salary(30_000)] }), 'foreignRegime')).toBeUndefined();
        });

        it('leaves out foreign gains with the regime, and the exempt amount with them', () => {
            const input: ContextInput = { household: { residence: { newcomer: true } }, income: [salary(60_000)] };
            const gains = [line('', 50_000, 'broker-account', { kind: 'disposal', foreign: true }), line('', 2_000, 'other', { kind: 'disposal' })];
            const securities = { ...declarationContext({ jurisdiction: 'UK' }).report, sections: [{ id: 'securities' as const, figures: [], lines: gains, notes: [] }] };
            const declaration = build({ ...input, report: securities });
            expect(choiceOf(declaration, 'foreignRegime')).toMatchObject({ best: 'claim' });
            expect(linesOf(declaration)).toMatchObject({ ukCapitalGains: 480 });
            expect(boxes(declaration)).toMatchObject({ 'SA109 29': 'X', 'SA109 23': 'tax:report.toComplete' });
        });
    });

    it('lists the documents to get', () => {
        expect(build({ income: [salary(30_000)], rentals: [ukRental({ name: 'Flat' })] }).documents).toEqual([
            { kind: 'uk_p60', received: true }, { kind: 'uk_rental_statement', name: 'Flat', received: false }, { kind: 'uk_mortgage_interest', name: 'Flat', received: false },
        ]);
    });
});
