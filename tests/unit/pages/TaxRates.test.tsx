/** « Rates used » (TGLA-393): every rate with its source, what changed since, and how the user decides or corrects. */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../src/services/db', async original => ({ ...(await original<object>()), delay: () => Promise.resolve(), isRealUserVaultActive: () => true }));
const auth = vi.hoisted(() => ({ profile: {} as object }));
vi.mock('../../../src/context/AuthContext', () => ({ useAuth: () => ({ user: { preferences: { fiscalProfile: auth.profile } } }) }));
const effect = vi.hoisted(() => ({ of: vi.fn() }));
vi.mock('../../../src/services/tax/rateEffect', () => ({ rateEffect: effect.of }));

import i18n from '../../../src/i18n';
import '../../../src/services/tax/taxI18n';
import { TaxRegistryBadge } from '../../../src/components/tax/TaxRegistryBadge';
import TaxRates from '../../../src/pages/TaxRates';
import { resolveRegistryEntry } from '../../../src/services/tax/registry/loadRegistry';
import { writeRates, type RateChange } from '../../../src/services/tax/registry/rateCorrections';
import { taxRateService } from '../../../src/services/tax/registry/taxRateService';

const FR = { jurisdiction: 'FR', byJurisdiction: { FR: { fiscalShares: 1, hasOpted2OP: false } } };
const change = (over: Partial<RateChange> = {}): RateChange => ({
    id: 'official:FR:2026:crypto.exemptionThreshold', jurisdiction: 'FR', taxYear: '2026', path: 'crypto.exemptionThreshold', origin: 'official', state: 'proposed',
    value: 350, previous: 305, sourceUrl: 'https://api.fr.openfisca.org/latest/parameter/x', effectiveFrom: '2026-01-01', recordedAt: '2026-12-24T10:00:00.000Z', ...over,
});
const threshold = (): unknown => resolveRegistryEntry('FR', '2026')!.entry.params.crypto.exemptionThreshold.value;
const show = async (url = '/tax/rates?year=2026'): Promise<void> => {
    await act(async () => { render(<MemoryRouter initialEntries={[url]}><TaxRates /></MemoryRouter>); });
};

beforeEach(async () => {
    localStorage.clear();
    auth.profile = FR;
    effect.of.mockReset().mockResolvedValue({ without: 1200, with: 1150 });
    vi.spyOn(taxRateService, 'check').mockResolvedValue({ state: 'recent', applied: 0, proposed: 0, failed: 0 });
    await i18n.changeLanguage('en');
});
afterEach(() => vi.restoreAllMocks());

