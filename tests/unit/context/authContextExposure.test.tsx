import React from 'react';
import { describe, it, expect } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import '../../../src/i18n';
import { useAuth } from '../../../src/context/AuthContext';
import { AuthProvider } from '../../../src/context/AuthProvider';
import { demoData } from '../../../src/services/demoData';
import { userRepository } from '../../../src/services/repositories';
import { LocalAuthProvider } from '../../../src/services/security/authService';
import { vaultService } from '../../../src/services/security/vaultService';
import { changeFiscalProfile } from '../../../src/services/tax/fiscalProfileStore';

/** Pages destructure these from useAuth(): a function missing from the provider value only fails at runtime. */
describe('AuthProvider value', () => {
    it('exposes the functions the Google callback page relies on', () => {
        let exposed: ReturnType<typeof useAuth> | undefined;
        const Probe: React.FC = () => {
            exposed = useAuth();
            return null;
        };
        render(
            <MemoryRouter>
                <AuthProvider>
                    <Probe />
                </AuthProvider>
            </MemoryRouter>
        );
        expect(typeof exposed?.loadUserFromRepo).toBe('function');
        expect(typeof exposed?.handleGoogleCallback).toBe('function');
        expect(typeof exposed?.cancelSecondFactor).toBe('function');
    });
});

describe('who reads the session (TGLA-448)', () => {
    it('is drawn again when the session changes, and only then; its functions stay the same', async () => {
        localStorage.clear();
        await vaultService.resetVault();
        await new LocalAuthProvider().signUp('session@example.test', 'Session-Profile-Key-2026!#xx', 'Session');
        const seen: ReturnType<typeof useAuth>[] = [];
        const Probe = React.memo(function Probe() {
            seen.push(useAuth());
            return null;
        });
        const session = (): ReturnType<typeof useAuth> => seen[seen.length - 1];
        const App = (): React.ReactElement => <MemoryRouter><AuthProvider><Probe /></AuthProvider></MemoryRouter>;
        const functions = (): Record<string, unknown> => Object.fromEntries(Object.entries(session()).filter(([, member]) => typeof member === 'function'));
        const view = render(<App />);
        await waitFor(() => expect(session().user?.email).toBe('session@example.test'));
        await waitFor(() => expect(session().isLoading).toBe(false));

        const before = seen.length;
        view.rerender(<App />);
        expect(seen).toHaveLength(before);

        const known = functions();
        await act(() => session().updateProfile({ name: 'Renamed' }));
        expect(session().user?.name).toBe('Renamed');
        expect(seen).toHaveLength(before + 1);
        expect(functions()).toEqual(known);
    });
});

describe('the profile of the session', () => {
    it('follows a tax country chosen by an AI tool', async () => {
        localStorage.clear();
        await vaultService.resetVault();
        await new LocalAuthProvider().signUp('session@example.test', 'Session-Profile-Key-2026!#xx', 'Session');
        let session: ReturnType<typeof useAuth> | undefined;
        const Probe: React.FC = () => {
            session = useAuth();
            return null;
        };
        render(
            <MemoryRouter>
                <AuthProvider>
                    <Probe />
                </AuthProvider>
            </MemoryRouter>
        );
        await act(async () => { await session?.loadUserFromRepo(); });
        await waitFor(() => expect(session?.user?.email).toBe('session@example.test'));
        await act(async () => { await changeFiscalProfile(current => ({ ...current, jurisdiction: 'UK', subdivisionId: 'wales' })); });
        expect(session?.user?.preferences?.fiscalProfile).toMatchObject({ jurisdiction: 'UK', subdivisionId: 'wales' });
        expect(session?.user?.email).toBe('session@example.test');
    });

    it('has the data of the demo when another tab replaced the account by it', async () => {
        localStorage.clear();
        await vaultService.resetVault();
        await vaultService.setup('password', { isDemo: true });
        await userRepository.saveUser({ id: 'demo-123', name: 'Thomas Martin', email: 'demo@glassfolio.com', xp: 0, level: 1 });
        expect(demoData()).toBeNull();
        let session: ReturnType<typeof useAuth> | undefined;
        const Probe: React.FC = () => {
            session = useAuth();
            return null;
        };
        render(
            <MemoryRouter>
                <AuthProvider>
                    <Probe />
                </AuthProvider>
            </MemoryRouter>
        );
        await waitFor(() => expect(session?.user?.id).toBe('demo-123'));
        expect(demoData()).not.toBeNull();
    });
});
