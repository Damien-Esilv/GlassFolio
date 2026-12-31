import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../../../src/i18n';
import { AppErrorBoundary } from '../../../../src/components/ui/AppErrorBoundary';

const words = (key: string): string => i18n.t(`crash:${key}`);

describe('a page that cannot be displayed (TGLA-443)', () => {
    let broken = true;
    const Page: React.FC = () => {
        if (broken) throw new Error('chunk is gone');
        return <p>page</p>;
    };
    const reload = vi.fn();
    beforeEach(() => {
        broken = true;
        reload.mockReset();
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, reload } });
    });
    afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

    it.each(['en', 'fr'])('says so and offers a reload, in %s', async language => {
        await i18n.changeLanguage(language);
        render(<AppErrorBoundary><Page /></AppErrorBoundary>);
        expect(screen.getByRole('alert')).toHaveTextContent(words('description'));
        fireEvent.click(screen.getByRole('button', { name: words('reload') }));
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('offline, tries again in place: a reload would close the app', () => {
        vi.stubGlobal('navigator', { ...navigator, onLine: false });
        render(<AppErrorBoundary inPage><Page /></AppErrorBoundary>);
        expect(screen.getByRole('alert')).toHaveTextContent(words('offline.description'));
        broken = false;
        fireEvent.click(screen.getByRole('button', { name: words('offline.retry') }));
        expect(screen.getByText('page')).toBeInTheDocument();
        expect(reload).not.toHaveBeenCalled();
    });

    it('leaves the rest of the app on the screen', () => {
        render(<><nav>menu</nav><AppErrorBoundary inPage><Page /></AppErrorBoundary></>);
        expect(screen.getByText('menu')).toBeInTheDocument();
        expect(screen.getByRole('alert').className).not.toContain('min-h-screen');
    });
});
