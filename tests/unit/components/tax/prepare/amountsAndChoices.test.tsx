/** Amounts, checks, choices and summary of « Prepare my return » (TGLA-384). */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'fr', exists: () => false } }) }));
const optimization = vi.hoisted(() => ({ getLevers: vi.fn() }));
vi.mock('../../../../../src/services/tax/taxOptimizationService', () => ({ taxOptimizationService: optimization }));

import { AmountsList } from '../../../../../src/components/tax/prepare/AmountsList';
import { BestStep } from '../../../../../src/components/tax/prepare/BestStep';
import { ChecksStep } from '../../../../../src/components/tax/prepare/ChecksStep';
import { SummaryStep } from '../../../../../src/components/tax/prepare/SummaryStep';
import { declarationService } from '../../../../../src/services/tax/declaration/declarationService';
import { emptyHouseholdYear } from '../../../../../src/services/tax/household/household';
import { getJurisdiction } from '../../../../../src/services/tax/jurisdictions';
import { document, line, preparedDeclaration, rental, returnsOf, salary } from '../../../helpers/declarationContext';

const row = (box: string): HTMLElement => screen.getByText(box).closest('li') as HTMLElement;

describe('AmountsList', () => {
    beforeEach(() => vi.restoreAllMocks());

    it('shows where each amount comes from, and the gap with the app', () => {
        const prepared = preparedDeclaration({ income: [salary(30000)], lines: [line('dividends_with_allowance', 100)], documents: [document({ instituteId: 'broker', amounts: { dividends_with_allowance: 140 } })] });
        render(<AmountsList prepared={prepared} step="income" onChange={vi.fn()} goTo={vi.fn()} />);
        expect(within(row('1AJ')).getByText('tax:prepare.sources.app')).toBeInTheDocument();
        expect(within(row('2DC')).getByText('tax:prepare.sources.document')).toBeInTheDocument();
        expect(within(row('2DC')).getByText('tax:prepare.amounts.appSays')).toBeInTheDocument();
    });

    it('takes the figure of the app back in one click', async () => {
        const keep = vi.spyOn(declarationService, 'keepAppAmount').mockResolvedValue();
        const onChange = vi.fn();
        const prepared = preparedDeclaration({ lines: [line('dividends_with_allowance', 100)], documents: [document({ instituteId: 'broker', amounts: { dividends_with_allowance: 140 } })] });
        render(<AmountsList prepared={prepared} step="income" onChange={onChange} goTo={vi.fn()} />);
        fireEvent.click(within(row('2DC')).getByText('tax:prepare.amounts.useApp'));
        await waitFor(() => expect(onChange).toHaveBeenCalled());
        expect(keep).toHaveBeenCalledWith('FR', '2025', 'dividends_with_allowance', true, 'own');
    });

    it('corrects an amount, refuses text, and undoes the correction', async () => {
        const set = vi.spyOn(declarationService, 'setAmount').mockResolvedValue(true);
        const onChange = vi.fn();
        const prepared = preparedDeclaration({ income: [salary(30000)], answers: { amounts: { pensions: 900 }, keepApp: [], choices: {} } });
        render(<AmountsList prepared={prepared} step="income" onChange={onChange} goTo={vi.fn()} />);
        fireEvent.click(within(row('1AJ')).getByLabelText('tax:prepare.amounts.edit'));
        const input = within(row('1AJ')).getByRole('textbox');
        fireEvent.change(input, { target: { value: 'x' } });
        fireEvent.click(within(row('1AJ')).getByText('common:buttons.save'));
        expect(within(row('1AJ')).getByRole('alert')).toBeInTheDocument();
        fireEvent.change(input, { target: { value: '29 500,5' } });
        fireEvent.click(within(row('1AJ')).getByText('common:buttons.save'));
        await waitFor(() => expect(set).toHaveBeenCalledWith('FR', '2025', 'salaries', 29500.5, 'own'));
        fireEvent.click(within(row('1AS')).getByText('tax:prepare.amounts.reset'));
        await waitFor(() => expect(set).toHaveBeenLastCalledWith('FR', '2025', 'pensions', null, 'own'));
        expect(onChange).toHaveBeenCalledTimes(2);
    });

    it('adds a box the app knew nothing about', async () => {
        const set = vi.spyOn(declarationService, 'setAmount').mockResolvedValue(true);
        render(<AmountsList prepared={preparedDeclaration()} step="charges" onChange={vi.fn()} goTo={vi.fn()} />);
        fireEvent.change(screen.getByLabelText('tax:prepare.amounts.box'), { target: { value: 'donations' } });
        fireEvent.change(screen.getByLabelText('tax:prepare.amounts.value'), { target: { value: '200' } });
        fireEvent.click(screen.getByText('tax:prepare.amounts.add'));
        await waitFor(() => expect(set).toHaveBeenCalledWith('FR', '2025', 'donations', 200, 'own'));
    });

    it('does not let the boxes of a let property be corrected one by one', () => {
        const prepared = preparedDeclaration({ rentals: [rental({ amounts: { rents: 6000 } })] });
        render(<AmountsList prepared={prepared} step="income" onChange={vi.fn()} goTo={vi.fn()} />);
        expect(within(row('4BE')).queryByLabelText('tax:prepare.amounts.edit')).not.toBeInTheDocument();
    });

    it('keeps on screen the actual costs that are not worth using', () => {
        const prepared = preparedDeclaration({ income: [salary(30000)], answers: { amounts: { actual_expenses: 500 }, keepApp: [], choices: {} } });
        render(<AmountsList prepared={prepared} step="income" onChange={vi.fn()} goTo={vi.fn()} />);
        expect(within(row('1AK')).getByText('tax:prepare.amounts.unused')).toBeInTheDocument();
    });
});

