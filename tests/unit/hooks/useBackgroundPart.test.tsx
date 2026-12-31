/** Parts of the app that show nothing by themselves: brought when they are needed, in silence (TGLA-443). */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { useBackgroundPart } from '../../../src/hooks/useBackgroundPart';
import { lazyPage, type LazyPage } from '../../../src/utils/lazyPage';

const load = vi.fn(async () => ({ default: () => <p>watching</p> }));
let Part: LazyPage;
const Host: React.FC<{ needed: boolean }> = ({ needed }) => (useBackgroundPart(Part, needed) ? <Part /> : null);

describe('a background part', () => {
  beforeEach(() => {
    load.mockClear();
    Part = lazyPage(load);
  });

  it('is downloaded when it is needed, then stays', async () => {
    const view = render(<Host needed={false} />);
    await act(async () => undefined);
    expect(load).not.toHaveBeenCalled();
    view.rerender(<Host needed />);
    expect(await screen.findByText('watching')).toBeInTheDocument();
    view.rerender(<Host needed={false} />);
    expect(screen.getByText('watching')).toBeInTheDocument();
  });

  it('fails in silence, and comes when the network is back', async () => {
    load.mockRejectedValueOnce(new Error('offline'));
    render(<Host needed />);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(screen.queryByText('watching')).toBeNull();
    window.dispatchEvent(new Event('online'));
    expect(await screen.findByText('watching')).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
  });
});
