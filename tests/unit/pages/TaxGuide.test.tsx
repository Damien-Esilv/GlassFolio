/** The tax guide (TGLA-365): a subject leads to the page that works it out with the user's figures (TGLA-435). */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const auth = vi.hoisted(() => ({ country: 'FR' }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en', exists: () => true } }) }));
vi.mock('../../../src/context/AuthContext', () => ({ useAuth: () => ({ user: { preferences: { fiscalProfile: { jurisdiction: auth.country, taxResidenceCountries: [auth.country] } } } }) }));
import TaxGuide from '../../../src/pages/TaxGuide';

const linkOf = (country: string, url: string): string | null | undefined => {
    auth.country = country;
    cleanup();
    render(<MemoryRouter initialEntries={[url]}><TaxGuide /></MemoryRouter>);
    return screen.queryByRole('link', { name: 'tax:optimization.openPage' })?.getAttribute('href');
};

describe('TaxGuide', () => {
    afterEach(cleanup);

    it('opens the estate page from its subject, for the country of the profile', () => {
        expect(linkOf('FR', '/tax/guide?topic=frEstate')).toBe('/tax/estate');
        expect(linkOf('UK', '/tax/guide?topic=ukEstate')).toBe('/tax/estate');
        // The page would answer with French rules
        expect(linkOf('FR', '/tax/guide?country=UK&topic=ukEstate')).toBeUndefined();
        expect(linkOf('FR', '/tax/guide?topic=frWealthTax')).toBeUndefined();
    });
});
