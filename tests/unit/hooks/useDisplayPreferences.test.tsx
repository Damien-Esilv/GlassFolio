/** The theme and the language on screen: those of the visitor, then those of the person signed in (TGLA-443). */
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../../src/i18n';
import { useDisplayPreferences } from '../../../src/hooks/useDisplayPreferences';
import { getSyncedPublicLanguage, setSyncedPublicLanguage, setSyncedPublicTheme } from '../../../src/services/storage/publicPreferencesSync';

type Preferences = Parameters<typeof useDisplayPreferences>[0];

const onScreen = (): string | null => document.documentElement.getAttribute('data-theme');

/** The system setting, that the user changes while the app is open */
function systemTheme(dark: boolean): { change: (dark: boolean) => void } {
    const listeners = new Set<(event: MediaQueryListEvent) => void>();
    const query = { matches: dark, addEventListener: (_: string, listener: (event: MediaQueryListEvent) => void) => listeners.add(listener), removeEventListener: (_: string, listener: (event: MediaQueryListEvent) => void) => listeners.delete(listener) };
    vi.spyOn(window, 'matchMedia').mockReturnValue(query as unknown as MediaQueryList);
    return { change: matches => listeners.forEach(listener => listener({ matches } as MediaQueryListEvent)) };
}

describe('useDisplayPreferences', () => {
    beforeEach(async () => {
        setSyncedPublicTheme('dark');
        setSyncedPublicLanguage('fr');
        await i18n.changeLanguage('en');
    });
    afterEach(() => {
        vi.restoreAllMocks();
        window.history.replaceState(null, '', '/');
    });

    it('shows what the visitor chose while nobody is signed in', async () => {
        renderHook(() => useDisplayPreferences());
        expect(onScreen()).toBe('dark');
        await waitFor(() => expect(i18n.language).toBe('fr'));
    });

    it('follows the person who signs in, and the visitor again after they leave', async () => {
        const { rerender } = renderHook(({ preferences }: { preferences?: Preferences }) => useDisplayPreferences(preferences), { initialProps: {} as { preferences?: Preferences } });
        rerender({ preferences: { theme: 'coral', language: 'en' } });
        expect(onScreen()).toBe('coral');
        await waitFor(() => expect(i18n.language).toBe('en'));
        rerender({});
        expect(onScreen()).toBe('dark');
    });

    it('remembers the language of the person who signed in: the next opening downloads that one only', async () => {
        const { rerender } = renderHook(({ preferences }: { preferences?: Preferences }) => useDisplayPreferences(preferences), { initialProps: {} as { preferences?: Preferences } });
        await waitFor(() => expect(i18n.language).toBe('fr'));
        rerender({ preferences: { language: 'en' } });
        expect(getSyncedPublicLanguage()).toBe('en');
        rerender({});
        await waitFor(() => expect(i18n.language).toBe('en'));
    });

    it('follows the system for those who asked for it', () => {
        const system = systemTheme(true);
        renderHook(() => useDisplayPreferences({ theme: 'system' }));
        expect(onScreen()).toBe('night');
        act(() => system.change(false));
        expect(onScreen()).toBe('light');
    });

    it('keeps the language of the address, whatever was chosen before', async () => {
        window.history.replaceState(null, '', '/fr/features');
        renderHook(() => useDisplayPreferences({ language: 'en' }));
        await waitFor(() => expect(i18n.language).toBe('fr'));
    });
});
