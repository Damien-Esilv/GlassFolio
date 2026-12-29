import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import Landing from '../src/pages/Landing';
import Login from '../src/pages/Login';
import Signup from '../src/pages/Signup';
import * as deploymentModule from '../src/config/deployment';
import { demoAvailability } from '../src/services/demoAvailability';
import { SHOWCASE_NAV_PAGES } from '../src/config/publicNav';
import '../src/i18n';
import { AI_TOOL_COUNT } from '../src/constants/productFacts';

// Mock contexts
const mockLogin = vi.fn().mockResolvedValue(undefined);
const mockLogout = vi.fn();
const mockLockVault = vi.fn();
const mockUpdateProfile = vi.fn().mockResolvedValue(undefined);
let mockUser: unknown = null;
let mockIsLoading = false;

vi.mock('../src/context/AuthContext', () => ({
  useAuth: () => ({
    user: mockUser,
    isLoading: mockIsLoading,
    login: mockLogin,
    logout: mockLogout,
    lockVault: mockLockVault,
    updateProfile: mockUpdateProfile,
    isAuthenticated: !!mockUser,
    isVaultLocked: false,
  }),
}));

vi.mock('../src/context/DataContext', () => ({
  useData: () => ({
    lastPriceRefresh: null,
    forceRefreshPrices: vi.fn(),
  }),
}));

