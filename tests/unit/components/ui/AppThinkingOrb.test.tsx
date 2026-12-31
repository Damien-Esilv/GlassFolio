import React from 'react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { AppThinkingOrb } from '../../../../src/components/ui/AppThinkingOrb';

describe('AppThinkingOrb Component', () => {
  it('renders correctly with default state and size', () => {
    render(<AppThinkingOrb />);
    const container = screen.getByTestId('app-thinking-orb');
    expect(Boolean(container)).toBe(true);
    expect(container.getAttribute('data-state')).toBe('working');
    expect(container.getAttribute('data-size')).toBe('20');
  });

  it('renders with custom state and size 64', () => {
    render(<AppThinkingOrb state="breathing" size={64} label="Thinking agent" />);
    const container = screen.getByTestId('app-thinking-orb');
    expect(Boolean(container)).toBe(true);
    expect(container.getAttribute('data-state')).toBe('breathing');
    expect(container.getAttribute('data-size')).toBe('64');
  });

  it('handles label aria-label fallback', () => {
    render(<AppThinkingOrb label="Agent de calcul" />);
    const orb = screen.getByLabelText('Agent de calcul');
    expect(Boolean(orb)).toBe(true);
  });
});

/** The drawing weighs as much as a page: it is downloaded at its first use, never with the app (TGLA-443). */
describe('the drawing of the orb', () => {
  afterEach(() => { vi.doUnmock('thinking-orbs'); vi.resetModules(); });

  const showWith = async (drawing: () => Promise<object>): Promise<void> => {
    vi.resetModules();
    vi.doMock('thinking-orbs', drawing);
    const { AppThinkingOrb: Orb } = await import('../../../../src/components/ui/AppThinkingOrb');
    render(<Orb size={64} label="Computing" />);
  };

  it('is replaced by a spinner of the same size and the same name until it is there', async () => {
    let arrive: () => void = () => undefined;
    const waiting = new Promise<void>(resolve => { arrive = resolve; });
    await showWith(async () => { await waiting; return { ThinkingOrb: () => <canvas aria-label="Computing" /> }; });
    const place = screen.getByTestId('app-thinking-orb');
    expect(screen.getByLabelText('Computing').querySelector('svg')).toHaveClass('animate-spin');
    const size = place.getAttribute('style');
    arrive();
    await waitFor(() => expect(screen.getByLabelText('Computing').tagName).toBe('CANVAS'));
    expect(place.getAttribute('style')).toBe(size);
  });

  it('stays a spinner when it cannot be downloaded', async () => {
    await showWith(() => Promise.reject(new Error('offline')));
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(screen.getByLabelText('Computing').querySelector('svg')).toHaveClass('animate-spin');
  });
});
