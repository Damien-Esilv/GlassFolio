import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LandingHeader } from '../../../src/components/landing/LandingHeader';
import { SHOWCASE_NAV_PAGES } from '../../../src/config/publicNav';
import * as deploymentModule from '../../../src/config/deployment';
import '../../../src/i18n';
import { GITHUB_REPO_URL } from '../../../src/config/project';

// Mock contexts
const mockLogin = vi.fn().mockResolvedValue(undefined);
const mockLogout = vi.fn();
let mockUser: unknown = null;

vi.mock('../../../src/context/AuthContext', () => ({
  useAuth: () => ({
    user: mockUser,
    isLoading: false,
    login: mockLogin,
    logout: mockLogout,
    isAuthenticated: !!mockUser,
  }),
}));

describe('<LandingHeader />', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    mockUser = null;
  });

  it('renders brand logo pointing to /welcome in local unified dev mode', () => {
    vi.spyOn(deploymentModule, 'getAppTarget').mockReturnValue('unified');
    vi.spyOn(deploymentModule, 'getAppUrl').mockReturnValue('');

    render(
      <MemoryRouter initialEntries={['/welcome']}>
        <LandingHeader />
      </MemoryRouter>
    );

    const brandLink = screen.getByRole('link', { name: /GlassFolio/i });
    expect(brandLink.getAttribute('href')).toBe('/welcome');
  });

  it('renders brand logo pointing to / in cloud showcase mode', () => {
    vi.spyOn(deploymentModule, 'getAppTarget').mockReturnValue('showcase');
    vi.stubEnv('VITE_APP_URL', 'https://app.glassfolio.dev');

    render(
      <MemoryRouter initialEntries={['/']}>
        <LandingHeader />
      </MemoryRouter>
    );

    const brandLink = screen.getByRole('link', { name: /GlassFolio/i });
    expect(brandLink.getAttribute('href')).toBe('/');
  });

  it('links each subject of the main menu to its own page (TGLA-261)', () => {
    vi.spyOn(deploymentModule, 'getAppTarget').mockReturnValue('unified');

    render(
      <MemoryRouter initialEntries={['/welcome']}>
        <LandingHeader />
      </MemoryRouter>
    );

    const securityLink = screen.getAllByRole('link', { name: 'Security' })[0];
    expect(securityLink.getAttribute('href')).toBe('/welcome/security');
  });

  it('displays "Go to Dashboard" linking to / when user is authenticated in same-app mode', () => {
    vi.spyOn(deploymentModule, 'getAppTarget').mockReturnValue('unified');
    vi.spyOn(deploymentModule, 'getAppUrl').mockReturnValue('');
    mockUser = { id: 'u-42', email: 'investor@example.com' };

    render(
      <MemoryRouter initialEntries={['/welcome']}>
        <LandingHeader />
      </MemoryRouter>
    );

    const dashboardLink = screen.getByText(/Go to Dashboard|Tableau de bord/i);
    expect(dashboardLink).toBeTruthy();
    expect(dashboardLink.closest('a')?.getAttribute('href')).toBe('/');
  });

  it('displays "Go to Dashboard" with external URL when app is hosted on subdomain', () => {
    vi.spyOn(deploymentModule, 'getAppTarget').mockReturnValue('showcase');
    vi.stubEnv('VITE_APP_URL', 'https://app.glassfolio.dev');
    mockUser = { id: 'u-42', email: 'investor@example.com' };

    render(
      <MemoryRouter initialEntries={['/']}>
        <LandingHeader />
      </MemoryRouter>
    );

    const dashboardLink = screen.getByText(/Go to Dashboard|Tableau de bord/i);
    expect(dashboardLink).toBeTruthy();
    const href = dashboardLink.closest('a')?.getAttribute('href');
    expect(href).toContain('https://app.glassfolio.dev/');
    expect(href).toMatch(/\?theme=(night|dark|light)&lang=(en|fr)/);
  });
});

describe('<LandingHeader /> self-hosting entry points', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockUser = null;
  });

  it('does not render the redundant GitHub icon link in header', () => {
    render(
      <MemoryRouter initialEntries={['/welcome']}>
        <LandingHeader />
      </MemoryRouter>
    );
    expect(screen.queryByRole('link', { name: /View the source code on GitHub/i })).toBeNull();
  });

  it('lists the pages of the main menu in menu order, under the site root on the showcase', () => {
    vi.spyOn(deploymentModule, 'getAppTarget').mockReturnValue('showcase');
    render(
      <MemoryRouter initialEntries={['/']}>
        <LandingHeader />
      </MemoryRouter>
    );
    const nav = screen.getAllByRole('navigation', { name: 'Main menu' })[0];
    const hrefs = within(nav).getAllByRole('link').map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(SHOWCASE_NAV_PAGES.map((page) => page.path));
    expect(within(nav).getByRole('link', { name: 'Local or cloud' }).getAttribute('href')).toBe('/local-cloud');
  });

  it('highlights the page the visitor is on, and only that one', () => {
    vi.spyOn(deploymentModule, 'getAppTarget').mockReturnValue('showcase');
    render(
      <MemoryRouter initialEntries={['/sync']}>
        <LandingHeader />
      </MemoryRouter>
    );
    const nav = screen.getAllByRole('navigation', { name: 'Main menu' })[0];
    expect(within(nav).getByRole('link', { name: 'Sync' }).getAttribute('aria-current')).toBe('page');
    const current = within(nav).getAllByRole('link').filter((link) => link.getAttribute('aria-current') === 'page');
    expect(current).toHaveLength(1);
  });

  it('lists the same pages in the mobile menu', () => {
    vi.spyOn(deploymentModule, 'getAppTarget').mockReturnValue('showcase');
    render(
      <MemoryRouter initialEntries={['/']}>
        <LandingHeader />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Toggle navigation menu' }));
    const menus = screen.getAllByRole('navigation', { name: 'Main menu' });
    expect(menus).toHaveLength(2);
    const mobileHrefs = within(menus[1]).getAllByRole('link').map((a) => a.getAttribute('href'));
    expect(mobileHrefs).toEqual(SHOWCASE_NAV_PAGES.map((page) => page.path));
  });

  it('links the Install button to the download page, not to an anchor', () => {
    vi.spyOn(deploymentModule, 'getAppTarget').mockReturnValue('showcase');
    render(
      <MemoryRouter initialEntries={['/']}>
        <LandingHeader />
      </MemoryRouter>
    );
    expect(screen.getAllByRole('link', { name: 'Install' })[0].getAttribute('href')).toBe('/download');
  });
});
