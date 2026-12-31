import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Layout from '../../../src/components/Layout';
import { saveMcpBridgeSettings } from '../../../src/services/mcpBridge/mcpBridgeSettings';

// Mock AIChatPanel to keep tests lightweight
vi.mock('../../../src/components/ai/AIChatPanel', () => ({
  default: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div data-testid="ai-chat-panel" /> : null,
}));

vi.mock('../../../src/components/mcp/McpBridgeHost', () => ({ default: () => <div data-testid="mcp-bridge" /> }));

// Mock react-i18next
vi.mock('react-i18next', async importOriginal => ({
  ...await importOriginal<typeof import('react-i18next')>(),
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

// Mock contexts
const mockUseAuth = vi.fn();
vi.mock('../../../src/context/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

const mockUseData = vi.fn();
vi.mock('../../../src/context/DataContext', () => ({
  useData: () => mockUseData(),
}));

describe('<Layout /> Route Shell Resilience', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    mockUseData.mockReturnValue({
      lastPriceRefresh: null,
      forceRefreshPrices: vi.fn(),
    });
  });

  it('renders only children without sidebar or header when user is unauthenticated', () => {
    mockUseAuth.mockReturnValue({
      user: null,
      logout: vi.fn(),
      lockVault: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={['/']}>
        <Layout>
          <div data-testid="child-content">Landing or Login Page</div>
        </Layout>
      </MemoryRouter>
    );

    expect(screen.getByTestId('child-content')).toBeTruthy();
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(screen.queryByRole('banner')).toBeNull();
  });

  it('renders children in full screen without sidebar or header on /login even if user is authenticated', () => {
    mockUseAuth.mockReturnValue({
      user: {
        id: 'user-demo',
        name: 'Alex Trader',
        email: 'alex@trader.com',
      },
      logout: vi.fn(),
      lockVault: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={['/login']}>
        <Layout>
          <div data-testid="login-content">Login Full Screen</div>
        </Layout>
      </MemoryRouter>
    );

    expect(screen.getByTestId('login-content')).toBeTruthy();
    // Sidebar and Header must NOT be rendered on /login
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(screen.queryByRole('banner')).toBeNull();
    expect(screen.queryByText('Alex Trader')).toBeNull();
  });

  it('renders children in full screen without sidebar or header on /signup even if user is authenticated', () => {
    mockUseAuth.mockReturnValue({
      user: {
        id: 'user-demo',
        name: 'Alex Trader',
        email: 'alex@trader.com',
      },
      logout: vi.fn(),
      lockVault: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={['/signup']}>
        <Layout>
          <div data-testid="signup-content">Signup Full Screen</div>
        </Layout>
      </MemoryRouter>
    );

    expect(screen.getByTestId('signup-content')).toBeTruthy();
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(screen.queryByRole('banner')).toBeNull();
    expect(screen.queryByText('Alex Trader')).toBeNull();
  });

  it('renders children in full screen without sidebar or header on /welcome, /legal, /terms even if user is authenticated', () => {
    mockUseAuth.mockReturnValue({
      user: {
        id: 'user-demo',
        name: 'Alex Trader',
        email: 'alex@trader.com',
      },
      logout: vi.fn(),
      lockVault: vi.fn(),
    });

    for (const route of ['/welcome', '/legal', '/terms', '/privacy', '/cookies', '/accessibility']) {
      const { unmount } = render(
        <MemoryRouter initialEntries={[route]}>
          <Layout>
            <div data-testid={`route-${route}`}>Content</div>
          </Layout>
        </MemoryRouter>
      );

      expect(screen.queryByRole('navigation')).toBeNull();
      expect(screen.queryByRole('banner')).toBeNull();
      unmount();
    }
  });

  it('renders full dashboard layout shell with sidebar and header on protected routes and shifts main shell when AI panel opens', async () => {
    mockUseAuth.mockReturnValue({
      user: {
        id: 'user-demo',
        name: 'Alex Trader',
        email: 'alex@trader.com',
      },
      logout: vi.fn(),
      lockVault: vi.fn(),
    });

    const { container } = render(
      <MemoryRouter initialEntries={['/']}>
        <Layout>
          <div data-testid="dashboard-content">Dashboard Content</div>
        </Layout>
      </MemoryRouter>
    );

    expect(screen.getByTestId('dashboard-content')).toBeTruthy();
    expect(screen.getAllByRole('navigation').length).toBeGreaterThan(0);
    expect(screen.getByRole('banner')).toBeTruthy();
    expect(screen.getByText('Alex Trader')).toBeTruthy();

    // Keyboard: the first link jumps over the menu, to the page itself (TGLA-425)
    fireEvent.click(screen.getByText('navigation:skipToContent'));
    expect(document.activeElement).toBe(screen.getByRole('main'));

    // Open AI panel via header button
    const root = container.firstElementChild as HTMLElement;
    expect(root.style.getPropertyValue('--gf-ai-panel-w')).toBe('0px');
    fireEvent.click(screen.getByLabelText('navigation:header.assistant'));
    expect(await screen.findByTestId('ai-chat-panel')).toBeTruthy();
    expect(root.style.getPropertyValue('--gf-ai-panel-w')).toBe('420px');
    expect(screen.getByTestId('main-content-shell').className).toContain('lg:pr-(--gf-ai-panel-w)');
  });

  it('brings the bridge of the AI clients once they are allowed, not before (TGLA-443)', async () => {
    mockUseAuth.mockReturnValue({ user: { id: 'user-demo', name: 'Alex Trader', email: 'alex@trader.com' }, logout: vi.fn(), lockVault: vi.fn() });
    render(<MemoryRouter initialEntries={['/']}><Layout><div /></Layout></MemoryRouter>);
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(screen.queryByTestId('mcp-bridge')).toBeNull();
    act(() => { saveMcpBridgeSettings({ enabled: true }); });
    expect(await screen.findByTestId('mcp-bridge')).toBeTruthy();
  });
});