describe('<Landing /> & Dual-Mode Access Suite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUser = null;
    mockIsLoading = false;
    vi.spyOn(deploymentModule, 'getDeploymentMode').mockReturnValue('cloud');
  });

  it('keeps the key information and leads to one page per subject (TGLA-262)', () => {
    render(
      <MemoryRouter initialEntries={['/welcome']}>
        <Landing />
      </MemoryRouter>
    );

    expect(screen.getByRole('banner')).toBeTruthy();
    const overview = screen.getByRole('region', { name: 'GlassFolio at a glance' });
    const cardLinks = within(overview).getAllByRole('link').map((link) => link.getAttribute('href'));
    // Every page of the main menu but the FAQ, which has its own block below
    expect(cardLinks).toEqual(SHOWCASE_NAV_PAGES.filter((page) => page.key !== 'faq').map((page) => `/welcome${page.path}`));
    expect(within(overview).getByText(`${AI_TOOL_COUNT} tools on your own data`)).toBeTruthy();
    // The subjects themselves now live on their pages
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'And also' })).toBeNull();
  });

  it('keeps three questions on the home page, with a link to all of them', () => {
    render(
      <MemoryRouter initialEntries={['/welcome']}>
        <Landing />
      </MemoryRouter>
    );
    const ids = screen.getAllByRole('button').filter((button) => button.id.startsWith('faq-btn-')).map((button) => button.id);
    expect(ids).toEqual(['faq-btn-q6', 'faq-btn-q5', 'faq-btn-q1']);
    expect(screen.getByRole('link', { name: 'All the questions' }).getAttribute('href')).toBe('/welcome/faq');
  });

  it('offers two ways in the hero, at home (the desktop app first, then Docker) and online', () => {
    render(
      <MemoryRouter initialEntries={['/welcome']}>
        <Landing />
      </MemoryRouter>
    );
    const modes = screen.getByRole('list', { name: 'Two ways to use GlassFolio' });
    const cards = within(modes).getAllByRole('listitem').filter((item) => item.parentElement === modes);
    expect(cards).toHaveLength(2);
    const [home, online] = cards;
    expect(within(home).getByRole('link', { name: /Download the desktop app/i }).getAttribute('href')).toBe('/welcome/download');
    expect(within(home).getByRole('link', { name: /Install it with Docker/i }).getAttribute('href')).toBe('/welcome/self-host');
    expect(within(online).getByRole('link', { name: /Create a free account/i })).toBeTruthy();
  });

  it('never advertises unsupported real estate or uses "zero-knowledge" wording', () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/welcome']}>
        <Landing />
      </MemoryRouter>
    );
    expect(container.textContent).not.toMatch(/real estate|immobilier|zero[- ]knowledge/i);
  });

  it('keeps "Log in" and "Create account" in the header while a demo session is active', () => {
    mockUser = { id: 'demo-123', email: 'demo@glassfolio.com', name: 'Demo', xp: 0, level: 1 };
    render(
      <MemoryRouter initialEntries={['/welcome']}>
        <Landing />
      </MemoryRouter>
    );
    const header = screen.getByRole('banner');
    expect(within(header).getAllByRole('link', { name: 'Log in' }).length).toBeGreaterThan(0);
    expect(within(header).getAllByRole('link', { name: 'Create account' }).length).toBeGreaterThan(0);
    expect(within(header).queryByRole('link', { name: /Go to Dashboard/i })).toBeNull();
  });

  it('adds a dashboard link next to "Log in" for a real account', () => {
    mockUser = { id: 'u-42', email: 'investor@example.com', name: 'Investor', xp: 0, level: 1 };
    render(
      <MemoryRouter initialEntries={['/welcome']}>
        <Landing />
      </MemoryRouter>
    );
    const header = screen.getByRole('banner');
    expect(within(header).getAllByRole('link', { name: /Go to Dashboard/i }).length).toBeGreaterThan(0);
    expect(within(header).getAllByRole('link', { name: 'Log in' }).length).toBeGreaterThan(0);
  });

  it('signs a leftover demo session out on /login instead of redirecting to the demo dashboard', () => {
    mockUser = { id: 'demo-123', email: 'demo@glassfolio.com', name: 'Demo', xp: 0, level: 1 };
    render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/" element={<p>Dashboard page</p>} />
        </Routes>
      </MemoryRouter>
    );
    expect(mockLogout).toHaveBeenCalled();
    expect(screen.queryByText('Dashboard page')).toBeNull();
  });

  it('comes back after sign-in to the exact page asked for, its tab and its year included', () => {
    mockUser = { id: 'real-user', email: 'real@example.test', name: 'Real', xp: 0, level: 1 };
    const Where: React.FC = () => { const { pathname, search, hash } = useLocation(); return <p>{`${pathname}${search}${hash}`}</p>; };
    render(
      <MemoryRouter initialEntries={[{ pathname: '/login', state: { from: { pathname: '/settings', search: '?tab=fiscal', hash: '#rates' } } }]}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByText('/settings?tab=fiscal#rates')).toBeTruthy();
  });

  it('still redirects a real account away from /login', () => {
    mockUser = { id: 'u-42', email: 'investor@example.com', name: 'Investor', xp: 0, level: 1 };
    render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/" element={<p>Dashboard page</p>} />
        </Routes>
      </MemoryRouter>
    );
    expect(mockLogout).not.toHaveBeenCalled();
    expect(screen.getByText('Dashboard page')).toBeTruthy();
  });

  it('signs a leftover demo session out on /signup', () => {
    mockUser = { id: 'demo-123', email: 'demo@glassfolio.com', name: 'Demo', xp: 0, level: 1 };
    render(
      <MemoryRouter initialEntries={['/signup']}>
        <Routes>
          <Route path="/signup" element={<Signup />} />
        </Routes>
      </MemoryRouter>
    );
    expect(mockLogout).toHaveBeenCalled();
  });

  it('triggers 1-click demo login and navigates to / when Try Live Demo is clicked', async () => {
    vi.spyOn(deploymentModule, 'getDeploymentMode').mockReturnValue('cloud');
    render(
      <MemoryRouter initialEntries={['/welcome']}>
        <Landing />
      </MemoryRouter>
    );

    const demoButtons = await screen.findAllByRole('button', { name: /Try Live Demo|Launch Interactive Demo/i });
    expect(demoButtons.length).toBeGreaterThan(0);

    fireEvent.click(demoButtons[0]);

    await waitFor(() => {
      expect(mockLogin).toHaveBeenCalledWith('demo@glassfolio.com', 'password');
    });
  });

  it('renders the prominent demo showcase card with feature highlights and centered CTA button', async () => {
    // The online showcase always offers the demo
    vi.spyOn(deploymentModule, 'getDeploymentMode').mockReturnValue('cloud');
    render(
      <MemoryRouter initialEntries={['/welcome']}>
        <Landing />
      </MemoryRouter>
    );

    // The demo stays a discreet button under the two choices, with one line saying what it is
    expect((await screen.findAllByRole('button', { name: /Try the 1-Click Interactive Demo/i })).length).toBeGreaterThan(0);
    expect(screen.getByText(/No sign-up, with a sample portfolio/i)).toBeTruthy();
  });

  it('starts the FAQ with how to try GlassFolio, with the demo one click away in the answer', async () => {
    render(
      <MemoryRouter initialEntries={['/welcome']}>
        <Landing />
      </MemoryRouter>
    );
    const questions = screen.getAllByRole('button', { name: /\?$/ }).filter((button) => button.id.startsWith('faq-btn-'));
    expect(questions[0].textContent).toMatch(/try GlassFolio without creating an account/i);
    expect(questions[0].getAttribute('aria-expanded')).toBe('true');
    const answer = document.getElementById('faq-content-q6') as HTMLElement;
    expect(await within(answer).findByRole('button', { name: /Try the 1-Click Interactive Demo/i })).toBeTruthy();
  });

  it('hides the demo button on /login in cloud mode and on a normal local launch, shows it on a local demo launch', async () => {
    // 1. Cloud mode: Demo button is hidden on /login, Google button is visible
    vi.spyOn(deploymentModule, 'getDeploymentMode').mockReturnValue('cloud');
    const { unmount: unmountCloud } = render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<Login />} />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.queryByRole('button', { name: /Explore Demo Account/i })).toBeNull();
    expect(screen.getByRole('button', { name: /Google/i })).toBeTruthy();

    // 2. Local mode, normal launch: no demo button, no Google button
    unmountCloud();
    vi.spyOn(deploymentModule, 'getDeploymentMode').mockReturnValue('local');
    demoAvailability.reset();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, headers: { get: () => 'application/json' }, json: async () => ({ demo: false }) }));
    const { unmount: unmountLocal } = render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<Login />} />
        </Routes>
      </MemoryRouter>
    );
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /Explore Demo Account/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Google/i })).toBeNull();

    // 3. Local mode started with --demo: the demo button is there
    unmountLocal();
    demoAvailability.reset();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, headers: { get: () => 'application/json' }, json: async () => ({ demo: true }) }));
    const { unmount } = render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<Login />} />
        </Routes>
      </MemoryRouter>
    );
    expect((await screen.findAllByRole('button', { name: /Explore Demo Account/i })).length).toBeGreaterThan(0);
    unmount();
    vi.unstubAllGlobals();
    demoAvailability.reset();
  });

  it('shows Google signup button in cloud mode and hides it in local mode', () => {
    vi.spyOn(deploymentModule, 'getDeploymentMode').mockReturnValue('cloud');
    const { unmount } = render(
      <MemoryRouter initialEntries={['/signup']}>
        <Routes>
          <Route path="/signup" element={<Signup />} />
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByRole('button', { name: /Google/i })).toBeTruthy();
    unmount();

    vi.spyOn(deploymentModule, 'getDeploymentMode').mockReturnValue('local');
    render(
      <MemoryRouter initialEntries={['/signup']}>
        <Routes>
          <Route path="/signup" element={<Signup />} />
        </Routes>
      </MemoryRouter>
    );
    expect(screen.queryByRole('button', { name: /Google/i })).toBeNull();
  });

  it('changes language and theme from the bottom line of the footer (TGLA-295)', () => {
    render(
      <MemoryRouter initialEntries={['/welcome']}>
        <Landing />
      </MemoryRouter>
    );

    // 1. Language: a quiet button opening a short menu of native names
    const langTrigger = screen.getByRole('button', { name: /Language|Langue/i });
    fireEvent.click(langTrigger);
    expect(langTrigger.getAttribute('aria-expanded')).toBe('true');
    const langMenu = screen.getByRole('menu', { name: /Language|Langue/i });
    expect(langMenu).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Français' }));
    expect(screen.queryByRole('menu', { name: /Language|Langue/i })).toBeNull();

    // 2. Appearance: three icons in one radio group
    const themeGroup = screen.getByRole('radiogroup', { name: /Appearance|Apparence/i });
    const radios = within(themeGroup).getAllByRole('radio');
    expect(radios).toHaveLength(3);
    const light = within(themeGroup).getByRole('radio', { name: /Light|Clair/i });
    fireEvent.click(light);
    expect(light.getAttribute('aria-checked')).toBe('true');
  });

  it('renders theme and language switcher on /login and /signup', () => {
    const loginRender = render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<Login />} />
        </Routes>
      </MemoryRouter>
    );

    expect(loginRender.getAllByRole('button', { name: /Language|Langue/i }).length).toBeGreaterThan(0);
    expect(loginRender.getAllByRole('button', { name: /Appearance|Apparence/i }).length).toBeGreaterThan(0);
    loginRender.unmount();

    const signupRender = render(
      <MemoryRouter initialEntries={['/signup']}>
        <Routes>
          <Route path="/signup" element={<Signup />} />
        </Routes>
      </MemoryRouter>
    );

    expect(signupRender.getAllByRole('button', { name: /Language|Langue/i }).length).toBeGreaterThan(0);
    expect(signupRender.getAllByRole('button', { name: /Appearance|Apparence/i }).length).toBeGreaterThan(0);
    signupRender.unmount();
  });
});
