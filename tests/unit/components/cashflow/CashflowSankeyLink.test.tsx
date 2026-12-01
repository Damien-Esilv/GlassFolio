/**
 * Cash flow Sankey ribbons (TGLA-267): a perfectly horizontal ribbon must still be painted. With the gradient's
 * default bounding-box units, a path whose box has no height (both ends at the same height) is not drawn at all,
 * which left an empty gap where "Income → Savings" should be.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { SankeyLinkShape } from '../../../../src/components/cashflow/CashflowSankeyChart';

const node = (id: string, kind: string, depth: number, categoryId?: string) => ({ id, kind, depth, categoryId, value: 1120, name: id });

describe('<SankeyLinkShape />', () => {
  it('places its gradient in the chart coordinates, so a horizontal ribbon is still painted', () => {
    const { container } = render(
      <svg>
        <SankeyLinkShape
          idPrefix="test"
          custom={[]}
          offsets={[0, 0, 0]}
          index={4}
          sourceX={361}
          targetX={508}
          sourceY={200}
          targetY={200}
          sourceControlX={430}
          targetControlX={440}
          linkWidth={80}
          payload={{ source: node('income', 'income', 1), target: node('group:savings', 'group', 2, 'group_savings'), value: 1120 } as never}
        />
      </svg>
    );
    const gradient = container.querySelector('linearGradient');
    expect(gradient?.getAttribute('id')).toBe('test-link-4');
    expect(gradient?.getAttribute('gradientUnits')).toBe('userSpaceOnUse');
    expect([gradient?.getAttribute('x1'), gradient?.getAttribute('x2')]).toEqual(['361', '508']);
    const path = container.querySelector('path');
    expect(path?.getAttribute('stroke')).toBe('url(#test-link-4)');
    expect(path?.getAttribute('d')).toBe('M361,200 C430,200 440,200 508,200');
  });
});
