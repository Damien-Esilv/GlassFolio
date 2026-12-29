import React from 'react';
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { ASSET_CLASSES_CONFIG } from '../../../../src/constants/assetClasses';
import { LIABILITY_MARKS } from '../../../../src/components/icons/assets/marks';
import { LIABILITY_KINDS } from '../../../../src/types/liabilities';
import { WrapperBadge } from '../../../../src/components/icons/assets/WrapperBadge';
import { AssetClassLabel } from '../../../../src/components/icons/assets/AssetClassLabel';
import { ALLOWED_ICON_SIZES, ICON_SIZE } from '../../../../src/constants/icons';

describe('asset and loan marks (TGLA-340)', () => {
  it('gives every asset class its own mark', () => {
    const marks = ASSET_CLASSES_CONFIG.map((config) => config.icon);
    expect(new Set(marks).size).toBe(marks.length);
  });

  it('gives every kind of loan a mark', () => {
    for (const kind of LIABILITY_KINDS) expect(LIABILITY_MARKS[kind]).toBeDefined();
  });

  it('draws marks as lucide icons on the 24 grid, so they share the stroke and the class', () => {
    for (const config of ASSET_CLASSES_CONFIG) {
      const Mark = config.icon;
      const { container } = render(<Mark size={ICON_SIZE.base} />);
      const svg = container.querySelector('svg');
      expect(svg?.getAttribute('viewBox')).toBe('0 0 24 24');
      expect(svg?.classList.contains('lucide')).toBe(true);
      expect(svg?.getAttribute('width')).toBe(String(ICON_SIZE.base));
    }
  });

  it('keeps the class colour in a dot beside a muted mark, never in a tinted tile', () => {
    const { container } = render(<AssetClassLabel type="ETF" label="ETF" />);
    const dot = container.querySelector('span[aria-hidden="true"]') as HTMLElement;
    expect(dot.style.backgroundColor).toBe('var(--color-accent-purple)');
    expect(container.querySelector('svg')?.getAttribute('class')).toContain('text-tertiary');
    expect(container.innerHTML).not.toMatch(/bg-accent-[a-z]+\/10/);
  });

  it('only allows the role sizes', () => {
    expect([...ALLOWED_ICON_SIZES].sort((a, b) => a - b)).toEqual([14, 16, 18, 20, 24, 32]);
  });
});

describe('WrapperBadge', () => {
  it('prints the wrapper code in mono with its full name as tooltip', () => {
    const { container } = render(<WrapperBadge wrapper="PEA" />);
    const badge = container.firstElementChild as HTMLElement;
    expect(badge.className).toContain('font-mono');
    expect(badge.textContent).toBeTruthy();
    expect(badge.getAttribute('title')).toBeTruthy();
  });

  it('prints nothing for an unclassified account', () => {
    const { container } = render(<WrapperBadge wrapper="OTHER" />);
    expect(container.firstChild).toBeNull();
  });
});
