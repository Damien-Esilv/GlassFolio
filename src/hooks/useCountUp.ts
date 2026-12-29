import { useEffect, useRef, useState } from 'react';
import { ANIMATION_DURATION_MS } from '../constants/animations';
import { isMotionEnabled } from '../services/preferences/motionPreferences';

const easeOutCubic = (t: number): number => 1 - Math.pow(1 - t, 3);

/** Counters stay still with "None", the counters switch off, or the system's reduced motion while nothing is chosen. */
const prefersReducedMotion = (): boolean => !isMotionEnabled('counters');

/**
 * A number that counts up (or down) to `target` over the common animation duration, starting from 0 on
 * the first render and from what is shown when the target changes. When counters are off (TGLA-348) it is simply the target.
 */
export function useCountUp(target: number, duration: number = ANIMATION_DURATION_MS): number {
    const [value, setValue] = useState<number>(() => (prefersReducedMotion() || duration <= 0 ? target : 0));
    const shownRef = useRef(value);
    const frameRef = useRef<number | null>(null);

    useEffect(() => {
        if (prefersReducedMotion() || duration <= 0) {
            shownRef.current = target;
            setValue(target);
            return;
        }
        const from = shownRef.current;
        if (from === target) return;

        const start = performance.now();
        const step = (now: number): void => {
            // The time of a frame is when it began, which can be just before `start`
            const progress = Math.min(Math.max(0, now - start) / duration, 1);
            const next = progress >= 1 ? target : from + (target - from) * easeOutCubic(progress);
            shownRef.current = next;
            setValue(next);
            if (progress < 1) frameRef.current = requestAnimationFrame(step);
        };
        frameRef.current = requestAnimationFrame(step);

        return () => {
            if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
        };
    }, [target, duration]);

    return value;
}
