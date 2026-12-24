/** The tax hub leads to « Prepare my return » first (TGLA-384). */
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'fr' } }) }));
vi.mock('../../../src/context/AuthContext', () => ({ useAuth: () => ({ user: { preferences: {} } }) }));

import TaxHub from '../../../src/pages/TaxHub';

describe('TaxHub', () => {
    it('offers to prepare the return before the three other pages', () => {
        render(<MemoryRouter><TaxHub /></MemoryRouter>);
        expect(screen.getAllByRole('heading', { level: 2 }).map(({ textContent }) => textContent).filter(text => text?.includes('.cards.'))).toEqual(
            ['prepare', 'declaration', 'optimization', 'guide'].map(id => `tax:hub.cards.${id}.title`),
        );
    });
});
