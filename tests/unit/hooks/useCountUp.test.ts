/** The counters of the amounts: they never step back below where they start. */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../../../src/services/preferences/motionPreferences', () => ({ isMotionEnabled: () => true }));

import { useCountUp } from '../../../src/hooks/useCountUp';

let frames: FrameRequestCallback[] = [];
const frame = (now: number): void => act(() => { const due = frames; frames = []; due.forEach(run => run(now)); });

beforeEach(() => {
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    vi.spyOn(performance, 'now').mockReturnValue(1_000);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('stays at its start when the first frame began before the counter did', () => {
    const { result } = renderHook(() => useCountUp(50_000, 600));
    // The browser gives the time the frame began, which can be earlier than the effect that asked for it
    frame(990);
    expect(result.current).toBe(0);
    frame(1_300);
    expect(result.current).toBeGreaterThan(0);
    expect(result.current).toBeLessThan(50_000);
    frame(1_600);
    expect(result.current).toBe(50_000);
});