describe('ChecksStep', () => {
    it('sends the user where a point is settled', () => {
        const goTo = vi.fn();
        render(<MemoryRouter><ChecksStep prepared={preparedDeclaration({ household: null })} onChange={vi.fn()} goTo={goTo} /></MemoryRouter>);
        const item = screen.getByText('tax:prepare.checks.householdMissing').closest('li') as HTMLElement;
        fireEvent.click(within(item).getByText('tax:prepare.checks.settle'));
        expect(goTo).toHaveBeenCalledWith('household');
    });
});

describe('BestStep', () => {
    beforeEach(() => { vi.restoreAllMocks(); optimization.getLevers.mockResolvedValue({ levers: [], holdings: {}, yearOpen: false }); });

    it('marks the cheapest option and keeps the one the user prefers', async () => {
        const choose = vi.spyOn(declarationService, 'choose').mockResolvedValue({} as never);
        const onChange = vi.fn();
        const prepared = preparedDeclaration({ income: [salary(9000)], lines: [line('dividends_with_allowance', 3000)] });
        const choice = prepared.declaration.choices.find(({ id }) => id === 'investments')!;
        expect(choice.best).toBe('scale');
        render(<MemoryRouter><BestStep prepared={prepared} profile={{} as never} onChange={onChange} goTo={vi.fn()} /></MemoryRouter>);
        expect(screen.getByRole('radio', { name: /investments\.options\.scale/ })).toBeChecked();
        fireEvent.click(screen.getByRole('radio', { name: /investments\.options\.flat/ }));
        await waitFor(() => expect(onChange).toHaveBeenCalled());
        expect(choose).toHaveBeenCalledWith('2025', {}, 'investments', 'flat', 'own');
    });

    it('asks for the advice of the return shown', async () => {
        const scope = { main: 'partner', members: ['partner'], household: { ...emptyHouseholdYear(), studying: true } };
        render(<MemoryRouter><BestStep prepared={{ ...preparedDeclaration(), returnId: 'partner', scope }} profile={{} as never} onChange={vi.fn()} goTo={vi.fn()} /></MemoryRouter>);
        await waitFor(() => expect(optimization.getLevers).toHaveBeenCalledWith('2025', {}, scope));
    });

    it('says who counts which child when the parents share them out', () => {
        const child = (id: string, birthDate: string) => ({ id, relation: 'child' as const, name: id, birthDate });
        const [{ context }] = returnsOf({
            household: { cohabiting: true, dependants: ['lou', 'sam'].map(memberId => ({ memberId, care: 'full' as const, childOf: 'both' as const })) },
            householdMembers: [{ id: 'partner', relation: 'partner', name: 'Alex' }, child('lou', '2015-01-01'), child('sam', '2017-01-01')],
            income: [salary(60_000), salary(60_000, { memberId: 'partner' })],
        });
        const prepared = { ...preparedDeclaration(), declaration: getJurisdiction('FR').declaration.build(context) };
        const split = prepared.declaration.choices.find(({ id }) => id === 'children')!.options.find(({ value }) => value === 'split')!;
        expect(split.claims!.map(({ claim }) => claim).sort()).toEqual(['partner', 'self']);
        render(<MemoryRouter><BestStep prepared={prepared} profile={{} as never} onChange={vi.fn()} goTo={vi.fn()} /></MemoryRouter>);
        expect(screen.getByText(/choices\.claimed\.(self|partner) · .*choices\.claimed\.(self|partner)/)).toBeInTheDocument();
    });

    it('sends back to the household for what is settled there', () => {
        const goTo = vi.fn();
        const prepared = preparedDeclaration({ income: [salary(9000)], household: { birthDate: '2005-02-02', studying: true, parents: { taxableIncome: 60000, shares: 2.5, couple: true } } });
        render(<MemoryRouter><BestStep prepared={prepared} profile={{} as never} onChange={vi.fn()} goTo={goTo} /></MemoryRouter>);
        // Being attached costs this family less: the page does not say the return is already the cheapest
        expect(screen.getByText('tax:prepare.choices.noSavingButHousehold')).toBeInTheDocument();
        expect(screen.queryByText('tax:prepare.choices.noSaving')).not.toBeInTheDocument();
        fireEvent.click(screen.getByText('tax:prepare.choices.settleIn.household'));
        expect(goTo).toHaveBeenCalledWith('household');
    });
});

