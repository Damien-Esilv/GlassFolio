import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { LegacyHashRedirect } from '../../../src/components/ui/LegacyHashRedirect';
import * as deploymentModule from '../../../src/config/deployment';

const LocationDisplay: React.FC = () => {
  const location = useLocation();
  return <div data-testid="location-path">{location.pathname}{location.search}</div>;
};

describe('LegacyHashRedirect (TGLA-067)', () => {
  const originalLocation = window.location;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    delete (window as any).location;
    (window as any).location = originalLocation;
  });

  it('redirects legacy #/welcome hash to clean path /welcome', () => {
    delete (window as any).location;
    window.location = new URL('https://glassfolio.dev/#/welcome') as any;

    const { getByTestId } = render(
      <MemoryRouter initialEntries={['/']}>
        <LegacyHashRedirect />
        <LocationDisplay />
        <Routes>
          <Route path="/" element={<div>Home</div>} />
          <Route path="/welcome" element={<div>Welcome</div>} />
        </Routes>
      </MemoryRouter>
    );

    expect(getByTestId('location-path').textContent).toBe('/welcome');
  });

  it('redirects legacy #/login?demo=1 preserving query parameters', () => {
    delete (window as any).location;
    window.location = new URL('https://app.glassfolio.dev/#/login?demo=1') as any;

    const { getByTestId } = render(
      <MemoryRouter initialEntries={['/']}>
        <LegacyHashRedirect />
        <LocationDisplay />
        <Routes>
          <Route path="/" element={<div>Home</div>} />
          <Route path="/login" element={<div>Login</div>} />
        </Routes>
      </MemoryRouter>
    );

    expect(getByTestId('location-path').textContent).toBe('/login?demo=1');
  });

  it('preserves hash and does not redirect when hash contains Supabase OAuth access_token', () => {
    delete (window as any).location;
    window.location = new URL('https://app.glassfolio.dev/#access_token=sb-mock-token-123&expires_in=3600') as any;

    const { getByTestId } = render(
      <MemoryRouter initialEntries={['/']}>
        <LegacyHashRedirect />
        <LocationDisplay />
        <Routes>
          <Route path="/" element={<div>Home</div>} />
        </Routes>
      </MemoryRouter>
    );

    expect(getByTestId('location-path').textContent).toBe('/');
  });

  it('does nothing when hash is empty', () => {
    delete (window as any).location;
    window.location = new URL('https://app.glassfolio.dev/portfolio') as any;

    const { getByTestId } = render(
      <MemoryRouter initialEntries={['/portfolio']}>
        <LegacyHashRedirect />
        <LocationDisplay />
        <Routes>
          <Route path="/portfolio" element={<div>Portfolio</div>} />
        </Routes>
      </MemoryRouter>
    );

    expect(getByTestId('location-path').textContent).toBe('/portfolio');
  });

  it('sends a section anchor of the old one-page home to its page (TGLA-261)', () => {
    vi.spyOn(deploymentModule, 'getAppTarget').mockReturnValue('showcase');
    delete (window as any).location;
    window.location = new URL('https://glassfolio.dev/fr#local-cloud') as any;

    const { getByTestId } = render(
      <MemoryRouter initialEntries={['/']}>
        <LegacyHashRedirect />
        <LocationDisplay />
      </MemoryRouter>
    );

    expect(getByTestId('location-path').textContent).toBe('/local-cloud');
  });

  it('sends "And also" to the features page, under /welcome in the unified build', () => {
    vi.spyOn(deploymentModule, 'getAppTarget').mockReturnValue('unified');
    delete (window as any).location;
    window.location = new URL('http://localhost:3780/welcome#more') as any;

    const { getByTestId } = render(
      <MemoryRouter initialEntries={['/welcome']}>
        <LegacyHashRedirect />
        <LocationDisplay />
      </MemoryRouter>
    );

    expect(getByTestId('location-path').textContent).toBe('/welcome/features');
  });

  it('leaves a section anchor alone outside the home page', () => {
    vi.spyOn(deploymentModule, 'getAppTarget').mockReturnValue('showcase');
    delete (window as any).location;
    window.location = new URL('https://glassfolio.dev/security#sync') as any;

    const { getByTestId } = render(
      <MemoryRouter initialEntries={['/security']}>
        <LegacyHashRedirect />
        <LocationDisplay />
      </MemoryRouter>
    );

    expect(getByTestId('location-path').textContent).toBe('/security');
  });
});
