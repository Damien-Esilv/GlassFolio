/**
 * Pages of the public main menu (TGLA-261..263): each one holds what the long home page used to, so no
 * information was lost when the sections became pages, and ends with the questions about its subject.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import Features from '../../../src/pages/Features';
import Sync from '../../../src/pages/Sync';
import Security from '../../../src/pages/Security';
import Ai from '../../../src/pages/Ai';
import LocalCloud from '../../../src/pages/LocalCloud';
import Faq from '../../../src/pages/Faq';
import * as deploymentModule from '../../../src/config/deployment';
import { SHOWCASE_BANKS } from '../../../src/config/showcaseBanks';
import { MCP_CLIENTS } from '../../../src/config/mcpClients';
import { FAQ_KEYS } from '../../../src/components/landing/FaqAccordion';
import i18n from '../../../src/i18n';

vi.mock('../../../src/context/AuthContext', () => ({
  useAuth: () => ({ user: null, isLoading: false, login: vi.fn(), logout: vi.fn(), isAuthenticated: false }),
}));

const PAGES: Record<string, React.ReactElement> = {
  '/features': <Features />,
  '/sync': <Sync />,
  '/security': <Security />,
  '/ai': <Ai />,
  '/local-cloud': <LocalCloud />,
  '/faq': <Faq />,
};

const renderAt = (path: string): void => {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/features" element={PAGES['/features']} />
        <Route path="/sync" element={PAGES['/sync']} />
        <Route path="/security" element={PAGES['/security']} />
        <Route path="/ai" element={PAGES['/ai']} />
        <Route path="/local-cloud" element={PAGES['/local-cloud']} />
        <Route path="/faq" element={PAGES['/faq']} />
      </Routes>
    </MemoryRouter>
  );
};

/** The FAQ questions rendered on the page, in order */
const questions = (): string[] =>
  screen
    .getAllByRole('button')
    .filter((button) => button.id.startsWith('faq-btn-'))
    .map((button) => button.id.replace('faq-btn-', ''));

