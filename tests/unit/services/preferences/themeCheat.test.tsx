/** Theme cheat code (TGLA-371): every theme without the level, and back to the real level on reset. */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import i18n from '../../../../src/i18n';
import { appStorage } from '../../../../src/services/storage/appStorage';
import { isServerPersistedKey } from '../../../../src/services/storage/storageKeys';
import {
    CHEAT_KEYS, CHEAT_STORAGE_KEY, CHEAT_TAPS, createCheatDetector, createTapDetector, fallbackTheme,
    forgetThemeCheat, getThemeCheat, setThemeCheat,
} from '../../../../src/services/preferences/themeCheat';
import { gamificationService } from '../../../../src/services/gamificationService';
import { ThemeCheatHost } from '../../../../src/components/settings/ThemeCheatHost';
import { ThemeCheatSetting } from '../../../../src/components/settings/ThemeCheatSetting';
import { getThemeCheatTool, setThemeCheatTool } from '../../../../src/services/ai/tools/preferenceTools';
import { aiToolRegistry } from '../../../../src/services/ai/aiToolRegistry';
import '../../../../src/services/ai/tools';

const auth = vi.hoisted(() => ({ user: { level: 7, preferences: { theme: 'sakura' } }, updateProfile: vi.fn(async () => undefined) }));
vi.mock('../../../../src/context/AuthContext', () => ({ useAuth: () => auth }));

const typeCode = (target: Element | Document = document): void => CHEAT_KEYS.forEach(key => { fireEvent.keyDown(target, { key }); });

const GoTo: React.FC<{ to: string }> = ({ to }) => {
    const navigate = useNavigate();
    return <button type="button" onClick={() => navigate(to)}>{to}</button>;
};
const host = (path = '/settings'): React.ReactElement => (
    <MemoryRouter initialEntries={[path]}><ThemeCheatHost /><input aria-label="note" /><GoTo to="/settings" /></MemoryRouter>
);

