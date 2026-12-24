/** What money received once changes in the return itself (Epic E59 — TGLA-390). */
import { describe, expect, it } from 'vitest';
import { getJurisdiction, type JurisdictionId } from '../../../../../src/services/tax/jurisdictions';
import type { Declaration } from '../../../../../src/services/tax/declaration/declaration';
import type { ReceivedWindfall } from '../../../../../src/services/tax/windfall/windfall';
import { declarationContext, line, salary } from '../../../helpers/declarationContext';

const build = (jurisdiction: JurisdictionId, windfalls: Array<Partial<ReceivedWindfall>>): Declaration => {
    const module = getJurisdiction(jurisdiction);
    const taxYear = jurisdiction === 'FR' ? '2025' : '2025-26';
    const views = windfalls.map((over, index) => {
        const windfall: ReceivedWindfall = { id: `w${index}`, jurisdiction, taxYear, kind: 'cash_gift', date: '2025-05-12', amount: 1_000, updatedAt: '', ...over };
        return { windfall, advice: module.windfalls.advise(windfall, [], {}) };
    });
    return module.declaration.build(declarationContext({ jurisdiction, income: [salary(30_000)], windfalls: views }));
};
const amountOf = (declaration: Declaration, concept: string): number | undefined => declaration.amounts.find(item => item.concept === concept)?.amount;
const check = (declaration: Declaration): unknown => declaration.checks.find(({ key }) => key === 'windfallsToDeclare');

describe('money received once, in the return', () => {
    it('leaves the income tax as it is for a gift, an estate or a win', () => {
        const without = build('FR', []);
        const withAll = build('FR', [{ tie: 'parent', amount: 80_000 }, { kind: 'inheritance', tie: 'parent', amount: 80_000 }, { kind: 'gambling', amount: 1_000_000 }]);
        expect(withAll.tax.total).toBe(without.tax.total);
        expect(withAll.amounts).toEqual(without.amounts);
    });

    it('adds the interest of a loan to the investment income', () => {
        expect(amountOf(build('FR', [{ kind: 'loan_repaid', interest: 120 }]), 'other_investment_income')).toBe(120);
        expect(build('FR', [{ kind: 'loan_repaid', interest: 1_000 }]).tax.total).toBeGreaterThan(build('FR', []).tax.total);
        expect(amountOf(build('UK', [{ kind: 'loan_repaid', interest: 40 }]), 'uk_interest_untaxed')).toBe(40);
        // On top of what the accounts paid
        const context = declarationContext({ lines: [line('other_investment_income', 30)] });
        const windfall: ReceivedWindfall = { id: 'w', jurisdiction: 'FR', taxYear: '2025', kind: 'loan_repaid', date: '2025-05-12', amount: 1_000, interest: 120, updatedAt: '' };
        expect(amountOf(getJurisdiction('FR').declaration.build({ ...context, windfalls: [{ windfall, advice: getJurisdiction('FR').windfalls.advise(windfall, [], {}) }] }), 'other_investment_income')).toBe(150);
    });

    it('reminds of what is declared apart, until it is done', () => {
        expect(check(build('FR', [{ tie: 'parent' }, { tie: 'parent', declared: true }, { kind: 'gambling' }]))).toEqual({ key: 'windfallsToDeclare', tone: 'warning', step: 'income', params: { count: 1 } });
        expect(check(build('FR', [{ tie: 'parent', declared: true }]))).toBeUndefined();
        expect(check(build('UK', [{ kind: 'sale', goods: 'other', amount: 9_000 }]))).toMatchObject({ params: { count: 1 } });
    });
});
