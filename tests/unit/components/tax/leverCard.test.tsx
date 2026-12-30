/** The date of a lever on its card (TGLA-402). */
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, params?: Record<string, unknown>) => (params?.date ? `${key} ${String(params.date)}` : key), i18n: { language: 'en', exists: () => false } }) }));
import { LeverCard } from '../../../../src/components/tax/LeverCard';

describe('LeverCard', () => {
    it('shows the last day to act, and nothing for a rule that is only good to know', () => {
        const lever = { id: 'x', category: 'losses' as const, when: { kind: 'before' as const, date: '2026-12-31' } };
        const { unmount } = render(<LeverCard lever={{ ...lever, status: 'check' }} currency="EUR" />);
        expect(screen.getByText(/tax:optimization\.when\.before December 31, 2026/)).toBeInTheDocument();
        unmount();
        render(<LeverCard lever={{ ...lever, status: 'info' }} currency="EUR" />);
        expect(screen.queryByText(/optimization\.when/)).not.toBeInTheDocument();
    });

    it('leads to the page that works it out', () => {
        render(<MemoryRouter><LeverCard lever={{ id: 'x', category: 'estate', status: 'info', page: '/tax/estate' }} currency="EUR" /></MemoryRouter>);
        expect(screen.getByRole('link', { name: 'tax:optimization.openPage' })).toHaveAttribute('href', '/tax/estate');
    });
});
