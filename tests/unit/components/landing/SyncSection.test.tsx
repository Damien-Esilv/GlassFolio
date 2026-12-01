/**
 * Sync page — the three automatic sync modes (TGLA-246, TGLA-263): French banks through Woob (local only, with
 * an "i" listing every bank and the Woob site), brokers through SnapTrade (not affiliated) and the networks of
 * the read-only wallets, each with the brands it reaches on a strip.
 */
import React from 'react';
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SyncSection } from '../../../../src/components/landing/SyncSection';
import { LandingMotionProvider } from '../../../../src/components/landing/motion/LandingMotionProvider';
import { SNAPTRADE_SITE_URL, WOOB_SITE_URL } from '../../../../src/config/project';
import { SHOWCASE_BANKS } from '../../../../src/config/showcaseBanks';
import { SNAPTRADE_BROKERS, WALLET_NETWORKS } from '../../../../src/config/syncBrands';
import i18n from '../../../../src/i18n';

const renderSection = (): void => {
  render(
    <MemoryRouter>
      <LandingMotionProvider>
        <SyncSection />
      </LandingMotionProvider>
    </MemoryRouter>
  );
};

/** Names a strip's list gives assistive technologies (each brand once; the looping copies are hidden) */
const readNames = (label: string): string[] =>
  within(screen.getByRole('list', { name: label }))
    .getAllByRole('listitem')
    .map((item) => item.textContent ?? '');

describe('<SyncSection />', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('shows the banks, then the brokers, then the wallets', () => {
    renderSection();
    expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toEqual([
      'The French banks of Woob',
      'Brokers, with your API keys',
      'Crypto wallets, read-only',
    ]);
  });

  it('names every brand of each strip once', () => {
    renderSection();
    expect([...readNames('Banks'), ...readNames('Brokers, savings and life insurance')]).toEqual(SHOWCASE_BANKS.map((bank) => bank.name));
    expect(readNames('Brokers supported by SnapTrade')).toEqual(SNAPTRADE_BROKERS.map((broker) => broker.name));
    expect(readNames('Networks the wallets read')).toEqual(WALLET_NETWORKS.map((network) => network.name));
  });

  it('has no pause button: the strips stop under the pointer', () => {
    renderSection();
    expect(screen.queryByRole('button', { name: /Pause/ })).toBeNull();
  });

  it('lists every bank and links the Woob site from the "i" next to the banks', () => {
    renderSection();
    const info = screen.getByRole('button', { name: 'More about the banks Woob reads' });
    expect(info.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(info);
    expect(info.getAttribute('aria-expanded')).toBe('true');
    const panel = screen.getByRole('dialog', { name: 'Every bank of the list' });
    for (const bank of SHOWCASE_BANKS) expect(within(panel).getByText(bank.name)).toBeTruthy();
    const woob = within(panel).getByRole('link', { name: /Woob official site/ });
    expect(woob.getAttribute('href')).toBe(WOOB_SITE_URL);
    expect(woob.getAttribute('target')).toBe('_blank');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(info.getAttribute('aria-expanded')).toBe('false');
  });

  it('says French banks are local only and leads to the download page', () => {
    renderSection();
    expect(screen.getByText('Local only')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Get the desktop app/ }).getAttribute('href')).toMatch(/\/download$/);
    expect(screen.getByText(/belong to their owners – GlassFolio is not affiliated/)).toBeTruthy();
  });

  it('links the SnapTrade site in a new tab and states GlassFolio is not affiliated with it', () => {
    renderSection();
    const snaptrade = screen.getByRole('link', { name: /SnapTrade official site/ });
    expect(snaptrade.getAttribute('href')).toBe(SNAPTRADE_SITE_URL);
    expect(snaptrade.getAttribute('target')).toBe('_blank');
    expect(snaptrade.getAttribute('rel')).toBe('noopener noreferrer');
    expect(screen.getByText('GlassFolio is not affiliated with SnapTrade.')).toBeTruthy();
  });
});