describe('theme cheat code (TGLA-371)', () => {
    beforeEach(async () => {
        forgetThemeCheat();
        auth.user = { level: 7, preferences: { theme: 'sakura' } };
        auth.updateProfile.mockClear();
        await i18n.changeLanguage('en');
    });

    it('is a device preference, unknown until the code is entered once', () => {
        expect(isServerPersistedKey(CHEAT_STORAGE_KEY)).toBe(false);
        expect(getThemeCheat()).toBe('unknown');
        setThemeCheat(true);
        expect(getThemeCheat()).toBe('on');
        setThemeCheat(false);
        expect(getThemeCheat()).toBe('off');
        expect(appStorage.getItem(CHEAT_STORAGE_KEY)).toBe('off');
    });

    it('recognises the whole sequence only, capitals included, with one arrow too many before it', () => {
        const press = createCheatDetector();
        expect(['ArrowUp', ...CHEAT_KEYS].map(press).filter(Boolean)).toHaveLength(1);
        const upper = createCheatDetector();
        expect(CHEAT_KEYS.map(key => upper(key.length === 1 ? key.toUpperCase() : key)).at(-1)).toBe(true);
        const wrong = createCheatDetector();
        expect([...CHEAT_KEYS.slice(0, 5), 'x', ...CHEAT_KEYS.slice(5)].some(wrong)).toBe(false);
    });

    it('recognises quick taps, not slow ones', () => {
        const quick = createTapDetector();
        expect(Array.from({ length: CHEAT_TAPS }, (_, i) => quick(i * 200)).at(-1)).toBe(true);
        const slow = createTapDetector();
        expect(Array.from({ length: CHEAT_TAPS * 2 }, (_, i) => slow(i * 2000)).some(Boolean)).toBe(false);
    });

    it('unlocks every theme at level 1, then only those of the real level after a reset', async () => {
        setThemeCheat(true);
        expect((await gamificationService.getThemeRewards(1)).every(theme => theme.unlocked)).toBe(true);
        setThemeCheat(false);
        const rewards = await gamificationService.getThemeRewards(7);
        expect(rewards.filter(theme => theme.unlocked).map(theme => theme.themeKey)).toEqual(['light', 'night', 'dark', 'coral', 'azure']);
    });

    it('falls back to a base theme of the same tone when the current one is locked again', () => {
        expect(fallbackTheme('sakura', 7)).toBe('night');
        expect(fallbackTheme('amethyst', 7)).toBe('light');
        expect(fallbackTheme('azure', 7)).toBeNull();
        expect(fallbackTheme('sakura', 17)).toBeNull();
        expect(fallbackTheme('system', 1)).toBeNull();
    });

    it('listens on every Settings section, except in a text field', () => {
        render(host('/settings?tab=data'));
        typeCode(screen.getByLabelText('note'));
        expect(getThemeCheat()).toBe('unknown');
        typeCode();
        expect(getThemeCheat()).toBe('on');
        expect(screen.getByRole('status')).toHaveTextContent('Every theme is unlocked');
    });

    it('ignores the code outside Settings, even when its last keys are pressed there', () => {
        render(host('/portfolio'));
        typeCode();
        expect(getThemeCheat()).toBe('unknown');
        CHEAT_KEYS.slice(0, 8).forEach(key => { fireEvent.keyDown(document, { key }); });
        fireEvent.click(screen.getByRole('button', { name: '/settings' }));
        CHEAT_KEYS.slice(8).forEach(key => { fireEvent.keyDown(document, { key }); });
        expect(getThemeCheat()).toBe('unknown');
        typeCode();
        expect(getThemeCheat()).toBe('on');
    });

    it('replaces a locked theme that was still being saved when the code was turned off', () => {
        auth.user = { level: 7, preferences: { theme: 'light' } };
        const view = render(host());
        act(() => { setThemeCheat(true); });
        act(() => { setThemeCheat(false); });
        expect(auth.updateProfile).not.toHaveBeenCalled();
        auth.user = { level: 7, preferences: { theme: 'sakura' } };
        view.rerender(host());
        expect(auth.updateProfile).toHaveBeenCalledWith({ preferences: { theme: 'night' } });
    });

    it('replaces a locked theme at the next start when the reset was interrupted', () => {
        setThemeCheat(false);
        render(host('/'));
        expect(auth.updateProfile).toHaveBeenCalledWith({ preferences: { theme: 'night' } });
        expect(screen.queryByRole('status')).toBeNull();
    });

    it('leaves the theme alone on a device where the code was never used', () => {
        render(host());
        expect(auth.updateProfile).not.toHaveBeenCalled();
    });

    it('puts back an allowed theme on reset, and only then', async () => {
        render(host());
        act(() => { setThemeCheat(true); });
        expect(auth.updateProfile).not.toHaveBeenCalled();
        act(() => { setThemeCheat(false); });
        await waitFor(() => expect(auth.updateProfile).toHaveBeenCalledWith({ preferences: { theme: 'night' } }));
    });

    it('keeps the theme on reset when the level allows it', () => {
        auth.user = { level: 17, preferences: { theme: 'sakura' } };
        render(host());
        act(() => { setThemeCheat(true); });
        act(() => { setThemeCheat(false); });
        expect(auth.updateProfile).not.toHaveBeenCalled();
    });

    it('shows nothing at first, then a reset button, then the code to enter again', () => {
        const { container } = render(<ThemeCheatSetting level={7} />);
        expect(container).toBeEmptyDOMElement();
        act(() => { setThemeCheat(true); });
        fireEvent.click(screen.getByRole('button', { name: 'Back to my level' }));
        expect(getThemeCheat()).toBe('off');
        expect(screen.queryByRole('button')).toBeNull();
        expect(container.querySelectorAll('kbd')).toHaveLength(CHEAT_KEYS.length);
    });

    it('has a read tool and a write tool without confirmation (not financial data)', async () => {
        expect(aiToolRegistry.getTool('get_theme_cheat')).toBeDefined();
        expect(aiToolRegistry.getTool('set_theme_cheat')).toBeDefined();
        expect(setThemeCheatTool.requiresConfirmation).toBe(false);
        expect(await setThemeCheatTool.execute({ enabled: true })).toEqual({ enabled: true });
        expect(await getThemeCheatTool.execute({})).toEqual({ enabled: true });
        await expect(setThemeCheatTool.execute({ enabled: 'yes' as never })).rejects.toThrow(/enabled/);
    });
});