describe('TaxRates', () => {
    it('shows each rate with its value, its source and whether the app follows it', async () => {
        await show();
        const row = screen.getByText('Sales of the year exempt up to').closest('li')!;
        expect(within(row).getByText('€305')).toBeInTheDocument();
        expect(within(row).getByRole('link')).toHaveAttribute('href', expect.stringMatching(/^https:/));
        expect(within(screen.getByText('Income tax part').closest('li')!).getByText('Followed automatically')).toBeInTheDocument();
        expect(screen.getByText('12.8%')).toBeInTheDocument();
        expect(screen.getByText(/^\d+ values out of \d+ are followed automatically/)).toBeInTheDocument();
    });

    it('asks before a change, with the old value, the new one, the source and the effect on the tax', async () => {
        writeRates({ items: [change()] });
        await show();
        const card = screen.getByRole('article', { name: /Sales of the year exempt up to/ });
        expect(card).toHaveTextContent('€305');
        expect(card).toHaveTextContent('€350');
        await waitFor(() => expect(card).toHaveTextContent('€1,200'));
        expect(card).toHaveTextContent('€1,150');
        await act(async () => { fireEvent.click(within(card).getByRole('button', { name: 'Use the new rate' })); });
        expect(threshold()).toBe(350);
        await act(async () => { fireEvent.click(within(screen.getByRole('article')).getByRole('button', { name: 'Undo' })); });
        expect(threshold()).toBe(305);
        expect(screen.queryByRole('article')).toBeNull();
    });

    it('asks for the figure when the source only says that it changed', async () => {
        auth.profile = { jurisdiction: 'UK', byJurisdiction: { UK: {} } };
        writeRates({ items: [change({ id: 'official:UK:2026-27:dividends.allowance', jurisdiction: 'UK', taxYear: '2026-27', path: 'dividends.allowance', value: undefined, previous: 500, sourceUrl: 'https://www.gov.uk/tax-on-dividends' })] });
        await show('/tax/rates?year=2026-27');
        const card = screen.getByRole('article');
        expect(within(card).queryByRole('button', { name: 'Use the new rate' })).toBeNull();
        fireEvent.click(within(card).getByRole('button', { name: 'Enter the new figure' }));
        fireEvent.change(screen.getByLabelText('New value (£)'), { target: { value: '400' } });
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
        expect(resolveRegistryEntry('UK', '2026-27')!.entry.params.dividends.allowance.value).toBe(400);
    });

    it('corrects any rate by hand, with its source', async () => {
        await show();
        fireEvent.click(screen.getByRole('button', { name: 'Correct: Sales of the year exempt up to' }));
        fireEvent.change(screen.getByLabelText('New value (€)'), { target: { value: '400' } });
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
        expect(screen.getByRole('alert')).toHaveTextContent('https://');
        fireEvent.change(screen.getByLabelText('Address of the official page'), { target: { value: 'https://www.legifrance.gouv.fr/a-page-whose-address-is-longer-than-eighty-characters-in-all-as-they-often-are' } });
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
        expect(threshold()).toBe(400);
        expect(screen.getByRole('article')).toHaveTextContent('Corrected by you');
    });

    it('corrects a percentage and a scale row by row', async () => {
        await show();
        fireEvent.click(screen.getByRole('button', { name: 'Correct: Income tax part' }));
        expect(screen.getByLabelText('New value (%)')).toHaveValue('12.8');
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        fireEvent.click(screen.getByRole('button', { name: 'Correct: Scale, for one share' }));
        const starts = screen.getAllByLabelText(/^From \(€\)/);
        const rates = screen.getAllByLabelText(/^Rate \(%\)/);
        expect([starts.length, rates.length]).toEqual([4, 5]);
        fireEvent.change(starts[0], { target: { value: '12000' } });
        fireEvent.change(screen.getByLabelText('Address of the official page'), { target: { value: 'https://www.legifrance.gouv.fr/x' } });
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
        expect((resolveRegistryEntry('FR', '2026')!.entry.params.incomeTax.brackets.value).slice(0, 2)).toMatchObject([{ from: 0, to: 12000, rate: 0 }, { from: 12000, rate: 0.11 }]);
    });

    it('checks on demand, says what happened, and can stop checking by itself', async () => {
        await show();
        const check = vi.mocked(taxRateService.check).mockResolvedValue({ state: 'unreachable', applied: 0, proposed: 0, failed: 60 });
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Check now' })); });
        expect(check).toHaveBeenLastCalledWith('FR', { force: true });
        expect(screen.getByRole('status')).toHaveTextContent('did not answer');
        const toggle = screen.getByRole('switch');
        expect(toggle).toBeChecked();
        await act(async () => { fireEvent.click(toggle); });
        expect(taxRateService.status('FR').automatic).toBe(false);
        expect(screen.getByRole('switch')).not.toBeChecked();
    });

    it('sends to the tax profile while no country is chosen', async () => {
        auth.profile = {};
        await show('/tax/rates');
        expect(screen.queryByRole('button', { name: 'Check now' })).toBeNull();
        expect(screen.getByRole('button', { name: i18n.t('tax:hub.goToSettings') })).toBeInTheDocument();
    });
});

describe('TaxRegistryBadge', () => {
    const badge = async (): Promise<void> => { await act(async () => { render(<MemoryRouter><TaxRegistryBadge jurisdiction="FR" taxYear="2026" /></MemoryRouter>); }); };

    it('starts the weekly check and leads to the rates', async () => {
        await badge();
        expect(taxRateService.check).toHaveBeenCalledWith('FR');
        fireEvent.click(screen.getByRole('button'));
        expect(screen.getByRole('link', { name: 'See every rate used' })).toHaveAttribute('href', '/tax/rates?year=2026');
    });

    it('says how many rates changed, and how many wait for an answer', async () => {
        writeRates({ items: [change(), change({ id: 'official:FR:2026:pea.depositCap', path: 'pea.depositCap', value: 151000, previous: 150000, state: 'applied' })] });
        await badge();
        expect(screen.getByRole('link', { name: '1 rate to confirm' })).toHaveAttribute('href', '/tax/rates?year=2026');
        expect(screen.getByRole('link', { name: '1 rate updated' })).toBeInTheDocument();
        await act(async () => { await taxRateService.dismiss(change().id); });
        expect(screen.queryByRole('link', { name: '1 rate to confirm' })).toBeNull();
    });
});
