/** How the figures of a sentence are written (Epic E55; estimates without cents: Epic E60 — TGLA-433). */
import { describe, expect, it } from 'vitest';
import { reportText } from '../../../../../src/services/tax/export/reportText';

const texts = (options = {}) => reportText(key => key, 'en', 'GBP', options);

describe('reportText', () => {
    it('writes amounts to the penny, thresholds without cents, and estimates rounded', () => {
        const written = [1_250, 1_250.6].map(amount => [{}, { wholeAmounts: true }, { rounded: true }].map(options => texts(options).money(amount)));
        expect(written).toEqual([['£1,250.00', '£1,250', '£1,250'], ['£1,250.60', '£1,250.60', '£1,251']]);
        expect(texts({ rounded: true }).params({ free: 10.4, rate: 0.36, siblingAge: 50 })).toEqual({ free: '£10', rate: '36%', siblingAge: '50' });
    });
});
