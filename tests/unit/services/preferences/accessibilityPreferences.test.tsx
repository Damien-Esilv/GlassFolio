/** Accessibility mode (E64, TGLA-423 to 426): device choice, system contrast, attributes on <html>, AI tools, setting. */
import React from 'react';
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import i18n from '../../../../src/i18n';
import { appStorage } from '../../../../src/services/storage/appStorage';
import { isServerPersistedKey } from '../../../../src/services/storage/storageKeys';
import {
    ACCESSIBILITY_STORAGE_KEY,
    applyAccessibilityAttributes,
    getAccessibilityPreference,
    isAccessibilityOptionOn,
    resetAccessibilityPreference,
    setAccessibilityPreference,
} from '../../../../src/services/preferences/accessibilityPreferences';
import { getAccessibilityPreferenceTool, setAccessibilityPreferenceTool } from '../../../../src/services/ai/tools/preferenceTools';
import { aiToolRegistry } from '../../../../src/services/ai/aiToolRegistry';
import '../../../../src/services/ai/tools';
import { AccessibilitySetting } from '../../../../src/components/settings/AccessibilitySetting';

const root = document.documentElement;
const a11yAttributes = (): string[] => root.getAttributeNames().filter(name => name.startsWith('data-a11y-')).sort();

const mockSystemContrast = (more: boolean): void => {
    vi.stubGlobal('matchMedia', (query: string) => ({
        matches: more && query.includes('prefers-contrast'), media: query, onchange: null,
        addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
    }));
    window.matchMedia = globalThis.matchMedia;
};

describe('accessibility mode (E64)', () => {
    beforeEach(async () => {
        mockSystemContrast(false);
        resetAccessibilityPreference();
        await i18n.changeLanguage('en');
    });
    afterEach(() => vi.unstubAllGlobals());

    it('is a device preference, kept out of the vault and the server', () => {
        expect(isServerPersistedKey(ACCESSIBILITY_STORAGE_KEY)).toBe(false);
    });

    it('changes nothing until it is turned on', () => {
        expect(getAccessibilityPreference()).toMatchObject({ enabled: false, chosen: false });
        expect(a11yAttributes()).toEqual([]);
    });

    it('turns on what helps most people at once, and leaves the rest to choose', () => {
        setAccessibilityPreference({ enabled: true });
        expect(a11yAttributes()).toEqual(['data-a11y-contrast', 'data-a11y-markers', 'data-a11y-targets', 'data-a11y-text']);
        expect(root.getAttribute('data-a11y-text')).toBe('large');
    });

    it('switches each option on its own, and finds them again after turning the mode off', () => {
        setAccessibilityPreference({ enabled: true, textSize: 'larger', options: { contrast: false, colorSafe: true } });
        expect(root.getAttribute('data-a11y-text')).toBe('larger');
        expect(root.hasAttribute('data-a11y-contrast')).toBe(false);
        expect(root.getAttribute('data-a11y-color-safe')).toBe('on');
        setAccessibilityPreference({ enabled: false });
        expect(a11yAttributes()).toEqual([]);
        setAccessibilityPreference({ enabled: true });
        expect(getAccessibilityPreference()).toMatchObject({ textSize: 'larger', options: { contrast: false, colorSafe: true } });
        setAccessibilityPreference({ enabled: true, textSize: 'standard' });
        expect(root.hasAttribute('data-a11y-text')).toBe(false);
    });

    it('follows a system that asks for more contrast, until a choice is made', () => {
        mockSystemContrast(true);
        applyAccessibilityAttributes();
        expect(isAccessibilityOptionOn('contrast')).toBe(true);
        expect(a11yAttributes()).toEqual(['data-a11y-contrast']);
        setAccessibilityPreference({ enabled: false });
        expect(isAccessibilityOptionOn('contrast')).toBe(false);
    });

    it('ignores a damaged or unknown stored value', () => {
        appStorage.setItem(ACCESSIBILITY_STORAGE_KEY, '{oops');
        expect(getAccessibilityPreference()).toMatchObject({ enabled: false, chosen: false });
        appStorage.setItem(ACCESSIBILITY_STORAGE_KEY, JSON.stringify({ enabled: true, textSize: 'huge', options: { contrast: 'yes', spacing: true } }));
        expect(getAccessibilityPreference()).toMatchObject({ enabled: true, textSize: 'large', options: { contrast: true, spacing: true } });
    });

    it('is registered for the AI assistant, which reads and changes the same choice', async () => {
        expect(aiToolRegistry.getTool('get_accessibility_preference')).toBeDefined();
        expect(aiToolRegistry.getTool('set_accessibility_preference')).toBeDefined();
        const result = await setAccessibilityPreferenceTool.execute({ enabled: true, textSize: 'larger', options: { spacing: true } });
        expect(result).toMatchObject({ enabled: true, textSize: 'larger', active: { spacing: true, contrast: true, colorSafe: false } });
        expect(await getAccessibilityPreferenceTool.execute({})).toEqual(result);
        await expect(setAccessibilityPreferenceTool.execute({ enabled: 'yes' } as never)).rejects.toThrow(/enabled/);
        await expect(setAccessibilityPreferenceTool.execute({ enabled: true, textSize: 'huge' } as never)).rejects.toThrow(/textSize/);
    });

    it('is set in Settings: one switch, then the text size and each option', () => {
        render(<AccessibilitySetting />);
        const master = screen.getByRole('switch', { name: 'Accessibility mode' });
        expect(master).toHaveAttribute('aria-checked', 'false');
        expect(screen.queryByRole('radiogroup')).toBeNull();
        fireEvent.click(master);
        expect(master).toHaveAttribute('aria-checked', 'true');
        expect(screen.getByRole('radio', { name: 'Large' })).toHaveAttribute('aria-checked', 'true');
        fireEvent.click(screen.getByRole('radio', { name: 'Very large' }));
        expect(root.getAttribute('data-a11y-text')).toBe('larger');
        const colours = screen.getByRole('switch', { name: 'Colours for colour blindness' });
        expect(colours).toHaveAccessibleDescription(/blue/i);
        fireEvent.click(colours);
        expect(root.getAttribute('data-a11y-color-safe')).toBe('on');
    });
});
