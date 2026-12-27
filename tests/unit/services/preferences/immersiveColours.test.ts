import { describe, it, expect, beforeEach } from 'vitest';
import {
    applyImmersiveColours,
    getImmersiveColours,
    setImmersiveColours,
} from '../../../../src/services/preferences/immersiveColours';
import { getImmersiveColoursTool, setImmersiveColoursTool } from '../../../../src/services/ai/tools/preferenceTools';

const attribute = (): string | null => document.documentElement.getAttribute('data-immersive');

describe('Full immersive colours (TGLA-428)', () => {
    beforeEach(() => {
        localStorage.clear();
        document.documentElement.removeAttribute('data-immersive');
    });

    it('is off until it is chosen on this device', () => {
        applyImmersiveColours();
        expect(getImmersiveColours()).toBe(false);
        expect(attribute()).toBeNull();
    });

    it('applies at once, is kept on the device and can be turned off', () => {
        setImmersiveColours(true);
        expect(attribute()).toBe('on');
        document.documentElement.removeAttribute('data-immersive');
        applyImmersiveColours();
        expect(attribute()).toBe('on');
        setImmersiveColours(false);
        expect(attribute()).toBeNull();
        expect(localStorage.getItem('gf_immersive')).toBeNull();
    });

    it('can be read and set by the assistant', async () => {
        await expect(setImmersiveColoursTool.execute({ enabled: true })).resolves.toEqual({ enabled: true });
        await expect(getImmersiveColoursTool.execute({})).resolves.toEqual({ enabled: true });
        await expect(setImmersiveColoursTool.execute({ enabled: 'yes' as unknown as boolean })).rejects.toThrow('enabled');
    });
});