describe('Pages of the public main menu', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    vi.spyOn(deploymentModule, 'getAppTarget').mockReturnValue('showcase');
    Element.prototype.scrollIntoView = vi.fn();
    await i18n.changeLanguage('en');
  });

  it('Features: the guided tour is the page, with "And also" and the questions about features', () => {
    renderAt('/features');
    expect(screen.getByRole('heading', { level: 1, name: 'Your wealth, cash flow and taxes in one place' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Your cash flow, month after month' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'And also' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Several independent vaults' })).toBeTruthy();
    expect(questions()).toEqual(['q2', 'q3']);
    // A page of the main menu has no "back to home" link above its title
    expect(screen.queryByRole('link', { name: 'Back to the home page' })).toBeNull();
  });

  it('Features: the broker names carry the nominative trademark notice of the footer', () => {
    renderAt('/features');
    expect(screen.getAllByText(/BoursoBank, Trade Republic, Binance, Kraken/i).length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText(/Nominative Trademark Use/i).length).toBeGreaterThan(0);
  });

  it('Sync: banks, brokers and wallets each have their strip, the banks an "i" with the full list', () => {
    renderAt('/sync');
    expect(screen.getByRole('heading', { level: 1, name: 'Your accounts update themselves' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'The French banks of Woob' })).toBeTruthy();
    const banksRow = screen.getByRole('list', { name: 'Banks' });
    const savingsRow = screen.getByRole('list', { name: 'Brokers, savings and life insurance' });
    const named = [banksRow, savingsRow].flatMap((list) =>
      within(list).getAllByRole('listitem').filter((item) => item.getAttribute('aria-hidden') !== 'true')
    );
    expect(named).toHaveLength(SHOWCASE_BANKS.length);
    expect(screen.getByRole('list', { name: 'Brokers supported by SnapTrade' })).toBeTruthy();
    expect(screen.getByRole('list', { name: 'Networks the wallets read' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'More about the banks Woob reads' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Pause/ })).toBeNull();
    expect(screen.getByText(/not affiliated with any of these companies/)).toBeTruthy();
  });

  it('Sync: the three ways to sync, how it works, and a link to what each sync keeps', () => {
    renderAt('/sync');
    expect(screen.getByRole('heading', { name: 'Brokers, with your API keys' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Crypto wallets, read-only' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'How it works' })).toBeTruthy();
    expect(screen.getByText('Syncs run on their own')).toBeTruthy();
    expect(screen.getByRole('link', { name: /What each sync keeps/ }).getAttribute('href')).toBe('/security#sync-secrets');
    expect(questions()).toEqual(['q11', 'q12', 'q3']);
  });

  it('Security: the three stages, the keys and the block the sync page links to', () => {
    renderAt('/security');
    expect(screen.getByRole('heading', { level: 1, name: 'Security and privacy by design' })).toBeTruthy();
    expect(screen.getByText('On your device')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Key management, local and cloud' })).toBeTruthy();
    expect(document.getElementById('sync-secrets')).not.toBeNull();
    expect(questions()).toEqual(['q1']);
  });

  it('AI: the three runtimes, the guardrails, the providers of the assistant and every MCP client of the shared list', () => {
    renderAt('/ai');
    expect(screen.getByRole('heading', { level: 1, name: 'Choose where your AI runs' })).toBeTruthy();
    expect(screen.getByText('Local model')).toBeTruthy();
    const providers = within(screen.getByRole('list', { name: 'AI providers of the built-in assistant' }))
      .getAllByRole('listitem')
      .map((item) => item.textContent);
    expect(providers).toEqual(['OpenAI', 'Anthropic Claude', 'Google Gemini', 'Groq', 'OpenRouter', 'Ollama, on your computer']);
    const clients = screen.getByRole('heading', { name: 'Works with your AI tools' }).parentElement as HTMLElement;
    for (const client of MCP_CLIENTS) expect(within(clients).getByText(client.name)).toBeTruthy();
    // Ollama runs the built-in assistant: it is a provider, not an MCP client
    expect(within(clients).queryByText(/Ollama/)).toBeNull();
    expect(screen.getByRole('link', { name: 'MCP setup guide' }).getAttribute('href')).toBe('/docs');
    expect(questions()).toEqual(['q4']);
  });

  it('AI: example questions show the tools called, and a change waits for approval', () => {
    renderAt('/ai');
    expect(screen.getByRole('heading', { name: 'Ask it about your money' })).toBeTruthy();
    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(5);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText('get_asset_allocation')).toBeTruthy();
    expect(screen.queryByText('Your approval is needed')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: /Warn me if Bitcoin falls/ }));
    expect(screen.getByRole('tab', { name: /Warn me if Bitcoin falls/ }).getAttribute('aria-selected')).toBe('true');
  });

  it('Local or cloud: the three ways, the comparison and the questions about installing', () => {
    renderAt('/local-cloud');
    expect(screen.getByRole('heading', { level: 1, name: 'Three ways to use GlassFolio' })).toBeTruthy();
    expect(screen.getByRole('table')).toBeTruthy();
    expect(screen.getByRole('button', { name: /without Docker or a browser tab/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /warn me the first time I open the desktop app/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /password manager’s autofill or a passkey/i })).toBeTruthy();
    // closed answers stay in the page for crawlers
    expect(screen.getByText(/Open Anyway/)).toBeTruthy();
    // Docker: the published image first, building it yourself second
    expect(screen.getByRole('link', { name: 'ghcr.io/damien-esilv/glassfolio' }).getAttribute('href')).toBe('https://github.com/Damien-Esilv/GlassFolio/pkgs/container/glassfolio');
    expect(screen.getByRole('link', { name: 'Build it from the source' }).getAttribute('href')).toBe('/self-host#source');
    expect(questions()).toEqual(['q5', 'q8', 'q9', 'q10', 'q7']);
  });

  it('FAQ: every question, in the usual order, under the page title', () => {
    renderAt('/faq');
    expect(screen.getByRole('heading', { level: 1, name: 'Everything you need to know about GlassFolio' })).toBeTruthy();
    expect(questions()).toEqual([...FAQ_KEYS]);
    expect(screen.queryByRole('link', { name: 'All the questions' })).toBeNull();
  });

  it('FAQ: a question opens its answer', () => {
    renderAt('/faq');
    fireEvent.click(screen.getByText(/Does the tax engine replace an official tax return/i));
    expect(screen.getByText(/the engine is modular so other jurisdictions can be added/i)).toBeTruthy();
  });

  it('every page but the FAQ ends with a link to all the questions', () => {
    for (const path of ['/features', '/sync', '/security', '/ai', '/local-cloud']) {
      const { unmount } = render(
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path={path} element={PAGES[path]} />
          </Routes>
        </MemoryRouter>
      );
      expect(screen.getByRole('link', { name: 'All the questions' }).getAttribute('href')).toBe('/faq');
      unmount();
    }
  });
});