describe('SummaryStep', () => {
    it('says what is due, what is already paid and what is left, box by box', () => {
        const prepared = preparedDeclaration({ income: [salary(40000, { taxWithheld: 1000 })] });
        render(<SummaryStep profile={{}} prepared={prepared} onChange={vi.fn()} goTo={vi.fn()} />);
        expect(screen.getByText('tax:prepare.tax.withheld')).toBeInTheDocument();
        expect(screen.getByText('tax:prepare.summary.toPay')).toBeInTheDocument();
        expect(screen.getByText('1AJ')).toBeInTheDocument();
        expect(screen.getByText('tax:prepare.summary.downloadPdf')).toBeInTheDocument();
    });

    it('leaves out the explanation of a line with nothing in it', () => {
        render(<SummaryStep profile={{}} prepared={preparedDeclaration({ income: [salary(40000)] })} onChange={vi.fn()} goTo={vi.fn()} />);
        expect(screen.getByText('tax:report.steps.prepare.netIncome')).toBeInTheDocument();
        expect(screen.queryByText('tax:report.steps.prepare.taxableIncome')).not.toBeInTheDocument();
    });

    it('does not give a total while the income is unknown', () => {
        render(<SummaryStep profile={{}} prepared={preparedDeclaration()} onChange={vi.fn()} goTo={vi.fn()} />);
        expect(screen.getByText('tax:prepare.summary.incomplete')).toBeInTheDocument();
        expect(screen.queryByText('tax:prepare.summary.toPay')).not.toBeInTheDocument();
    });
});
