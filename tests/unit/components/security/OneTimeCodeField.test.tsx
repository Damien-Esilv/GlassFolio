/** One field for every code received by email or read in an authenticator (TGLA-407). */
import React, { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { OneTimeCodeField } from '../../../../src/components/security/OneTimeCodeField';
import '../../../../src/i18n';

const Form: React.FC<{ onSubmit: (code: string) => void; busy?: boolean; paste?: boolean }> = ({ onSubmit, busy, paste }) => {
    const [code, setCode] = useState('');
    return (
        <form onSubmit={event => { event.preventDefault(); onSubmit(code); }}>
            <OneTimeCodeField id="code" label="Verification code" value={code} onChange={setCode} busy={busy} paste={paste} />
        </form>
    );
};
const field = (): HTMLInputElement => screen.getByLabelText('Verification code');
const type = (value: string): void => { fireEvent.change(field(), { target: { value } }); };
const clipboard = (readText?: () => Promise<string>): void => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: readText ? { readText } : undefined });
};

afterEach(() => clipboard());

describe('OneTimeCodeField', () => {
    it('is the single field that phones and password managers look for', () => {
        render(<Form onSubmit={vi.fn()} />);
        expect(field().getAttribute('autocomplete')).toBe('one-time-code');
        expect(field().inputMode).toBe('numeric');
        expect(field().type).toBe('text');
        expect(field().name).toBe('otp');
        // A length limit would cut « 123 456 » before the app can read it
        expect(field().hasAttribute('maxlength')).toBe(false);
    });

    it('sends the form by itself once the code is whole, and only once', () => {
        const onSubmit = vi.fn();
        render(<Form onSubmit={onSubmit} />);
        type('12345');
        expect(onSubmit).not.toHaveBeenCalled();
        type('123 456');
        expect(field().value).toBe('123456');
        expect(onSubmit).toHaveBeenCalledExactlyOnceWith('123456');
        type('123456');
        expect(onSubmit).toHaveBeenCalledTimes(1);
    });

    it('sends a corrected code again after a wrong one', () => {
        const onSubmit = vi.fn();
        render(<Form onSubmit={onSubmit} />);
        type('123456');
        type('12345');
        type('123457');
        expect(onSubmit.mock.calls).toEqual([['123456'], ['123457']]);
    });

    it('waits while a code is being checked', () => {
        const onSubmit = vi.fn();
        render(<Form onSubmit={onSubmit} busy />);
        type('123456');
        expect(onSubmit).not.toHaveBeenCalled();
    });

    it('pastes a code copied from the email in one press', async () => {
        const onSubmit = vi.fn();
        clipboard(() => Promise.resolve('Your verification code is 654321'));
        render(<Form onSubmit={onSubmit} paste />);
        fireEvent.click(screen.getByRole('button', { name: 'Paste the code' }));
        await waitFor(() => expect(onSubmit).toHaveBeenCalledExactlyOnceWith('654321'));
    });

    it('says so when there is no code to paste, or when the browser refuses', async () => {
        clipboard(() => Promise.resolve('hello'));
        const { unmount } = render(<Form onSubmit={vi.fn()} paste />);
        fireEvent.click(screen.getByRole('button', { name: 'Paste the code' }));
        expect((await screen.findByRole('status')).textContent).toMatch(/No code/);
        unmount();
        clipboard(() => Promise.reject(new Error('denied')));
        render(<Form onSubmit={vi.fn()} paste />);
        fireEvent.click(screen.getByRole('button', { name: 'Paste the code' }));
        expect((await screen.findByRole('status')).textContent).toMatch(/yourself/);
        expect(document.activeElement).toBe(field());
    });

    it('shows no paste button where the browser cannot read the clipboard', () => {
        clipboard();
        render(<Form onSubmit={vi.fn()} paste />);
        expect(screen.queryByRole('button', { name: 'Paste the code' })).toBeNull();
    });
});
