/** « What if… » on the optimisation page: ask, compute, explain, and say why when it cannot (TGLA-400). */
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, params?: Record<string, unknown>) => (params?.amount ? `${key} ${String(params.amount)}` : key), i18n: { language: 'en', exists: () => true } }) }));
const service = vi.hoisted(() => ({ kinds: vi.fn(), knowsPartnerIncome: vi.fn(), simulate: vi.fn() }));
vi.mock('../../../../src/services/tax/whatIf/whatIfService', () => ({ whatIfService: service }));

import { WhatIfPanel } from '../../../../src/components/tax/WhatIfPanel';

const done = { status: 'done', kind: 'child', taxYear: '2026', currency: 'EUR', before: 3_000, after: 1_800, gain: 1_200, facts: [{ key: 'shares', params: { sharesBefore: 2, sharesAfter: 2.5 } }], officialUrl: 'https://www.service-public.gouv.fr/x' };
const show = (): void => { render(<MemoryRouter><WhatIfPanel taxYear="2026" profile={{}} /></MemoryRouter>); };
const compute = (): void => { fireEvent.click(screen.getByText('tax:whatIf.compute')); };

beforeEach(() => {
    service.kinds.mockReset().mockReturnValue(['union', 'child', 'retirement']);
    service.knowsPartnerIncome.mockReset().mockReturnValue(false);
    service.simulate.mockReset().mockResolvedValue(done);
});

describe('what if panel', () => {
    it('stays away when the country works nothing out', () => {
        service.kinds.mockReturnValue([]);
        const { container } = render(<MemoryRouter><WhatIfPanel taxYear="2026" profile={{}} /></MemoryRouter>);
        expect(container).toBeEmptyDOMElement();
    });

    it('sends what is asked and shows the difference with its reasons', async () => {
        show();
        fireEvent.click(screen.getByText('tax:whatIf.kinds.child.label'));
        fireEvent.change(screen.getByLabelText('tax:whatIf.children'), { target: { value: '2' } });
        compute();
        await waitFor(() => expect(service.simulate).toHaveBeenCalledWith('2026', {}, { kind: 'child', children: 2 }));
        expect(await screen.findByText('tax:whatIf.gain €1,200')).toBeInTheDocument();
        expect(screen.getByText('tax:whatIf.facts.shares')).toBeInTheDocument();
        expect(screen.getByText('tax:optimization.officialSource').closest('a')).toHaveAttribute('href', 'https://www.service-public.gouv.fr/x');
        // Another question: the former answer goes away
        fireEvent.click(screen.getByText('tax:whatIf.kinds.retirement.label'));
        expect(screen.queryByText('tax:whatIf.gain €1,200')).not.toBeInTheDocument();
    });

    it('asks the income of a partner only when the app does not know it', async () => {
        show();
        expect(screen.getByLabelText('tax:whatIf.partnerIncome')).toBeInTheDocument();
        fireEvent.change(screen.getByLabelText('tax:whatIf.partnerIncome'), { target: { value: '0' } });
        compute();
        await waitFor(() => expect(service.simulate).toHaveBeenCalledWith('2026', {}, { kind: 'union', partnerIncome: 0 }));
    });

    it('does not ask what is already known', async () => {
        service.knowsPartnerIncome.mockReturnValue(true);
        show();
        expect(screen.queryByLabelText('tax:whatIf.partnerIncome')).not.toBeInTheDocument();
        compute();
        await waitFor(() => expect(service.simulate).toHaveBeenCalledWith('2026', {}, { kind: 'union' }));
    });

    it('says what it costs, and what is missing to answer', async () => {
        service.simulate.mockResolvedValueOnce({ ...done, before: 0, after: 300, gain: -300 }).mockResolvedValueOnce({ status: 'blocked', reason: 'incomeMissing' }).mockRejectedValueOnce(new Error('no'));
        show();
        fireEvent.click(screen.getByText('tax:whatIf.kinds.child.label'));
        compute();
        expect(await screen.findByText('tax:whatIf.cost €300')).toBeInTheDocument();
        compute();
        expect(await screen.findByText('tax:whatIf.blocked.incomeMissing')).toBeInTheDocument();
        expect(screen.getByText('tax:whatIf.complete').closest('a')).toHaveAttribute('href', '/tax/prepare?year=2026');
        compute();
        expect(await screen.findByText('tax:report.failed')).toBeInTheDocument();
    });
});
