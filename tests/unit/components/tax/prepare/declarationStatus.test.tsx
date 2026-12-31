/** State of the prepared return, on the declaration page (TGLA-384). */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, options?: { count?: number }) => (options?.count === undefined ? key : `${key}:${options.count}`), i18n: { language: 'fr' } }) }));
vi.mock('../../../../../src/context/DataContext', () => ({ useData: () => ({ revision: 0 }) }));

import { DeclarationStatus } from '../../../../../src/components/tax/prepare/DeclarationStatus';
import { declarationService, type DeclarationProgress } from '../../../../../src/services/tax/declaration/declarationService';
import { preparedDeclaration } from '../../../helpers/declarationContext';

const show = (over: Partial<DeclarationProgress>): void => {
    const prepared = preparedDeclaration();
    vi.spyOn(declarationService, 'load').mockResolvedValue({ ...prepared, progress: { ...prepared.progress, ...over } });
    render(<MemoryRouter><DeclarationStatus taxYear="2025" profile={{}} /></MemoryRouter>);
};

describe('DeclarationStatus', () => {
    beforeEach(() => vi.restoreAllMocks());

    it('says it is an estimate and how many points are left', async () => {
        show({ state: 'started', toCheck: 4 });
        expect(await screen.findByText('tax:prepare.state.toCheck:4')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'tax:prepare.state.resume' })).toHaveAttribute('href', '/tax/prepare?year=2025');
    });
    it('invites to start a return never opened', async () => {
        show({ state: 'none', toCheck: 0 });
        expect(await screen.findByText('tax:prepare.state.estimate')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'tax:prepare.title' })).toBeInTheDocument();
    });
    it('gives the day it was prepared', async () => {
        show({ state: 'ready', completedAt: '2026-04-20', toCheck: 0 });
        expect(await screen.findByText('tax:prepare.summary.ready')).toBeInTheDocument();
    });
    it('is ready only once both returns of the year are (TGLA-388)', async () => {
        const prepared = preparedDeclaration();
        vi.spyOn(declarationService, 'load').mockResolvedValue({
            ...prepared, progress: { ...prepared.progress, state: 'ready', completedAt: '2026-04-20' },
            returns: [{ id: 'before', name: '', state: 'ready', total: 0, completedAt: '2026-04-20' }, { id: 'after', name: '', state: 'started', total: 0 }],
        });
        render(<MemoryRouter><DeclarationStatus taxYear="2025" profile={{}} /></MemoryRouter>);
        expect(await screen.findByText('tax:prepare.state.returnsReady:1')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'tax:prepare.state.resume' })).toBeInTheDocument();
    });
});
