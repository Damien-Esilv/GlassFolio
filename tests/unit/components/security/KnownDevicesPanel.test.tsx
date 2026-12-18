import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { KnownDevicesPanel } from '../../../../src/components/security/KnownDevicesPanel';
import type { KnownDevice } from '../../../../src/services/security/deviceRecognitionService';

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));

const authMock = vi.hoisted(() => ({
    authService: {} as { listKnownDevices?: () => Promise<KnownDevice[]>; forgetKnownDevice?: (hash: string) => Promise<void> },
}));
vi.mock('../../../../src/services/security/authService', () => authMock);

const devices: KnownDevice[] = [
    { hash: 'a'.repeat(64), label: 'Firefox · macOS', firstSeen: '2026-12-01T10:00:00Z', lastSeen: '2026-12-18T10:00:00Z', isCurrent: true },
    { hash: 'b'.repeat(64), label: 'Safari · iOS', firstSeen: '2026-11-01T10:00:00Z', lastSeen: '2026-12-10T10:00:00Z', isCurrent: false },
];

describe('KnownDevicesPanel (E36, TGLA-316)', () => {
    beforeEach(() => {
        authMock.authService.listKnownDevices = vi.fn().mockResolvedValue(devices);
        authMock.authService.forgetKnownDevice = vi.fn().mockResolvedValue(undefined);
    });

    it('renders nothing for a local vault', () => {
        delete authMock.authService.listKnownDevices;
        const { container } = render(<KnownDevicesPanel />);
        expect(container).toBeEmptyDOMElement();
    });

    it('lists the devices and marks this one, which cannot be forgotten', async () => {
        render(<KnownDevicesPanel />);
        expect(await screen.findByText('Firefox · macOS')).toBeInTheDocument();
        expect(screen.getByText('Safari · iOS')).toBeInTheDocument();
        expect(screen.getByText('security:devices.thisDevice')).toBeInTheDocument();
        expect(screen.getAllByText('security:devices.forget')).toHaveLength(1);
    });

    it('forgets another device only after confirmation, then reloads the list', async () => {
        render(<KnownDevicesPanel />);
        fireEvent.click(await screen.findByText('security:devices.forget'));
        expect(authMock.authService.forgetKnownDevice).not.toHaveBeenCalled();
        fireEvent.click(screen.getByText('security:devices.forgetConfirmButton'));
        await waitFor(() => expect(authMock.authService.forgetKnownDevice).toHaveBeenCalledWith('b'.repeat(64)));
        expect(authMock.authService.listKnownDevices).toHaveBeenCalledTimes(2);
    });

    it('shows an error when the list cannot be read', async () => {
        authMock.authService.listKnownDevices = vi.fn().mockRejectedValue(new Error('HTTP 500'));
        render(<KnownDevicesPanel />);
        expect(await screen.findByRole('alert')).toBeInTheDocument();
    });
});
