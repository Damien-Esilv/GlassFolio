import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import i18n from '../../../../src/i18n';
import { NotMeDialog } from '../../../../src/components/security/NotMeDialog';
import { authService } from '../../../../src/services/security/authService';

describe('<NotMeDialog /> (E36, TGLA-316)', () => {
    beforeEach(async () => {
        await i18n.changeLanguage('fr');
        vi.restoreAllMocks();
    });

    it('renders nothing while closed', () => {
        render(<NotMeDialog isOpen={false} onClose={vi.fn()} onChangePassword={vi.fn()} />);
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('signs the other devices out, then hands over to the password change', async () => {
        const signOut = vi.fn().mockResolvedValue(undefined);
        Object.assign(authService, { signOutOtherSessions: signOut });
        const onChangePassword = vi.fn();
        render(<NotMeDialog isOpen onClose={vi.fn()} onChangePassword={onChangePassword} />);

        expect(screen.getByRole('dialog', { name: 'Ce n’était pas moi' })).toBeInTheDocument();
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Déconnecter/ }));
        });
        expect(signOut).toHaveBeenCalledTimes(1);
        expect(screen.getByRole('status')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /Changer mon mot de passe/ }));
        expect(onChangePassword).toHaveBeenCalledTimes(1);
    });

    it('shows the error and lets the user retry, and closes with Escape', async () => {
        Object.assign(authService, { signOutOtherSessions: vi.fn().mockRejectedValue(new Error('network')) });
        const onClose = vi.fn();
        render(<NotMeDialog isOpen onClose={onClose} onChangePassword={vi.fn()} />);
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Déconnecter/ }));
        });
        expect(screen.getByRole('alert')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Déconnecter/ })).not.toBeDisabled();

        fireEvent.keyDown(document, { key: 'Escape' });
        expect(onClose).toHaveBeenCalled();
    });
});
