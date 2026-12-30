import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '../../../../src/i18n';
import { CopyButton } from '../../../../src/components/ui/CopyButton';

const clipboard = (writeText: () => Promise<void>): void => { Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true }); };

describe('CopyButton', () => {
    afterEach(cleanup);

    it('copies the text and says so', async () => {
        const writeText = vi.fn().mockResolvedValue(undefined);
        clipboard(writeText);
        render(<CopyButton text="263500" label="Copy: Money" />);
        const button = screen.getByRole('button', { name: 'Copy: Money' });
        expect(button).toHaveTextContent('Copy');
        fireEvent.click(button);
        expect(writeText).toHaveBeenCalledWith('263500');
        await waitFor(() => expect(button).toHaveTextContent('Copied'));
    });

    it('does not say so when the browser refuses', async () => {
        const writeText = vi.fn().mockRejectedValue(new Error('denied'));
        clipboard(writeText);
        render(<CopyButton text="263500" label="Copy: Money" />);
        fireEvent.click(screen.getByRole('button'));
        await Promise.resolve();
        expect(screen.queryByText('Copied')).toBeNull();
    });
});
