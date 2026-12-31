/** « Prepare my return » (TGLA-384): the eight steps, taken up where the user left them. */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'fr', exists: () => false } }) }));
const auth = vi.hoisted(() => ({ profile: { jurisdiction: 'FR' } as object }));
vi.mock('../../../src/context/AuthContext', () => ({ useAuth: () => ({ user: { preferences: { fiscalProfile: auth.profile } } }) }));
vi.mock('../../../src/context/DataContext', () => ({ useData: () => ({ revision: 0 }) }));

import TaxPrepare from '../../../src/pages/TaxPrepare';
import { declarationService, type DeclarationProgress, type PreparedDeclaration } from '../../../src/services/tax/declaration/declarationService';
import { preparedDeclaration, salary } from '../helpers/declarationContext';

const withProgress = (over: Partial<DeclarationProgress>, statuses: Record<string, 'confirmed' | 'changed'> = {}): PreparedDeclaration => {
    const prepared = preparedDeclaration({ income: [salary(30000)] });
    return { ...prepared, progress: { ...prepared.progress, ...over, steps: prepared.progress.steps.map(step => ({ ...step, status: statuses[step.id] ?? 'todo' })) } };
};
const show = (url = '/tax/prepare?year=2025'): void => { render(<MemoryRouter initialEntries={[url]}><TaxPrepare /></MemoryRouter>); };
const current = (): string | null => document.querySelector('[aria-current="step"]')?.textContent ?? null;

describe('TaxPrepare', () => {
    beforeEach(() => { vi.restoreAllMocks(); auth.profile = { taxResidenceCountry: 'FR', jurisdiction: 'FR' }; });

    it('starts at the beginning for someone who never opened it', async () => {
        vi.spyOn(declarationService, 'load').mockResolvedValue(withProgress({ state: 'none' }));
        show();
        expect(await screen.findByText('tax:prepare.start.dates')).toBeInTheDocument();
        expect(current()).toContain('tax:prepare.steps.start');
        fireEvent.click(screen.getByText('tax:prepare.begin'));
        expect(await screen.findByText('tax:household.youTitle')).toBeInTheDocument();
    });

    it('opens on the first step that is not confirmed, or that changed since', async () => {
        vi.spyOn(declarationService, 'load').mockResolvedValue(withProgress({ state: 'started' }, { household: 'confirmed', documents: 'confirmed', income: 'changed', charges: 'confirmed' }));
        show();
        await waitFor(() => expect(current()).toContain('tax:prepare.steps.income'));
        expect(screen.getByText('tax:prepare.changed')).toBeInTheDocument();
    });

    it('confirms a step and goes to the next one', async () => {
        vi.spyOn(declarationService, 'load').mockResolvedValue(withProgress({ state: 'started' }, { household: 'confirmed', documents: 'confirmed', income: 'confirmed' }));
        const confirm = vi.spyOn(declarationService, 'confirm').mockResolvedValue(withProgress({ state: 'started' }));
        show();
        await waitFor(() => expect(current()).toContain('tax:prepare.steps.charges'));
        fireEvent.click(screen.getByText('tax:prepare.confirm'));
        await waitFor(() => expect(current()).toContain('tax:prepare.steps.checks'));
        expect(confirm).toHaveBeenCalledWith('2025', auth.profile, 'charges', true, 'own');
    });

    it('shows both returns of the year, and prepares the one that is picked (TGLA-388)', async () => {
        const own = withProgress({ state: 'started' }, { household: 'confirmed' });
        const returns: PreparedDeclaration['returns'] = [{ id: 'own', name: '', state: 'started', total: 100 }, { id: 'partner', name: 'Alix', state: 'none', total: 50 }];
        const load = vi.spyOn(declarationService, 'load').mockImplementation(async (_year, _profile, id) => ({ ...own, returnId: id ?? 'own', returns }));
        show();
        const mine = await screen.findByRole('button', { name: /tax:prepare\.returns\.own/ });
        expect(mine).toHaveAttribute('aria-pressed', 'true');
        fireEvent.click(screen.getByRole('button', { name: /tax:prepare\.returns\.partner/ }));
        await waitFor(() => expect(screen.getByRole('button', { name: /tax:prepare\.returns\.partner/ })).toHaveAttribute('aria-pressed', 'true'));
        expect(load).toHaveBeenLastCalledWith('2025', auth.profile, 'partner');
    });

    it('does not mention the returns when there is only one', async () => {
        vi.spyOn(declarationService, 'load').mockResolvedValue(withProgress({ state: 'none' }));
        show();
        await screen.findByText('tax:prepare.start.dates');
        expect(screen.queryByRole('button', { name: /tax:prepare\.returns/ })).not.toBeInTheDocument();
    });

    it('says so when the return cannot be prepared', async () => {
        vi.spyOn(declarationService, 'load').mockRejectedValue(new Error('no'));
        show();
        expect(await screen.findByText('tax:report.failed')).toBeInTheDocument();
    });

    it('asks for the tax country first', () => {
        auth.profile = {};
        show();
        expect(screen.getByText('tax:hub.profileRequired')).toBeInTheDocument();
    });
});
