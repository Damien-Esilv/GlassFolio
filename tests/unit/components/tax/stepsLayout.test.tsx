/** Moving from one step to another (Epics E58 and E60): the focus follows, and a link to a block of a step lands on that block. */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

import { StepsLayout } from '../../../../src/components/tax/StepsLayout';

const steps = [{ id: 'one', label: 'One' }, { id: 'two', label: 'Two' }] as const;
const page = (current: 'one' | 'two'): React.ReactElement => <StepsLayout label="Steps" steps={steps} current={current} onPick={vi.fn()} intro="">content</StepsLayout>;

afterEach(() => { window.history.replaceState(null, '', '/'); vi.restoreAllMocks(); });

describe('StepsLayout', () => {
    it('takes the focus to the title of the next step, and shows it', () => {
        const { rerender } = render(page('one'));
        const focus = vi.spyOn(HTMLElement.prototype, 'focus');
        rerender(page('two'));
        expect(screen.getByRole('heading', { name: 'Two' })).toHaveFocus();
        expect(focus).toHaveBeenCalledWith({ preventScroll: false });
    });

    it('stays on the block a link points at', () => {
        const { rerender } = render(page('one'));
        const focus = vi.spyOn(HTMLElement.prototype, 'focus');
        window.history.replaceState(null, '', '/tax/estate#estate-dates');
        rerender(page('two'));
        expect(screen.getByRole('heading', { name: 'Two' })).toHaveFocus();
        expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    });
});
