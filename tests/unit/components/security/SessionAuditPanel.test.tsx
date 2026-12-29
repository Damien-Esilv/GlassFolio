import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { SessionAuditPanel } from '../../../../src/components/security/SessionAuditPanel';
import { auditLogService, AuditLogEntry } from '../../../../src/services/security/auditLogService';

vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string) => key,
    }),
}));

const authMock = vi.hoisted(() => ({ authService: {} as { signOutOtherSessions?: () => Promise<void> } }));
vi.mock('../../../../src/services/security/authService', () => authMock);

vi.mock('../../../../src/services/security/auditLogService', () => ({
    auditLogService: {
        getEntries: vi.fn(),
        clear: vi.fn(),
    },
}));

const mockEntries: AuditLogEntry[] = [
    {
        id: '1',
        timestamp: '2023-01-01T12:00:00Z',
        event: 'auth_login',
        severity: 'info',
        details: 'Login successful',
    },
    {
        id: '2',
        timestamp: '2023-01-01T12:05:00Z',
        event: 'login_failed',
        severity: 'warning',
        details: 'Invalid password',
    },
    {
        id: '3',
        timestamp: '2023-01-01T12:10:00Z',
        event: 'lockout_triggered',
        severity: 'critical',
    },
];

describe('SessionAuditPanel', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(auditLogService.getEntries).mockResolvedValue(mockEntries);
        window.confirm = vi.fn().mockReturnValue(true);
    });

    it('renders the panel and loads entries on mount', async () => {
        render(<SessionAuditPanel />);

        expect(screen.getByText('security:audit.title')).toBeInTheDocument();
        expect(screen.getByText('security:audit.subtitle')).toBeInTheDocument();

        await waitFor(() => {
            expect(auditLogService.getEntries).toHaveBeenCalledWith(50);
            expect(screen.getByText('security:audit.events.auth_login')).toBeInTheDocument();
            expect(screen.getByText('security:audit.events.login_failed')).toBeInTheDocument();
            expect(screen.getByText('security:audit.events.lockout_triggered')).toBeInTheDocument();
        });
    });

    it('renders empty state when there are no events', async () => {
        vi.mocked(auditLogService.getEntries).mockResolvedValue([]);
        render(<SessionAuditPanel />);

        await waitFor(() => {
            expect(screen.getByText('security:audit.noEvents')).toBeInTheDocument();
        });
    });

    it('filters entries by severity', async () => {
        render(<SessionAuditPanel />);

        await waitFor(() => {
            expect(screen.getByText('security:audit.events.auth_login')).toBeInTheDocument();
        });

        const select = screen.getByRole('combobox');
        fireEvent.change(select, { target: { value: 'warning' } });

        expect(screen.queryByText('security:audit.events.auth_login')).not.toBeInTheDocument();
        expect(screen.getByText('security:audit.events.login_failed')).toBeInTheDocument();
        expect(screen.queryByText('security:audit.events.lockout_triggered')).not.toBeInTheDocument();
    });

    it('clears audit logs when confirmed', async () => {
        render(<SessionAuditPanel />);

        await waitFor(() => {
            expect(screen.getByText('security:audit.events.auth_login')).toBeInTheDocument();
        });

        const clearButton = screen.getByTitle('security:audit.clearButton');
        fireEvent.click(clearButton);

        expect(window.confirm).toHaveBeenCalledWith('security:audit.clearConfirm');

        await waitFor(() => {
            expect(auditLogService.clear).toHaveBeenCalled();
            expect(auditLogService.getEntries).toHaveBeenCalledTimes(2);
        });
    });

    it('does not clear audit logs when user cancels confirmation', async () => {
        window.confirm = vi.fn().mockReturnValue(false);
        render(<SessionAuditPanel />);

        await waitFor(() => {
            expect(screen.getByText('security:audit.events.auth_login')).toBeInTheDocument();
        });

        const clearButton = screen.getByTitle('security:audit.clearButton');
        fireEvent.click(clearButton);

        expect(window.confirm).toHaveBeenCalledWith('security:audit.clearConfirm');
        expect(auditLogService.clear).not.toHaveBeenCalled();
    });

    describe('sign out other devices (E27, TGLA-309)', () => {
        beforeEach(() => {
            vi.mocked(auditLogService.getEntries).mockResolvedValue([]);
        });

        it('is hidden for a local vault, which has no remote session', async () => {
            delete authMock.authService.signOutOtherSessions;
            render(<SessionAuditPanel />);
            await waitFor(() => expect(auditLogService.getEntries).toHaveBeenCalled());
            expect(screen.queryByTestId('sign-out-others')).not.toBeInTheDocument();
        });

        it('asks for confirmation, then signs the other devices out', async () => {
            const signOut = vi.fn().mockResolvedValue(undefined);
            authMock.authService.signOutOtherSessions = signOut;
            render(<SessionAuditPanel />);

            fireEvent.click(screen.getByText('security:sessions.signOutOthers'));
            expect(signOut).not.toHaveBeenCalled();
            expect(screen.getByText('security:sessions.signOutOthersConfirm')).toBeInTheDocument();

            fireEvent.click(screen.getByText('security:sessions.signOutOthersConfirmButton'));
            await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('security:sessions.signOutOthersDone'));
            expect(signOut).toHaveBeenCalledTimes(1);
        });

        it('can be cancelled without signing anything out', () => {
            const signOut = vi.fn();
            authMock.authService.signOutOtherSessions = signOut;
            render(<SessionAuditPanel />);
            fireEvent.click(screen.getByText('security:sessions.signOutOthers'));
            fireEvent.click(screen.getByText('common:actions.cancel'));
            expect(signOut).not.toHaveBeenCalled();
            expect(screen.queryByText('security:sessions.signOutOthersConfirm')).not.toBeInTheDocument();
        });
    });
});
