/** Prices no source quotes, typed by hand from the Declaration assistant (TGLA-358). */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import '../../../../src/services/tax/taxI18n';

const setManualPrices = vi.fn();
vi.mock('../../../../src/services/tax/taxReportService', () => ({ taxReportService: { setManualPrices: (...args: unknown[]) => setManualPrices(...args) } }));

import { MissingPricesForm } from '../../../../src/components/tax/MissingPricesForm';

const prices = [{ symbol: 'OBSCURE', day: '2025-03-12' }, { symbol: 'RUGPULL', day: '2025-04-01' }];

describe('<MissingPricesForm />', () => {
    beforeEach(() => setManualPrices.mockReset());

    it('saves the filled prices, whatever the decimal separator, then asks for a new report', () => {
        const onSaved = vi.fn();
        render(<MissingPricesForm prices={prices} currency="EUR" onSaved={onSaved} />);
        const save = screen.getByRole('button', { name: 'Save prices' }) as HTMLButtonElement;
        expect(save.disabled).toBe(true);
        fireEvent.change(screen.getByLabelText('OBSCURE, on Mar 12, 2025'), { target: { value: '1 012,50' } });
        fireEvent.click(save);
        expect(setManualPrices).toHaveBeenCalledWith([{ symbol: 'OBSCURE', day: '2025-03-12', currency: 'EUR', price: 1012.5 }]);
        expect(onSaved).toHaveBeenCalledOnce();
    });

    it('refuses a price that is not a positive number', () => {
        const onSaved = vi.fn();
        render(<MissingPricesForm prices={prices} currency="EUR" onSaved={onSaved} />);
        fireEvent.change(screen.getByLabelText('RUGPULL, on Apr 1, 2025'), { target: { value: '-3' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save prices' }));
        expect(screen.getByRole('alert').textContent).toContain('positive');
        expect(setManualPrices).not.toHaveBeenCalled();
        expect(onSaved).not.toHaveBeenCalled();
    });
});
