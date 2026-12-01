/** Brand strips of the sync page (TGLA-263) when the system asks for less motion: a still list, nothing doubled. */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { BrandMarquee } from '../../../../src/components/landing/BrandMarquee';
import { LandingMotionProvider } from '../../../../src/components/landing/motion/LandingMotionProvider';
import { WALLET_NETWORKS } from '../../../../src/config/syncBrands';

vi.mock('motion/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('motion/react')>()),
  useReducedMotion: () => true,
}));

describe('<BrandMarquee /> with reduced motion', () => {
  it('lays every brand out once, without the looping copies', () => {
    render(
      <LandingMotionProvider>
        <BrandMarquee label="Networks" brands={WALLET_NETWORKS.map(({ id, name, icon }) => ({ key: id, name, icon }))} />
      </LandingMotionProvider>
    );
    expect(document.querySelectorAll('[aria-hidden="true"] li, li[aria-hidden="true"]')).toHaveLength(0);
    expect(within(screen.getByRole('list', { name: 'Networks' })).getAllByRole('listitem')).toHaveLength(WALLET_NETWORKS.length);
    expect(screen.getByText('Solana')).toBeTruthy();
  });
});
