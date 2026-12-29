/** Animation preference (E53, TGLA-348): device choice, system default, attributes on <html>, AI tools, setting. */
import React from 'react';
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import i18n from '../../../../src/i18n';
import { appStorage } from '../../../../src/services/storage/appStorage';
import { isServerPersistedKey } from '../../../../src/services/storage/storageKeys';
import {
    MOTION_STORAGE_KEY,
    getMotionPreference,
    isMotionEnabled,
    resetMotionPreference,
    setMotionPreference,
} from '../../../../src/services/preferences/motionPreferences';
import { getAnimationPreferenceTool, setAnimationPreferenceTool } from '../../../../src/services/ai/tools/preferenceTools';
import { aiToolRegistry } from '../../../../src/services/ai/aiToolRegistry';
import '../../../../src/services/ai/tools';
import { MotionPreferenceSetting } from '../../../../src/components/settings/MotionPreferenceSetting';
import { useCountUp } from '../../../../src/hooks/useCountUp';
import { useEntranceAnimation } from '../../../../src/hooks/useEntranceAnimation';

const mockSystemReducedMotion = (reduce: boolean): void => {
    vi.stubGlobal('matchMedia', (query: string) => ({
        matches: reduce && query.includes('reduce'), media: query, onchange: null,
        addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
    }));
    window.matchMedia = globalThis.matchMedia;
};

const root = document.documentElement;

describe('animation preference (TGLA-348)', () => {
    beforeEach(async () => {
        appStorage.removeItem(MOTION_STORAGE_KEY);
        mockSystemReducedMotion(false);
        resetMotionPreference();
        await i18n.changeLanguage('en');
    });
    afterEach(() => vi.unstubAllGlobals());

    it('is a device preference, kept out of the vault and the server', () => {
        expect(MOTION_STORAGE_KEY.startsWith('glassfolio_')).toBe(false);
        expect(isServerPersistedKey(MOTION_STORAGE_KEY)).toBe(false);
    });

    it('follows the system until a choice is made', () => {
        expect(getMotionPreference()).toMatchObject({ mode: 'full', chosen: false });
        mockSystemReducedMotion(true);
        expect(getMotionPreference()).toMatchObject({ mode: 'none', chosen: false });
        expect(isMotionEnabled('charts')).toBe(false);
        setMotionPreference({ mode: 'full' });
        expect(isMotionEnabled('charts')).toBe(true);
        expect(root.getAttribute('data-motion-chosen')).toBe('full');
    });

    it('switches each kind on its own in custom mode and marks <html>', () => {
        setMotionPreference({ mode: 'custom', toggles: { charts: false, entrances: false } });
        expect(isMotionEnabled('charts')).toBe(false);
        expect(isMotionEnabled('counters')).toBe(true);
        expect(root.getAttribute('data-motion-charts')).toBe('off');
        expect(root.getAttribute('data-motion-entrances')).toBe('off');
        expect(root.hasAttribute('data-motion-counters')).toBe(false);
        // Full keeps the switches for a later custom choice
        setMotionPreference({ mode: 'full' });
        expect(root.hasAttribute('data-motion-charts')).toBe(false);
        setMotionPreference({ mode: 'custom' });
        expect(getMotionPreference().toggles.charts).toBe(false);
        resetMotionPreference();
        expect(root.hasAttribute('data-motion-chosen')).toBe(false);
    });

    it('stills counters and entrances when they are off', () => {
        setMotionPreference({ mode: 'none' });
        const Probe: React.FC = () => {
            const value = useCountUp(1234);
            const entered = useEntranceAnimation('k');
            return <p>{`${Math.round(value)} ${String(entered)}`}</p>;
        };
        render(<Probe />);
        expect(screen.getByText('1234 true')).toBeInTheDocument();
    });

    it('exposes a read tool and a write tool without confirmation (not financial data)', async () => {
        expect(aiToolRegistry.getTool('get_animation_preference')).toBeDefined();
        expect(aiToolRegistry.getTool('set_animation_preference')).toBeDefined();
        expect(getAnimationPreferenceTool.requiresConfirmation).toBe(false);
        expect(setAnimationPreferenceTool.requiresConfirmation).toBe(false);
        const set = await setAnimationPreferenceTool.execute({ mode: 'custom', toggles: { feedback: false } });
        expect(set).toMatchObject({ mode: 'custom', chosen: true, playing: { feedback: false, charts: true } });
        expect(await getAnimationPreferenceTool.execute({})).toMatchObject({ mode: 'custom', toggles: { feedback: false } });
        await expect(setAnimationPreferenceTool.execute({ mode: 'fast' as never })).rejects.toThrow(/mode/);
    });

    it('offers Full, None and Custom in Settings, with four switches in Custom', () => {
        render(<MotionPreferenceSetting />);
        expect(screen.getByText('Following your system setting until you choose.')).toBeInTheDocument();
        expect(screen.queryAllByRole('switch')).toHaveLength(0);
        fireEvent.click(screen.getByRole('radio', { name: 'Custom' }));
        expect(screen.getByRole('radio', { name: 'Custom' })).toHaveAttribute('aria-checked', 'true');
        expect(screen.getAllByRole('switch')).toHaveLength(4);
        fireEvent.click(screen.getByRole('switch', { name: 'Charts' }));
        expect(isMotionEnabled('charts')).toBe(false);
        fireEvent.click(screen.getByRole('radio', { name: 'None' }));
        expect(screen.queryAllByRole('switch')).toHaveLength(0);
        expect(isMotionEnabled('counters')).toBe(false);
    });
});
