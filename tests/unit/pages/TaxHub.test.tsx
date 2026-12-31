/** The tax hub leads to « Prepare my return » first (TGLA-384), and to the inheritance (TGLA-433). */
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'fr' } }) }));
vi.mock('../../../src/context/AuthContext', () => ({ useAuth: () => ({ user: { preferences: {} } }) }));
vi.mock('../../../src/context/DataContext', () => ({ useData: () => ({ revision: 0 }) }));

import TaxHub from '../../../src/pages/TaxHub';

describe('TaxHub', () => {
    it('offers to prepare the return before the other pages', () => {
        render(<MemoryRouter><TaxHub /></MemoryRouter>);
        expect(screen.getAllByRole('heading', { level: 2 }).map(({ textContent }) => textContent).filter(text => text?.includes('.cards.'))).toEqual(
            ['prepare', 'declaration', 'optimization', 'estate', 'guide'].map(id => `tax:hub.cards.${id}.title`),
        );
    });
});
