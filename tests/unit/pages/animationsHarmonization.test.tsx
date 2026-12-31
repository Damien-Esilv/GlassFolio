import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import DeclarationAssistant from '../../../src/pages/DeclarationAssistant';
import TaxOptimization from '../../../src/pages/TaxOptimization';
import Settings from '../../../src/pages/Settings';

vi.mock('react-i18next', async importOriginal => ({
  ...await importOriginal<typeof import('react-i18next')>(),
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'fr' },
  }),
}));

const mockAuthUser = {
  id: 'test-user',
  email: 'test@example.com',
  name: 'Test User',
  level: 4,
  xp: 1200,
  preferences: {
    language: 'fr',
    currency: 'EUR',
    fiscalProfile: {
      taxResidenceCountries: ['FR'],
      familyStatus: 'single',
      fiscalShares: 1,
    },
  },
};

vi.mock('../../../src/context/AuthContext', () => ({
  useAuth: () => ({
    user: mockAuthUser,
    updateProfile: vi.fn(),
    logout: vi.fn(),
  }),
}));

vi.mock('../../../src/context/DataContext', () => ({
  useData: () => ({
    transactions: [],
    positions: [],
    alerts: [],
    goals: [],
    achievements: [],
    xpEvents: [],
    isLoading: false,
    refreshData: vi.fn(),
  }),
}));

describe('Animation & Display Harmonization', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // The tax pages compute their report from the journal (taxReportService): their first frame already shows the
  // disclaimer, which enters like TaxHub's cards
  describe('DeclarationAssistant', () => {
    it('uses animate-slide-in-left like TaxHub without parent animate-fade-in', () => {
      const { container } = render(
        <MemoryRouter>
          <DeclarationAssistant />
        </MemoryRouter>
      );

      const rootDiv = container.firstElementChild as HTMLElement;
      expect(rootDiv.className).not.toContain('animate-fade-in');
      expect(container.querySelectorAll('.animate-slide-in-left').length).toBeGreaterThan(0);
    });
  });

  describe('TaxOptimization', () => {
    it('uses animate-slide-in-left cards like TaxHub and does not wrap in animate-fade-in', () => {
      const { container } = render(
        <MemoryRouter>
          <TaxOptimization />
        </MemoryRouter>
      );

      const rootDiv = container.firstElementChild as HTMLElement;
      expect(rootDiv.className).not.toContain('animate-fade-in');
      expect(container.querySelectorAll('.animate-slide-in-left').length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('Settings', () => {
    it('renders tabs instantly without animate-fade-in on tab containers', () => {
      const { container } = render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>
      );

      // Main content area does not contain animate-fade-in for tab panels
      const animatedFadeIn = container.querySelectorAll('.animate-fade-in');
      expect(animatedFadeIn.length).toBe(0);
    });
  });
});
