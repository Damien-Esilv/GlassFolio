/** Success pulse and icon swap (E53, TGLA-349). */
import React from 'react';
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { render, screen, act, renderHook } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { Copy, Check } from 'lucide-react';
import Button from '../../../../src/components/Button';
import { IconSwap } from '../../../../src/components/ui/IconSwap';
import { useSuccessFeedback } from '../../../../src/hooks/useSuccessFeedback';
import { resetMotionPreference, setMotionPreference } from '../../../../src/services/preferences/motionPreferences';

describe('success feedback (TGLA-349)', () => {
    beforeEach(() => {
        resetMotionPreference();
        setMotionPreference({ mode: 'full' });
    });
    afterEach(() => {
        vi.useRealTimers();
        resetMotionPreference();
    });

    it('holds the success for 1.5 s, then lets the button return to normal', () => {
        vi.useFakeTimers();
        const { result } = renderHook(() => useSuccessFeedback());
        expect(result.current.success).toBe(false);
        act(() => result.current.trigger());
        expect(result.current.success).toBe(true);
        act(() => { vi.advanceTimersByTime(1499); });
        expect(result.current.success).toBe(true);
        act(() => { vi.advanceTimersByTime(1); });
        expect(result.current.success).toBe(false);
    });

    it('pulses once and shows a check on a successful button, not when feedback is off', () => {
        const { rerender } = render(<Button success>Save</Button>);
        const button = screen.getByRole('button', { name: 'Save' });
        expect(button).toHaveClass('animate-success-pulse');
        expect(button.querySelector('svg.lucide-check')).not.toBeNull();
        act(() => { setMotionPreference({ mode: 'custom', toggles: { feedback: false } }); });
        rerender(<Button success>Save</Button>);
        expect(screen.getByRole('button', { name: 'Save' })).not.toHaveClass('animate-success-pulse');
        rerender(<Button>Save</Button>);
        expect(screen.getByRole('button', { name: 'Save' }).querySelector('svg.lucide-check')).toBeNull();
    });

    it('keeps both icons in place and hides the outgoing one; instant when feedback is off', () => {
        const { container, rerender } = render(<IconSwap swapped={false} from={<Copy size={14} />} to={<Check size={14} />} />);
        const [from, to] = Array.from(container.querySelectorAll<HTMLElement>('[data-swapped] > span'));
        expect(from.style.opacity).toBe('1');
        expect(to.style.opacity).toBe('0');
        expect(to).toHaveAttribute('aria-hidden', 'true');
        expect(to.style.transition).toContain('180ms');
        rerender(<IconSwap swapped from={<Copy size={14} />} to={<Check size={14} />} />);
        expect(from.style.opacity).toBe('0');
        expect(to.style.opacity).toBe('1');
        expect(to.style.filter).toBe('blur(0px)');
        expect(from.style.filter).toBe('blur(3px)');
        act(() => { setMotionPreference({ mode: 'none' }); });
        expect(to.style.transition).toBe('none');
    });
});
