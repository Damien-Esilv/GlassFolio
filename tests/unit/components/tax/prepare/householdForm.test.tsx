/** Household form of « Prepare my return » (TGLA-384): only the questions the country asks, shares worked out live. */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string, params?: Record<string, unknown>) => (params?.shares !== undefined ? `${key}:${params.shares}` : key), i18n: { language: 'fr' } }),
}));

import { HouseholdForm } from '../../../../../src/components/tax/prepare/HouseholdForm';
import { HOUSEHOLD_STORAGE_KEY, householdService } from '../../../../../src/services/tax/household/householdService';
import { appStorage } from '../../../../../src/services/storage/appStorage';

const label = (key: string): HTMLElement => screen.getByLabelText(new RegExp(`^tax:household\\.${key.replaceAll('.', '\\.')}`));

describe('HouseholdForm', () => {
    // Nobody entered yet, as in a new vault (the demo has a household)
    beforeEach(() => appStorage.setItem(HOUSEHOLD_STORAGE_KEY, JSON.stringify({ version: 1, members: [], years: {} })));

    it('saves a student who files alone, with what they know of their parents', async () => {
        const onSaved = vi.fn();
        render(<HouseholdForm jurisdiction="FR" taxYear="2025" onSaved={onSaved} />);
        fireEvent.change(await screen.findByLabelText('tax:household.birthDate'), { target: { value: '2004-03-02' } });
        fireEvent.click(label('studying'));
        fireEvent.change(label('parents.taxableIncome'), { target: { value: '60 000' } });
        fireEvent.change(label('parents.shares'), { target: { value: '2,5' } });
        fireEvent.click(label('parents.couple'));
        fireEvent.click(screen.getByText('tax:household.save'));
        await waitFor(() => expect(onSaved).toHaveBeenCalled());
        expect(householdService.yearOf('FR', '2025')).toEqual({
            status: 'single', filing: 'own', dependants: [], birthDate: '2004-03-02', studying: true, parents: { taxableIncome: 60000, shares: 2.5, couple: true },
        });
    });

    it('does not offer to be attached to someone too old for it', async () => {
        render(<HouseholdForm jurisdiction="FR" taxYear="2025" onSaved={vi.fn()} />);
        fireEvent.change(await screen.findByLabelText('tax:household.birthDate'), { target: { value: '1990-03-02' } });
        expect(screen.queryByLabelText(/^tax:household\.attached/)).not.toBeInTheDocument();
    });

    it('offers a couple to be attached as soon as one of the two may be, and never two returns then', async () => {
        const onSaved = vi.fn();
        render(<HouseholdForm jurisdiction="FR" taxYear="2025" onSaved={onSaved} />);
        fireEvent.change(await screen.findByLabelText('tax:household.birthDate'), { target: { value: '1998-01-15' } });
        fireEvent.change(label('status'), { target: { value: 'married' } });
        fireEvent.change(label('partnerName'), { target: { value: 'Camille' } });
        fireEvent.change(label('partnerBirthDate'), { target: { value: '2002-09-10' } });
        expect(screen.queryByLabelText(/^tax:household\.attachedCouple/)).not.toBeInTheDocument();
        fireEvent.click(label('partnerStudying'));
        fireEvent.change(label('unionDate'), { target: { value: '2025-06-14' } });
        fireEvent.click(label('separateReturns'));
        fireEvent.click(label('attachedCouple'));
        expect(screen.queryByLabelText(/^tax:household\.separateReturns/)).not.toBeInTheDocument();
        // Their children count in the parents' allowance: they can still be entered
        expect(screen.getByText('tax:household.addChild')).toBeInTheDocument();
        fireEvent.click(screen.getByText('tax:household.save'));
        await waitFor(() => expect(onSaved).toHaveBeenCalled());
        const saved = householdService.yearOf('FR', '2025');
        expect(saved).toMatchObject({ status: 'married', filing: 'attached', partnerStudying: true, unionDate: '2025-06-14' });
        expect(saved).not.toHaveProperty('separateReturns');
    });

    it('asks whether an adult child has a family nobody else helps', async () => {
        await householdService.save('FR', '2025', { members: [{ id: 'member-1', relation: 'child', name: 'Lou', birthDate: '1999-01-01' }], year: { status: 'single', filing: 'own', dependants: [{ memberId: 'member-1', care: 'supported', supportPaid: 9000 }] } });
        const onSaved = vi.fn();
        render(<HouseholdForm jurisdiction="FR" taxYear="2025" onSaved={onSaved} />);
        fireEvent.click(await screen.findByLabelText(/^tax:household\.supportsFamily/));
        fireEvent.click(screen.getByText('tax:household.save'));
        await waitFor(() => expect(onSaved).toHaveBeenCalled());
        expect(householdService.yearOf('FR', '2025')?.dependants).toEqual([{ memberId: 'member-1', care: 'supported', supportPaid: 9000, supportsFamily: true }]);
    });

    it('works out the shares of a couple with two children, before saving', async () => {
        const onSaved = vi.fn();
        render(<HouseholdForm jurisdiction="FR" taxYear="2025" onSaved={onSaved} />);
        fireEvent.change(await screen.findByLabelText('tax:household.status'), { target: { value: 'married' } });
        fireEvent.change(label('partnerName'), { target: { value: 'Camille' } });
        fireEvent.click(screen.getByText('tax:household.addChild'));
        fireEvent.click(screen.getByText('tax:household.addChild'));
        expect(screen.getByText('tax:household.shares:3')).toBeInTheDocument();
        fireEvent.click(screen.getByText('tax:household.save'));
        await waitFor(() => expect(onSaved).toHaveBeenCalled());
        expect(householdService.members().map(member => member.relation)).toEqual(['partner', 'child', 'child']);
        expect(householdService.yearOf('FR', '2025')?.dependants.map(({ care }) => care)).toEqual(['full', 'full']);
    });

    it('keeps in earlier years someone who left the household', async () => {
        await householdService.save('FR', '2024', { members: [{ id: 'member-1', relation: 'child', name: 'Lou', birthDate: '2010-01-01' }], year: { status: 'single', filing: 'own', dependants: [{ memberId: 'member-1', care: 'full' }] } });
        const onSaved = vi.fn();
        render(<HouseholdForm jurisdiction="FR" taxYear="2025" onSaved={onSaved} />);
        expect(await screen.findByText('tax:household.carried')).toBeInTheDocument();
        fireEvent.click(screen.getByText('tax:household.removePerson'));
        fireEvent.click(screen.getByText('tax:household.save'));
        await waitFor(() => expect(onSaved).toHaveBeenCalled());
        expect(householdService.yearOf('FR', '2025')?.dependants).toEqual([]);
        expect(householdService.yearOf('FR', '2024')?.dependants).toHaveLength(1);
    });

    it('refuses an amount that is not one, and saves nothing', async () => {
        const onSaved = vi.fn();
        render(<HouseholdForm jurisdiction="FR" taxYear="2025" onSaved={onSaved} />);
        fireEvent.click(await screen.findByText('tax:household.addChild'));
        fireEvent.change(label('care'), { target: { value: 'supported' } });
        fireEvent.change(label('supportPaid'), { target: { value: 'abc' } });
        fireEvent.click(screen.getByText('tax:household.save'));
        expect(await screen.findByRole('alert')).toHaveTextContent('tax:household.errors.invalid_amount');
        expect(onSaved).not.toHaveBeenCalled();
        expect(householdService.yearOf('FR', '2025')).toBeNull();
    });

    it('asks a British taxpayer only what the United Kingdom needs', async () => {
        render(<HouseholdForm jurisdiction="UK" taxYear="2025-26" onSaved={vi.fn()} />);
        await screen.findByLabelText('tax:household.status');
        expect(label('studying')).toBeInTheDocument();
        for (const key of ['livesAlone', 'disabled', 'attached']) expect(screen.queryByLabelText(new RegExp(`^tax:household\\.${key}`))).not.toBeInTheDocument();
        expect(screen.queryByText(/^tax:household\.shares/)).not.toBeInTheDocument();
    });

    describe('every kind of couple (TGLA-388)', () => {
        const start = async (status: string): Promise<{ onSaved: ReturnType<typeof vi.fn>; save: () => Promise<void> }> => {
            const onSaved = vi.fn();
            render(<HouseholdForm jurisdiction="FR" taxYear="2025" onSaved={onSaved} />);
            fireEvent.change(await screen.findByLabelText('tax:household.status'), { target: { value: status } });
            return { onSaved, save: async () => { fireEvent.click(screen.getByText('tax:household.save')); await waitFor(() => expect(onSaved).toHaveBeenCalled()); } };
        };
        const camille = { id: 'partner', relation: 'partner' as const, name: 'Camille' };

        it('saves two people living together without a union, and who counts their child', async () => {
            const { save } = await start('cohabiting');
            fireEvent.change(label('partnerName'), { target: { value: 'Camille' } });
            expect(screen.queryByLabelText(/^tax:household\.livesAlone/)).not.toBeInTheDocument();
            expect(screen.queryByLabelText(/^tax:household\.unionDate/)).not.toBeInTheDocument();
            fireEvent.click(screen.getByText('tax:household.addChild'));
            expect(label('childOf')).toHaveValue('both');
            fireEvent.change(label('claimedBy'), { target: { value: 'partner' } });
            await save();
            expect(householdService.yearOf('FR', '2025')).toMatchObject({ status: 'single', cohabiting: true, dependants: [{ care: 'full', childOf: 'both', claimedBy: 'partner' }] });
            expect(householdService.members()[0]).toMatchObject({ id: 'partner', name: 'Camille' });
        });

        it('keeps the legal status of someone separated who lives with somebody else', async () => {
            const { save } = await start('cohabiting');
            fireEvent.change(label('together.own'), { target: { value: 'divorced' } });
            fireEvent.change(label('together.partner'), { target: { value: 'widowed' } });
            await save();
            expect(householdService.yearOf('FR', '2025')).toMatchObject({ status: 'divorced', cohabiting: true, partnerStatus: 'widowed' });
        });

        it('asks for the day of a separation, and the support paid to the other parent', async () => {
            const { save } = await start('divorced');
            fireEvent.change(label('separationDate'), { target: { value: '2025-09-02' } });
            fireEvent.click(screen.getByText('tax:household.addChild'));
            expect(screen.queryByLabelText(/^tax:household\.childOf/)).not.toBeInTheDocument();
            fireEvent.change(label('care'), { target: { value: 'other_parent' } });
            fireEvent.change(label('supportPaid'), { target: { value: '2 400' } });
            await save();
            expect(householdService.yearOf('FR', '2025')).toMatchObject({ status: 'divorced', separationDate: '2025-09-02', dependants: [{ care: 'other_parent', supportPaid: 2400 }] });
        });

        it('describes the partner who died in the year, and only then', async () => {
            const { save } = await start('widowed');
            expect(screen.queryByLabelText('tax:household.partnerName')).not.toBeInTheDocument();
            fireEvent.change(label('deathDate'), { target: { value: '2025-04-10' } });
            fireEvent.change(label('lastUnion'), { target: { value: 'civil_partnership' } });
            fireEvent.change(label('partnerName'), { target: { value: 'Camille' } });
            await save();
            expect(householdService.yearOf('FR', '2025')).toMatchObject({ status: 'widowed', deathDate: '2025-04-10', lastUnion: 'civil_partnership' });
            expect(householdService.members()).toEqual([camille]);
        });

        it('starts afresh with a new partner, and leaves the former one in earlier years', async () => {
            const lou = { id: 'lou', relation: 'child' as const, name: 'Lou', birthDate: '2015-01-01' };
            const zoe = { id: 'zoe', relation: 'child' as const, name: 'Zoé', birthDate: '2012-01-01' };
            await householdService.save('FR', '2024', { members: [camille, lou, zoe], year: { status: 'single', cohabiting: true, filing: 'own', dependants: [{ memberId: 'lou', care: 'full', childOf: 'both' }, { memberId: 'zoe', care: 'full', childOf: 'partner' }] } });
            const { save } = await start('married');
            fireEvent.click(screen.getByText('tax:household.otherPartner'));
            fireEvent.change(label('partnerName'), { target: { value: 'Sacha' } });
            await save();
            const year = householdService.yearOf('FR', '2025')!;
            const sacha = householdService.members().find(({ name }) => name === 'Sacha')!;
            expect(sacha.id).toMatch(/^partner-/);
            expect(year.partnerId).toBe(sacha.id);
            expect(year.dependants.map(({ memberId }) => memberId)).toEqual(['lou']);
            expect(householdService.yearOf('FR', '2024')).toMatchObject({ cohabiting: true, dependants: [{ memberId: 'lou', childOf: 'both' }, { memberId: 'zoe' }] });
            expect(householdService.yearOf('FR', '2024')?.partnerId).toBeUndefined();
        });

        it('lets the user pick between the partners already known', async () => {
            const sacha = { id: 'partner-2', relation: 'partner' as const, name: 'Sacha' };
            await householdService.save('FR', '2024', { members: [camille, sacha], year: { status: 'married', filing: 'own', partnerId: 'partner-2', dependants: [] } });
            const { save } = await start('married');
            expect(label('withWhom')).toHaveValue('partner-2');
            fireEvent.change(label('withWhom'), { target: { value: 'partner' } });
            await save();
            expect(householdService.yearOf('FR', '2025')?.partnerId).toBe('partner');
        });
    });

    describe('in the United Kingdom', () => {
        const save = async (onSaved: ReturnType<typeof vi.fn>): Promise<void> => {
            fireEvent.click(screen.getByText('tax:household.save'));
            await waitFor(() => expect(onSaved).toHaveBeenCalled());
        };

        it('asks about sight, a student loan and where the user lived', async () => {
            const onSaved = vi.fn();
            render(<HouseholdForm jurisdiction="UK" taxYear="2025-26" onSaved={onSaved} />);
            fireEvent.click(await screen.findByLabelText('tax:household.blind'));
            expect(screen.queryByLabelText('tax:household.partnerBlind')).not.toBeInTheDocument();
            fireEvent.change(label('status'), { target: { value: 'married' } });
            fireEvent.click(screen.getByLabelText('tax:household.partnerBlind'));
            fireEvent.change(label('studentLoan.plan'), { target: { value: 'plan2' } });
            fireEvent.click(label('studentLoan.postgraduate'));
            fireEvent.change(label('residence.status'), { target: { value: 'arrived' } });
            fireEvent.change(label('residence.arrivalDate'), { target: { value: '2025-09-01' } });
            fireEvent.click(label('residence.newcomer'));
            await save(onSaved);
            expect(householdService.yearOf('UK', '2025-26')).toMatchObject({
                blind: true, partnerBlind: true, studentLoan: { plan: 'plan2', postgraduate: true }, residence: { status: 'arrived', date: '2025-09-01', newcomer: true },
            });
        });

        it('offers only the plans repaid that year, and keeps no answer about them once removed', async () => {
            const onSaved = vi.fn();
            render(<HouseholdForm jurisdiction="UK" taxYear="2025-26" onSaved={onSaved} />);
            const plan = await screen.findByLabelText('tax:household.studentLoan.plan');
            expect([...plan.querySelectorAll('option')].map(({ value }) => value)).toEqual(['', 'plan1', 'plan2', 'plan4']);
            fireEvent.change(plan, { target: { value: 'plan1' } });
            fireEvent.change(plan, { target: { value: '' } });
            fireEvent.change(label('residence.status'), { target: { value: 'abroad' } });
            fireEvent.click(label('residence.allowances'));
            fireEvent.change(label('residence.status'), { target: { value: '' } });
            await save(onSaved);
            const saved = householdService.yearOf('UK', '2025-26');
            expect(saved).not.toHaveProperty('studentLoan');
            expect(saved).not.toHaveProperty('residence');
        });

        it('asks a French household none of this', async () => {
            render(<HouseholdForm jurisdiction="FR" taxYear="2025" onSaved={vi.fn()} />);
            await screen.findByLabelText('tax:household.birthDate');
            for (const key of ['blind', 'studentLoan.plan', 'residence.status']) expect(screen.queryByLabelText(`tax:household.${key}`)).not.toBeInTheDocument();
        });
    });
});
