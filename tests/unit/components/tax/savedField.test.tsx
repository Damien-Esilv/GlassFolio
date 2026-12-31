/** A field saved when the user leaves it (Epic E60 — TGLA-433): what is typed is never lost, what is refused is said. */
import React, { useLayoutEffect, useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import i18n from '../../../../src/i18n';
import '../../../../src/services/tax/estate/estateI18n';
import { SavedField } from '../../../../src/components/tax/estate/SavedField';
import type { EstateError } from '../../../../src/services/tax/estate/estateSchema';

const field = (): HTMLElement => screen.getByLabelText('Day');
const type = (value: string): void => { fireEvent.change(field(), { target: { value } }); };

/** Types as soon as the field is on screen: React runs the effects of a page a little after it shows it */
const TypedAtOnce: React.FC<React.PropsWithChildren<{ value: string }>> = ({ value, children }) => {
    const host = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const input = host.current?.querySelector('input') as HTMLInputElement;
        input.dispatchEvent(createEvent.change(input, { target: { value } }));
    }, [value]);
    return <div ref={host}>{children}</div>;
};

describe('SavedField', () => {
    beforeEach(async () => { await i18n.changeLanguage('en'); });
    afterEach(cleanup);

    it('keeps what is typed as soon as it shows', () => {
        const save = vi.fn(async () => null);
        render(<TypedAtOnce value="2040-01-01"><SavedField label="Day" type="date" value="2026-06-15" onSave={save} /></TypedAtOnce>);
        expect(field()).toHaveValue('2040-01-01');
        fireEvent.blur(field());
        expect(save).toHaveBeenCalledWith('2040-01-01');
    });

    it('shows a value that changed elsewhere in the place of what was typed', () => {
        const save = async (): Promise<EstateError | null> => null;
        const { rerender } = render(<SavedField label="Day" type="date" value="2040-01-01" onSave={save} />);
        type('2041-01-01');
        rerender(<SavedField label="Day" type="date" value="2026-06-15" onSave={save} />);
        expect(field()).toHaveValue('2026-06-15');
        rerender(<SavedField label="Day" type="date" value="2040-01-01" onSave={save} />);
        expect(field()).toHaveValue('2040-01-01');
    });
});
