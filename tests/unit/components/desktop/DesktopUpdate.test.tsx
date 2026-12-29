import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '../../../../src/i18n';
import { DesktopUpdatePrompt } from '../../../../src/components/desktop/DesktopUpdatePrompt';
import { UpdatePill } from '../../../../src/components/updates/UpdatePill';
import { DesktopAboutCard } from '../../../../src/components/settings/DesktopAboutCard';
import type { DesktopUpdateState, GlassfolioDesktopApi } from '../../../../src/services/desktop/desktopService';

const baseState: DesktopUpdateState = { status: 'idle', strategy: 'mac-guided', version: null, progress: null, errorCode: null, checkedAt: null };

let pushState: (state: DesktopUpdateState) => void = () => undefined;
let api: GlassfolioDesktopApi;

const installApi = (initial: DesktopUpdateState): void => {
    api = {
        getInfo: vi.fn().mockResolvedValue({ version: '1.0.1', platform: 'mac', arch: 'arm64', port: 3790, mcpEntryPath: '/m/index.mjs', executablePath: '/x', autoUpdateCheck: true }),
        getUpdateState: vi.fn().mockResolvedValue(initial),
        checkForUpdates: vi.fn().mockResolvedValue({ ...baseState, status: 'upToDate' }),
        installUpdate: vi.fn().mockResolvedValue({ ...baseState, status: 'downloading', version: '1.1.0', progress: 0.5 }),
        openReleasePage: vi.fn().mockResolvedValue(undefined),
        setAutoUpdateCheck: vi.fn().mockImplementation(async (enabled: boolean) => enabled),
        onUpdateState: vi.fn().mockImplementation((listener: (state: DesktopUpdateState) => void) => {
            pushState = listener;
            return () => undefined;
        }),
    };
    window.glassfolioDesktop = api;
};

describe('desktop update UI', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    });
    afterEach(() => {
        delete window.glassfolioDesktop;
        vi.unstubAllGlobals();
    });

    it('renders nothing outside the desktop app', () => {
        const { container } = render(
            <>
                <DesktopUpdatePrompt />
                <DesktopAboutCard />
                <UpdatePill />
            </>,
        );
        expect(container.innerHTML).toBe('');
        expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    });

    it('offers a new version with the round Update button and installs it only after a click', async () => {
        installApi({ ...baseState, status: 'available', version: '1.1.0' });
        render(<><UpdatePill /><DesktopUpdatePrompt /></>);

        const pill = await screen.findByRole('button', { name: /install glassfolio 1\.1\.0/i });
        expect(pill).toHaveTextContent('Update');
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(api.installUpdate).not.toHaveBeenCalled();

        await act(async () => {
            fireEvent.click(pill);
        });
        expect(api.installUpdate).toHaveBeenCalledTimes(1);
        await act(async () => pushState({ ...baseState, status: 'downloading', version: '1.1.0', progress: 0.5 }));
        expect(await screen.findByRole('progressbar')).toBeTruthy();
        expect(screen.getByRole('dialog', { name: /1\.1\.0/ })).toBeTruthy();
    });

    it('reads "Restart to update" once the new version is downloaded, and installs on click', async () => {
        installApi({ ...baseState, status: 'ready', version: '1.2.0', progress: 1 });
        render(<><UpdatePill /><DesktopUpdatePrompt /></>);
        const pill = await screen.findByRole('button', { name: /1\.2\.0 is downloaded/i });
        expect(pill).toHaveTextContent('Restart to update');
        await act(async () => {
            fireEvent.click(pill);
        });
        expect(api.installUpdate).toHaveBeenCalledTimes(1);
    });

    it('stays quiet while up to date, and offers the release page when the install fails', async () => {
        installApi({ ...baseState, status: 'upToDate' });
        render(<><UpdatePill /><DesktopUpdatePrompt /></>);
        await act(async () => undefined);
        expect(screen.queryByTestId('update-pill')).toBeNull();

        await act(async () => pushState({ ...baseState, status: 'downloading', version: '1.2.0', progress: 0.1 }));
        await act(async () => pushState({ ...baseState, status: 'error', version: '1.2.0', errorCode: 'checksum' }));
        fireEvent.click(await screen.findByRole('button', { name: /open the download page/i }));
        expect(api.openReleasePage).toHaveBeenCalled();
    });

    it('never opens the dialog for a background check that failed', async () => {
        installApi({ ...baseState, status: 'error', version: '1.1.0', errorCode: 'network' });
        render(<DesktopUpdatePrompt />);
        await act(async () => undefined);
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('shows the version, checks on demand and stores the automatic-check choice through the shell', async () => {
        installApi({ ...baseState, status: 'idle' });
        render(<DesktopAboutCard />);
        expect(await screen.findByText(/Version 1\.0\.1 · macOS \(arm64\)/)).toBeTruthy();

        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /check for updates/i }));
        });
        expect(api.checkForUpdates).toHaveBeenCalledTimes(1);
        expect(await screen.findByText(/latest version/i)).toBeTruthy();

        await act(async () => {
            fireEvent.click(screen.getByRole('switch'));
        });
        expect(api.setAutoUpdateCheck).toHaveBeenCalledWith(false);
    });

    it('explains that updates are off in a build without an update key', async () => {
        installApi({ ...baseState, strategy: 'disabled' });
        render(<DesktopAboutCard />);
        expect(await screen.findByText(/not available in this build/i)).toBeTruthy();
        expect(screen.queryByRole('switch')).toBeNull();
    });
});
