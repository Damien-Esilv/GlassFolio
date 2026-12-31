/**
 * `next`, or `previous` when both say the same (compared as JSON): what is drawn from it is not drawn again for nothing,
 * and an animated chart is not cut by a refresh that brings the same figures. For a short value: both are written out.
 */
export const keepUnchanged = <T>(previous: T, next: T): T =>
    (Object.is(previous, next) || JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
