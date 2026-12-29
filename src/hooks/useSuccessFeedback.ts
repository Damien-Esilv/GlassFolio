import { useCallback, useEffect, useRef, useState } from 'react';
import { FEEDBACK_SUCCESS_HOLD_MS } from '../constants/animations';

/**
 * A short success signal after an action (TGLA-349): `success` is true for 1.5 s after `trigger()`, so a button
 * can pulse once and show a check. Calling it again restarts the hold; nothing loops.
 */
export function useSuccessFeedback(holdMs: number = FEEDBACK_SUCCESS_HOLD_MS): { success: boolean; trigger: () => void } {
    const [success, setSuccess] = useState(false);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const trigger = useCallback(() => {
        if (timer.current) clearTimeout(timer.current);
        setSuccess(true);
        timer.current = setTimeout(() => setSuccess(false), holdMs);
    }, [holdMs]);

    useEffect(() => () => {
        if (timer.current) clearTimeout(timer.current);
    }, []);

    return { success, trigger };
}
