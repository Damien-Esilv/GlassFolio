import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import i18n from '../../../../src/i18n';
import { UpdatePill } from '../../../../src/components/updates/UpdatePill';
import { appStorage } from '../../../../src/services/storage/appStorage';
import { UPDATE_CHECK_STORAGE_KEY } from '../../../../src/services/storage/storageKeys';
import { SELF_HOSTED_UPDATE_COMMAND } from '../../../../src/services/updates/updateCheckService';

const github = (tag: string) => vi.fn().mockResolvedValue({ ok: true, json: async () => ({ tag_name: tag, html_url: `https://github.com/Damien-Esilv/GlassFolio/releases/tag/${tag}` }) } as Response);

describe('<UpdatePill /> on Docker (E44, TGLA-324)', () => {
    beforeEach(async () => {
        appStorage.removeItem(UPDATE_CHECK_STORAGE_KEY);
        await i18n.changeLanguage('fr');
    });
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
    });

    it('shows a round "Mise à jour" button when GitHub has a newer release, and the command to run on click', async () => {
        vi.stubGlobal('fetch', github('v99.0.0'));
        const writeText = vi.fn().mockResolvedValue(undefined);
        vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
        render(<UpdatePill />);
        const pill = await screen.findByTestId('update-pill');
        expect(pill).toHaveTextContent('Mise à jour');
        expect(pill.className).toContain('rounded-full');

        fireEvent.click(pill);
        expect(screen.getByRole('dialog', { name: 'GlassFolio 99.0.0 est disponible' })).toBeInTheDocument();
        expect(screen.getByText(SELF_HOSTED_UPDATE_COMMAND)).toBeInTheDocument();
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copier la commande' })); });
        expect(writeText).toHaveBeenCalledWith(SELF_HOSTED_UPDATE_COMMAND);
        expect(screen.getByRole('link', { name: /Nouveautés/ })).toHaveAttribute('href', 'https://github.com/Damien-Esilv/GlassFolio/releases/tag/v99.0.0');

        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('shows nothing when up to date or on the hosted app', async () => {
        vi.stubGlobal('fetch', github('v1.0.0'));
        const { unmount } = render(<UpdatePill />);
        await act(async () => undefined);
        expect(screen.queryByTestId('update-pill')).toBeNull();
        unmount();

        vi.stubEnv('VITE_DEPLOYMENT_MODE', 'cloud');
        const fetcher = github('v99.0.0');
        vi.stubGlobal('fetch', fetcher);
        render(<UpdatePill />);
        await act(async () => undefined);
        expect(screen.queryByTestId('update-pill')).toBeNull();
        expect(fetcher).not.toHaveBeenCalled();
    });
});
