/** Figures a double holds for sure: what follows is the noise of binary arithmetic. */
const SURE_DIGITS = 15;

/** A number the way the journal keeps quantities: plain decimal text, never an exponent (`0.0000001`, not `1e-7`). */
export const decimalText = (value: number): string =>
    value === 0 ? '0' : value.toLocaleString('en-US', { useGrouping: false, maximumSignificantDigits: SURE_DIGITS });
