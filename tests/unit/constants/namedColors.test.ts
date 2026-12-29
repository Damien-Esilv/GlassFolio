import { describe, it, expect } from 'vitest';
import { GOAL_SWATCHES, NAMED_COLORS, badgeColorClasses, goalColorClasses } from '../../../src/constants/namedColors';

describe('named colours', () => {
  it('gives every colour its own goal classes and a swatch', () => {
    expect(new Set(NAMED_COLORS.map(color => goalColorClasses(color).solid)).size).toBe(NAMED_COLORS.length);
    expect(Object.keys(GOAL_SWATCHES)).toEqual([...NAMED_COLORS]);
  });

  it('keeps the badge shades that differ from the goals', () => {
    expect(goalColorClasses('emerald').solid).toBe('bg-accent-green');
    expect(badgeColorClasses('emerald', true)).toEqual({ solid: 'bg-positive', tint: 'bg-positive-subtle text-positive' });
    expect(goalColorClasses('orange').solid).toBe('bg-accent-orange');
    expect(badgeColorClasses('orange', true).solid).toBe('bg-accent-amber');
    expect(badgeColorClasses('rose', true)).toEqual(goalColorClasses('rose'));
  });

  it('falls back to blue for a goal, to the brand for a badge, and to grey while locked', () => {
    expect(goalColorClasses('toString')).toEqual(goalColorClasses('blue'));
    expect(badgeColorClasses('teal', true).solid).toBe('bg-brand');
    expect(badgeColorClasses('rose', false)).toEqual({ solid: 'bg-brand/50', tint: 'bg-subtle text-secondary' });
  });
});
