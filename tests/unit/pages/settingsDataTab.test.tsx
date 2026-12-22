/** Settings → Data & Backups (TGLA-372): data, reset and account deletion left the Preferences. */
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Settings from '../../../src/pages/Settings';

vi.mock('react-i18next', async (original) => ({
    ...(await original<typeof import('react-i18next')>()),
    useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));
vi.mock('../../../src/context/AuthContext', () => ({
    useAuth: () => ({ user: { id: 'u', name: 'Test', email: 't@example.com', level: 7, preferences: { theme: 'light' } }, updateProfile: vi.fn() }),
}));
vi.mock('../../../src/context/DataContext', () => ({ useData: () => ({ resetAccountDataToZero: vi.fn(), refreshData: vi.fn() }) }));

const open = (tab: string): void => { render(<MemoryRouter initialEntries={[`/settings?tab=${tab}`]}><Settings /></MemoryRouter>); };
const DATA_ONLY = ['settings:dataAndBackup.title', 'settings:dataAndBackup.resetDemoTitle', 'settings:dataAndBackup.deleteAccountTitle'];

describe('Settings, Data & Backups (TGLA-372)', () => {
    it('gathers backups, reset and account deletion, with the deletion last', () => {
        open('data');
        const [backup, reset, remove] = DATA_ONLY.map(key => screen.getByText(key));
        expect(backup.compareDocumentPosition(reset) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(reset.compareDocumentPosition(remove) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(screen.queryByText('settings:preferences.colorThemesTitle')).toBeNull();
    });

    it('keeps none of them in Preferences', () => {
        open('preferences');
        expect(screen.getByText('settings:preferences.colorThemesTitle')).toBeTruthy();
        DATA_ONLY.forEach(key => expect(screen.queryByText(key)).toBeNull());
    });
});
