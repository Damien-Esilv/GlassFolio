/** A formatter takes fifty times longer to make than to use: each format has one (TGLA-449). */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { AnimatedNumber } from '../../../src/components/ui/AnimatedNumber';
import { getFiscalRules } from '../../../src/services/fiscal/taxRules';
import { formatCurrency, formatCurrencySegments } from '../../../src/utils/currency';
import { numberFormat } from '../../../src/utils/numberFormat';

const plain = (text: string): string => text.replace(/[\u00a0\u202f]/g, ' ');
afterEach(() => { vi.restoreAllMocks(); });

describe('the formatter of a number', () => {
    it('is made once for a language and its options', () => {
        const percent = numberFormat('fr-FR', { style: 'percent' });
        expect(numberFormat('fr-FR', { style: 'percent' })).toBe(percent);
        expect(plain(percent.format(0.3))).toBe('30 %');
        expect(plain(numberFormat('fr-FR', { style: 'percent', minimumFractionDigits: 1 }).format(0.3))).toBe('30,0 %');
        expect(numberFormat('en-US', { style: 'percent' }).format(0.3)).toBe('30%');
        expect(numberFormat('en-US').format(1234.5)).toBe('1,234.5');
        expect(() => numberFormat('en-US', { style: 'currency', currency: 'USDT' })).toThrow(RangeError);
    });

    it.each([
        ['an amount', (value: number) => formatCurrency(value, 'CHF', 'fr-FR')],
        ['an amount cut in two inks', (value: number) => formatCurrencySegments(value, 'SEK', 'fr-FR')],
        ['a counter', (value: number) => render(<AnimatedNumber value={value} locale="de-DE" />)],
        ['the tax rules of a year', () => getFiscalRules('2031')],
    ])('is not made again for %s written many times', (_what, write) => {
        write(1);
        const made = vi.spyOn(Intl, 'NumberFormat');
        const written = vi.spyOn(Number.prototype, 'toLocaleString');
        for (let value = 2; value < 40; value++) write(value);
        expect(made).not.toHaveBeenCalled();
        expect(written).not.toHaveBeenCalled();
    });
});
