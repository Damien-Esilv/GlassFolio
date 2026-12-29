import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import i18n from '../../../../src/i18n';

vi.mock('../../../../src/context/AuthContext', () => ({
    useAuth: () => ({ user: { id: 'u1', email: 'demo@example.com', name: 'Demo' }, lockVault: vi.fn() }),
}));

import { SecuritySettingsTab } from '../../../../src/components/security/SecuritySettingsTab';
import { NOT_ME_ACTION_PATH } from '../../../../src/services/security/securityAlerts';

const Where: React.FC = () => <output data-testid="location">{useLocation().search}</output>;

describe('Settings > Security opens "It wasn\'t me?" from its link (E36, TGLA-316)', () => {
    beforeEach(async () => {
        await i18n.changeLanguage('fr');
    });

    it('opens the dialog from the notification and email link, and drops the parameter when closed', async () => {
        render(
            <MemoryRouter initialEntries={[NOT_ME_ACTION_PATH]}>
                <SecuritySettingsTab />
                <Where />
            </MemoryRouter>,
        );
        expect(await screen.findByRole('dialog', { name: 'Ce n’était pas moi' })).toBeInTheDocument();

        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Changer mon mot de passe' }));
        });
        expect(screen.queryByTestId('not-me-dialog')).toBeNull();
        expect(screen.getByTestId('location').textContent).toBe('?tab=security');
        // the password change of the same tab takes over
        expect(screen.getAllByRole('heading', { level: 2 }).some(h => /mot de passe/i.test(h.textContent ?? ''))).toBe(true);
    });

    it('stays closed on a plain visit to the tab', async () => {
        render(
            <MemoryRouter initialEntries={['/settings?tab=security']}>
                <SecuritySettingsTab />
            </MemoryRouter>,
        );
        await act(async () => undefined);
        expect(screen.queryByTestId('not-me-dialog')).toBeNull();
    });
});
