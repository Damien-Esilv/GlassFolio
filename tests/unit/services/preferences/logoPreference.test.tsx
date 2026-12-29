/** Logo colour preference (TGLA-369): GlassFolio blue by default, or the theme's main colour. */
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import i18n from '../../../../src/i18n';
import { appStorage } from '../../../../src/services/storage/appStorage';
import { isServerPersistedKey } from '../../../../src/services/storage/storageKeys';
import {
    LOGO_STORAGE_KEY,
    applyLogoAttribute,
    getLogoFollowsTheme,
    setLogoFollowsTheme,
} from '../../../../src/services/preferences/logoPreference';
import { getLogoColorTool, setLogoColorTool } from '../../../../src/services/ai/tools/preferenceTools';
import { aiToolRegistry } from '../../../../src/services/ai/aiToolRegistry';
import '../../../../src/services/ai/tools';
import { LogoColorSetting } from '../../../../src/components/settings/LogoColorSetting';

const root = document.documentElement;

describe('logo colour preference (TGLA-369)', () => {
    beforeEach(async () => {
        setLogoFollowsTheme(false);
        appStorage.removeItem(LOGO_STORAGE_KEY);
        await i18n.changeLanguage('en');
    });

    it('is a device preference, off by default', () => {
        expect(isServerPersistedKey(LOGO_STORAGE_KEY)).toBe(false);
        expect(getLogoFollowsTheme()).toBe(false);
        applyLogoAttribute();
        expect(root.hasAttribute('data-logo')).toBe(false);
    });

    it('marks <html> when on, and is found again at the next start', () => {
        setLogoFollowsTheme(true);
        expect(root.getAttribute('data-logo')).toBe('theme');
        root.removeAttribute('data-logo');
        applyLogoAttribute();
        expect(root.getAttribute('data-logo')).toBe('theme');
        setLogoFollowsTheme(false);
        expect(root.hasAttribute('data-logo')).toBe(false);
    });

    it('points the logo at the button colour of the theme, above every theme block', () => {
        const css = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8');
        expect(css).toMatch(/:root\[data-logo='theme'\]\s*\{\s*--color-brand-static:\s*var\(--color-primary\);\s*--text-logo-mark:\s*var\(--text-on-primary\);\s*\}/);
    });

    it('is a switch in Settings', () => {
        render(<LogoColorSetting />);
        const toggle = screen.getByRole('switch', { name: 'Logo in the theme colour' });
        expect(toggle).toHaveAttribute('aria-checked', 'false');
        fireEvent.click(toggle);
        expect(toggle).toHaveAttribute('aria-checked', 'true');
        expect(getLogoFollowsTheme()).toBe(true);
    });

    it('has a read tool and a write tool without confirmation (not financial data)', async () => {
        expect(aiToolRegistry.getTool('get_logo_color')).toBeDefined();
        expect(aiToolRegistry.getTool('set_logo_color')).toBeDefined();
        expect(setLogoColorTool.requiresConfirmation).toBe(false);
        expect(await setLogoColorTool.execute({ followsTheme: true })).toEqual({ followsTheme: true });
        expect(await getLogoColorTool.execute({})).toEqual({ followsTheme: true });
        await expect(setLogoColorTool.execute({ followsTheme: 'yes' as never })).rejects.toThrow(/followsTheme/);
    });
});
