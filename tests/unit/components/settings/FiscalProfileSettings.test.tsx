/** Settings → Tax: the form follows a profile changed elsewhere (an AI tool), without undoing what is being typed (TGLA-366). */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import i18n from '../../../../src/i18n';
import '../../../../src/services/tax/taxI18n';
import { FiscalProfileSettings } from '../../../../src/components/settings/FiscalProfileSettings';
import type { FiscalProfile } from '../../../../src/types';

const UK = { jurisdiction: 'UK', byJurisdiction: { UK: { otherTaxableIncome: 0, capitalLossesBroughtForward: 100 } } } as FiscalProfile;
const withLosses = (amount: number): FiscalProfile => ({ ...UK, byJurisdiction: { UK: { otherTaxableIncome: 0, capitalLossesBroughtForward: amount } } } as FiscalProfile);
const form = (profile: FiscalProfile | undefined, onSave: (next: FiscalProfile) => Promise<void>) => (
    <MemoryRouter><FiscalProfileSettings fiscalProfile={profile} onSave={onSave} savedMessage="" /></MemoryRouter>
);
const losses = (): HTMLInputElement => screen.getByRole('spinbutton');

describe('FiscalProfileSettings', () => {
    beforeEach(async () => { await i18n.changeLanguage('en'); });

    it('shows a profile changed elsewhere', () => {
        const { rerender } = render(form(withLosses(100), async () => undefined));
        expect(losses().value).toBe('100');
        rerender(form(withLosses(250), async () => undefined));
        expect(losses().value).toBe('250');
    });

    it('sends to the return page for the household (TGLA-384)', () => {
        render(form(withLosses(100), async () => undefined));
        expect(screen.getByRole('link', { name: 'Prepare my return' }).getAttribute('href')).toBe('/tax/prepare');
    });

    it('keeps what is being typed while earlier keystrokes are saved', async () => {
        const saves: Array<() => void> = [];
        const onSave = vi.fn((_next: FiscalProfile) => new Promise<void>(resolve => { saves.push(resolve); }));
        const { rerender } = render(form(withLosses(100), onSave));
        fireEvent.change(losses(), { target: { value: '5' } });
        fireEvent.change(losses(), { target: { value: '50' } });
        // The first keystroke is stored first and comes back through the session
        rerender(form(withLosses(5), onSave));
        await act(async () => { saves[0](); });
        expect(losses().value).toBe('50');
        rerender(form(withLosses(50), onSave));
        await act(async () => { saves[1](); });
        expect(losses().value).toBe('50');
        rerender(form(withLosses(75), onSave));
        expect(losses().value).toBe('75');
    });
});
