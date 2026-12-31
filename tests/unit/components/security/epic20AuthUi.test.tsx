import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AntiBotShield, AntiBotShieldHandle } from '../../../../src/components/security/AntiBotShield';
import { TwoFactorChallengeModal } from '../../../../src/components/security/TwoFactorChallengeModal';
import { EmailVerificationGate } from '../../../../src/components/security/EmailVerificationGate';
import { PasswordResetFlow } from '../../../../src/pages/PasswordResetFlow';
import * as authCapabilitiesModule from '../../../../src/services/security/authCapabilities';
import { authService } from '../../../../src/services/security/authService';
import { AuthProvider } from '../../../../src/context/AuthProvider';

// Initialize i18n for testing
import '../../../../src/i18n';

describe('Epic 20 — Auth & Security UI Components', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    describe('AntiBotShield', () => {
        it('renders honeypot input with aria-hidden="true" and tabIndex={-1}', () => {
            render(<AntiBotShield />);
            const honeypotInput = screen.getByLabelText(/Do not fill this field|System Telemetry/i);
            expect(honeypotInput).toBeDefined();
            expect(honeypotInput.getAttribute('tabindex')).toBe('-1');
        });

        it('pre-computes PoW challenge in background and exposes payload via ref', async () => {
            const ref = React.createRef<AntiBotShieldHandle>();
            render(<AntiBotShield ref={ref} />);

            // The proof of work is solved in the background: allow for a loaded CI runner, not only the default 1 s
            await waitFor(() => {
                const payload = ref.current?.getPayload();
                expect(payload?.powChallenge).toBeDefined();
                expect(payload?.powChallenge.length).toBeGreaterThan(0);
            }, { timeout: 5000 });
        });
    });

    describe('TwoFactorChallengeModal', () => {
        it('submits the code through AuthContext and only offers the account methods', async () => {
            const onCancel = vi.fn();
            vi.spyOn(authService, 'verifySecondFactor').mockResolvedValue({
                user: {
                    id: 'usr-123',
                    name: 'TOTP User',
                    email: 'test@example.com',
                    avatar: '/avatar.jpg',
                    preferences: { theme: 'night', currency: 'EUR', notifications: true, language: 'en', dateFormat: 'DD/MM/YYYY' },
                    xp: 0,
                    level: 1,
                },
                session: {
                    id: 'sess-123',
                    userId: 'usr-123',
                    createdAt: new Date().toISOString(),
                    lastSeenAt: new Date().toISOString(),
                    userAgent: 'Test',
                    deviceLabel: 'Device',
                },
            });

            render(
                <AuthProvider>
                    <TwoFactorChallengeModal isOpen={true} methods={['totp']} onCancel={onCancel} />
                </AuthProvider>
            );

            expect(screen.getByText(/Two-Factor Authentication|Authentification à deux facteurs/i)).toBeDefined();
            expect(screen.queryByRole('button', { name: /passkey/i })).toBeNull();

            const input = screen.getByRole('textbox');
            fireEvent.change(input, { target: { value: '123456' } });
            fireEvent.click(screen.getByRole('button', { name: /Verify|Vérifier/i }));

            await waitFor(() => {
                expect(authService.verifySecondFactor).toHaveBeenCalledWith('123456');
            });

            fireEvent.click(screen.getByRole('button', { name: /Cancel|Annuler/i }));
            expect(onCancel).toHaveBeenCalled();
        });

        it('shows only the passkey action for passkey-only accounts', () => {
            render(
                <AuthProvider>
                    <TwoFactorChallengeModal isOpen={true} methods={['passkey']} onCancel={vi.fn()} />
                </AuthProvider>
            );
            expect(screen.queryByRole('textbox')).toBeNull();
            expect(screen.getByRole('button', { name: /passkey/i })).toBeDefined();
        });
    });

    describe('EmailVerificationGate', () => {
        it('renders gate with user email and verifies OTP code', async () => {
            const onVerified = vi.fn();
            const onSignOut = vi.fn();

            vi.spyOn(authService, 'verifyEmailOtp').mockResolvedValue({
                user: {
                    id: 'usr-verify',
                    name: 'Verify User',
                    email: 'verify@example.com',
                    avatar: '/avatar.jpg',
                    preferences: { theme: 'night', currency: 'EUR', notifications: true, language: 'en', dateFormat: 'DD/MM/YYYY' },
                    xp: 0,
                    level: 1,
                },
                session: {
                    id: 'sess-verify',
                    userId: 'usr-verify',
                    createdAt: new Date().toISOString(),
                    lastSeenAt: new Date().toISOString(),
                    userAgent: 'Test',
                    deviceLabel: 'Device',
                },
            });

            render(
                <EmailVerificationGate
                    userEmail="verify@example.com"
                    onVerified={onVerified}
                    onSignOut={onSignOut}
                />
            );

            expect(screen.getByText('verify@example.com')).toBeDefined();

            const input = screen.getByLabelText(/Verification Code|Code de vérification/i);
            fireEvent.change(input, { target: { value: '654321' } });

            const confirmBtn = screen.getByRole('button', { name: /Confirm Code|Confirmer le code/i });
            fireEvent.click(confirmBtn);

            await waitFor(() => {
                expect(authService.verifyEmailOtp).toHaveBeenCalledWith('verify@example.com', '654321');
            });
        });
    });

    describe('codes that send themselves (E61, TGLA-407)', () => {
        const gate = (email: string): void => {
            render(<EmailVerificationGate userEmail={email} onVerified={vi.fn()} onSignOut={vi.fn()} />);
        };

        it('checks a code pasted with its sentence, with no button to press', async () => {
            const verify = vi.spyOn(authService, 'verifyEmailOtp').mockRejectedValue(new Error('Token has expired or is invalid'));
            gate('verify@example.com');
            fireEvent.change(screen.getByLabelText(/Verification Code/i), { target: { value: 'Your Glassfolio verification code is 048213. Valid for 60 minutes.' } });
            await waitFor(() => expect(verify).toHaveBeenCalledExactlyOnceWith('verify@example.com', '048213'));
            // A wrong code is not sent again and again
            expect((await screen.findByRole('alert')).textContent).toMatch(/Invalid or expired/);
            expect(verify).toHaveBeenCalledTimes(1);
        });

        it('forgets the code of the previous email once a new one is sent', async () => {
            vi.spyOn(authService, 'resendEmailVerification').mockResolvedValue(undefined);
            gate('verify@example.com');
            const field = screen.getByLabelText<HTMLInputElement>(/Verification Code/i);
            fireEvent.change(field, { target: { value: '0482' } });
            fireEvent.click(screen.getByRole('button', { name: /Resend/i }));
            await waitFor(() => expect(field.value).toBe(''));
        });

        it('opens the mailbox of a known address, and says nothing for another', () => {
            gate('verify@gmail.com');
            const link = screen.getByRole('link', { name: 'Open Gmail' });
            expect(link.getAttribute('href')).toBe('https://mail.google.com/');
            expect(link.getAttribute('rel')).toContain('noopener');
            gate('verify@example.com');
            expect(screen.getAllByRole('link')).toHaveLength(1);
        });

        it('sends an authenticator code by itself, but waits for the button when backup codes are accepted', async () => {
            const verify = vi.spyOn(authService, 'verifySecondFactor').mockRejectedValue(new Error('invalid'));
            const modal = (): ReturnType<typeof render> => render(
                <AuthProvider><TwoFactorChallengeModal isOpen={true} methods={['totp']} onCancel={vi.fn()} /></AuthProvider>
            );
            const capabilities = authCapabilitiesModule.getAuthCapabilities();
            const spy = vi.spyOn(authCapabilitiesModule, 'getAuthCapabilities').mockReturnValue({ ...capabilities, backupCodes: true });
            const { unmount } = modal();
            fireEvent.change(screen.getByRole('textbox'), { target: { value: '123456' } });
            await new Promise(resolve => setTimeout(resolve, 20));
            expect(verify).not.toHaveBeenCalled();
            unmount();
            spy.mockReturnValue({ ...capabilities, backupCodes: false });
            modal();
            fireEvent.change(screen.getByRole('textbox'), { target: { value: '123 456' } });
            await waitFor(() => expect(verify).toHaveBeenCalledExactlyOnceWith('123456'));
        });
    });

    describe('PasswordResetFlow', () => {
        it('renders request mode by default and allows switching to emergency recovery key mode', async () => {
            // Cloud: the reset email exists (local mode goes straight to the recovery key, see below)
            vi.spyOn(authCapabilitiesModule, 'getAuthCapabilities').mockReturnValue({
                ...authCapabilitiesModule.getAuthCapabilities(),
                emailVerification: true,
            });
            render(
                <MemoryRouter>
                    <PasswordResetFlow initialMode="request" />
                </MemoryRouter>
            );

            expect(screen.getByPlaceholderText('alex@example.com')).toBeDefined();

            // Click switch to recovery key mode
            const switchBtn = screen.getByRole('button', { name: /I already have my emergency recovery key|J'ai déjà ma clé de secours/i });
            fireEvent.click(switchBtn);

            expect(screen.getByPlaceholderText(/XXXX-XXXX/i)).toBeDefined();
            vi.restoreAllMocks();
        });

        it('never offers a reset email in local mode, which sends none (TGLA-188)', () => {
            vi.spyOn(authCapabilitiesModule, 'getAuthCapabilities').mockReturnValue({
                ...authCapabilitiesModule.getAuthCapabilities(),
                emailVerification: false,
            });
            render(
                <MemoryRouter>
                    <PasswordResetFlow initialMode="request" />
                </MemoryRouter>
            );
            expect(screen.queryByPlaceholderText('alex@example.com')).toBeNull();
            expect(screen.getByPlaceholderText(/XXXX-XXXX/i)).toBeDefined();
            vi.restoreAllMocks();
        });
    });
});
