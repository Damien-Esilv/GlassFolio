import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import i18n from '../../../src/i18n';
import CelebrationModal from '../../../src/components/CelebrationModal';

beforeEach(async () => {
    await i18n.changeLanguage('en');
    // jsdom draws nothing: the confetti layer stays empty
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

describe('the celebration of a level', () => {
    it('says which level was reached, once, and gives the dialog a name', () => {
        render(<CelebrationModal isOpen onClose={vi.fn()} data={{ type: 'level_up', title: 'Level reached', level: 2, xpGained: 150 }} />);
        expect(screen.getByRole('dialog', { name: 'Level reached' })).toBeTruthy();
        expect(screen.getAllByText('Level reached')).toHaveLength(1);
        expect(screen.getByText('You have reached level 2')).toBeTruthy();
    });

    it('keeps the name of a badge', () => {
        render(<CelebrationModal isOpen onClose={vi.fn()} data={{ type: 'achievement', title: 'First import', xpGained: 50 }} />);
        expect(screen.getByRole('dialog', { name: 'Badge earned' })).toBeTruthy();
        expect(screen.getByText('First import')).toBeTruthy();
    });
});
