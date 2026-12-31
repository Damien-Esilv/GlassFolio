import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React, { useState } from 'react';
import i18next from 'i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppErrorBoundary } from '../../../src/components/ui/AppErrorBoundary';
import * as texts from '../../../src/i18n';
import { whenScreenIsDrawn } from '../../../src/services/pagePreloading';
import { lazyPage, type LazyPage } from '../../../src/utils/lazyPage';

const Notes: React.FC<{ title?: string }> = ({ title = 'Notes' }) => {
    const [value, setValue] = useState('');
    return <label>{title}<input value={value} onChange={event => setValue(event.target.value)} /></label>;
};

const show = (page: React.ReactElement) => render(<React.Suspense fallback={<p>waiting</p>}>{page}</React.Suspense>);

describe('lazyPage (TGLA-443)', () => {
    let load: ReturnType<typeof vi.fn<() => Promise<{ default: React.FC<{ title?: string }> }>>>;
    let Page: LazyPage<{ title?: string }>;
    beforeEach(() => {
        load = vi.fn(async () => ({ default: Notes }));
        Page = lazyPage(load);
    });

    it('loads nothing until it is shown', async () => {
        expect(load).not.toHaveBeenCalled();
        show(<Page />);
        expect(screen.getByText('waiting')).toBeInTheDocument();
        expect(await screen.findByLabelText('Notes')).toBeInTheDocument();
        expect(load).toHaveBeenCalledTimes(1);
    });

    it('shows a preloaded page at once, without the waiting screen', async () => {
        await Page.preload();
        show(<Page title="Ready" />);
        expect(screen.getByLabelText('Ready')).toBeInTheDocument();
        expect(screen.queryByText('waiting')).toBeNull();
        expect(load).toHaveBeenCalledTimes(1);
    });

    it('is ready only once its texts are there', async () => {
        i18next.removeResourceBundle(i18next.language, 'estate');
        const Estate = lazyPage(async () => ({ default: () => <p>{i18next.hasResourceBundle(i18next.language, 'estate') ? 'words' : 'keys'}</p> }), ['estate']);
        show(<Estate />);
        expect(await screen.findByText('words')).toBeInTheDocument();
    });

    it('keeps what was typed when its parent draws it again', async () => {
        const Parent: React.FC = () => {
            const [count, setCount] = useState(0);
            return <><button onClick={() => setCount(count + 1)}>again {count}</button><React.Suspense fallback={null}><Page /></React.Suspense></>;
        };
        render(<Parent />);
        fireEvent.change(await screen.findByLabelText('Notes'), { target: { value: 'typed' } });
        fireEvent.click(screen.getByRole('button'));
        expect(screen.getByRole('button')).toHaveTextContent('again 1');
        expect(screen.getByLabelText('Notes')).toHaveValue('typed');
    });

    it('is asked once, however many times it is preloaded', async () => {
        await Promise.all([Page.preload(), Page.preload()]);
        await Page.preload();
        expect(load).toHaveBeenCalledTimes(1);
    });

    it('goes before what can wait once it is on the screen, not while it is loaded ahead', async () => {
        let arrives: () => void = () => undefined;
        load.mockImplementation(() => new Promise(resolve => { arrives = () => resolve({ default: Notes }); }));
        void Page.preload();
        await whenScreenIsDrawn();

        const drawn = vi.fn();
        show(<Page />);
        void whenScreenIsDrawn().then(drawn);
        await new Promise(resolve => setTimeout(resolve, 50));
        expect(drawn).not.toHaveBeenCalled();
        arrives();
        await waitFor(() => expect(drawn).toHaveBeenCalled());
        expect(screen.getByLabelText('Notes')).toBeInTheDocument();
    });

    it('is tried again when it is opened after a preload that failed', async () => {
        load.mockRejectedValueOnce(new Error('offline'));
        await expect(Page.preload()).rejects.toThrow('offline');
        show(<Page />);
        expect(await screen.findByLabelText('Notes')).toBeInTheDocument();
    });

    it('is tried once more when it is opened during a preload that fails', async () => {
        load.mockRejectedValueOnce(new Error('offline'));
        const ahead = Page.preload().catch(() => 'ignored');
        show(<Page />);
        expect(await screen.findByLabelText('Notes')).toBeInTheDocument();
        expect(await ahead).toBe('ignored');
        expect(load).toHaveBeenCalledTimes(2);
    });

    describe('that cannot be downloaded', () => {
        const open = (page: React.ReactElement, attempt = 1): React.ReactElement => <AppErrorBoundary key={attempt} inPage><React.Suspense fallback={<p>waiting</p>}>{page}</React.Suspense></AppErrorBoundary>;
        beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined); });
        afterEach(() => { vi.restoreAllMocks(); });

        it('fails, and opens the next time it is asked', async () => {
            load.mockRejectedValueOnce(new Error('offline'));
            const view = render(open(<Page />));
            expect(await screen.findByRole('alert')).toBeInTheDocument();
            expect(load).toHaveBeenCalledTimes(1);
            view.rerender(open(<Page />, 2));
            expect(await screen.findByLabelText('Notes')).toBeInTheDocument();
        });

        it('never opens with keys instead of words', async () => {
            vi.spyOn(texts, 'loadTexts').mockRejectedValue(new Error('offline'));
            const Tax = lazyPage(load, ['tax']);
            render(open(<Tax />));
            expect(await screen.findByRole('alert')).toBeInTheDocument();
        });
    });
});
