/**
 * AI / MCP tools of the display preferences: animations (Epic E53, TGLA-348) logo colour (TGLA-369).
 * Device preferences, not financial data:
 *   - get_animation_preference: Full, None or Custom, the switch of each kind of animation, and what plays.
 *   - set_animation_preference: chooses the mode (and, for Custom, the switches) on this device.
 *   - get_logo_color / set_logo_color: GlassFolio blue, or the main colour of the theme.
 *   - get_theme_cheat / set_theme_cheat: the cheat code that unlocks every theme (TGLA-371).
 */
import { AIToolDefinition } from '../types';
import {
    MOTION_CATEGORIES,
    MOTION_MODES,
    getMotionPreference,
    isMotionEnabled,
    setMotionPreference,
    type MotionCategory,
    type MotionMode,
    type MotionPreference,
    type MotionToggles,
} from '../../preferences/motionPreferences';
import { isThemeCheatOn, setThemeCheat } from '../../preferences/themeCheat';
import { getLogoFollowsTheme, setLogoFollowsTheme } from '../../preferences/logoPreference';

interface AnimationPreferenceResult {
    mode: MotionMode;
    /** False while nothing was chosen on this device: the system's reduced-motion setting decides. */
    chosen: boolean;
    /** The switches of the Custom mode. */
    toggles: MotionToggles;
    /** What actually plays now, all things considered. */
    playing: Record<MotionCategory, boolean>;
}

const describe = (preference: MotionPreference): AnimationPreferenceResult => ({
    mode: preference.mode,
    chosen: preference.chosen,
    toggles: preference.toggles,
    playing: Object.fromEntries(MOTION_CATEGORIES.map(category => [category, isMotionEnabled(category, preference)])) as Record<MotionCategory, boolean>,
});

const CATEGORY_HELP =
    'counters (figures counting up, progress bars filling), charts (lines and bars drawing in), entrances (cards and rows fading in), feedback (pulse on a successful save, icons fading into one another)';

export const getAnimationPreferenceTool: AIToolDefinition<Record<string, never>, AnimationPreferenceResult> = {
    name: 'get_animation_preference',
    description: `The animation preference of this device (Settings → Appearance → Animations): mode full, none or custom, the custom switches and what plays now. Kinds: ${CATEGORY_HELP}. Until a choice is made, the system's reduced-motion setting decides. Read-only.`,
    requiresConfirmation: false,
    parameters: { type: 'object', properties: {} },
    execute: async () => describe(getMotionPreference()),
};

interface SetAnimationParams {
    mode: MotionMode;
    toggles?: Partial<MotionToggles>;
}

export const setAnimationPreferenceTool: AIToolDefinition<SetAnimationParams, AnimationPreferenceResult> = {
    name: 'set_animation_preference',
    description: `Sets the animation preference of this device: mode "full" (every animation), "none" (no animation) or "custom" with switches per kind (${CATEGORY_HELP}). Switches not given keep their value. A display preference of this device only, applied at once; no financial data changes.`,
    requiresConfirmation: false,
    parameters: {
        type: 'object',
        properties: {
            mode: { type: 'string', enum: [...MOTION_MODES], description: 'full, none or custom.' },
            toggles: {
                type: 'object',
                description: 'For custom: true to keep a kind of animation, false to turn it off.',
                properties: Object.fromEntries(MOTION_CATEGORIES.map(category => [category, { type: 'boolean', description: `Keep the ${category} animations.` }])),
            },
        },
        required: ['mode'],
    },
    execute: async (params) => {
        if (!params || !(MOTION_MODES as readonly string[]).includes(params.mode)) {
            throw new Error(`mode must be one of: ${MOTION_MODES.join(', ')}`);
        }
        const toggles: Partial<MotionToggles> = {};
        for (const category of MOTION_CATEGORIES) {
            const value = params.toggles?.[category];
            if (typeof value === 'boolean') toggles[category] = value;
        }
        return describe(setMotionPreference({ mode: params.mode, toggles }));
    },
};

interface LogoColorResult {
    /** True: the logo takes the theme's main colour. False: GlassFolio blue. */
    followsTheme: boolean;
}

export const getLogoColorTool: AIToolDefinition<Record<string, never>, LogoColorResult> = {
    name: 'get_logo_color',
    description: 'Whether the GlassFolio logo takes the main colour of the theme on this device (Settings → Appearance → Logo), or stays blue, the default. Read-only.',
    requiresConfirmation: false,
    parameters: { type: 'object', properties: {} },
    execute: async () => ({ followsTheme: getLogoFollowsTheme() }),
};

export const setLogoColorTool: AIToolDefinition<LogoColorResult, LogoColorResult> = {
    name: 'set_logo_color',
    description: 'Sets the logo colour on this device: followsTheme true for the main colour of the theme, false for GlassFolio blue. A display preference of this device only, applied at once; no financial data changes.',
    requiresConfirmation: false,
    parameters: {
        type: 'object',
        properties: {
            followsTheme: { type: 'boolean', description: 'true: main colour of the theme. false: GlassFolio blue.' },
        },
        required: ['followsTheme'],
    },
    execute: async (params) => {
        if (typeof params?.followsTheme !== 'boolean') throw new Error('followsTheme must be true or false');
        return { followsTheme: setLogoFollowsTheme(params.followsTheme) };
    },
};

interface ThemeCheatResult {
    /** True: every theme can be chosen. False: only those of the user's level. */
    enabled: boolean;
}

export const getThemeCheatTool: AIToolDefinition<Record<string, never>, ThemeCheatResult> = {
    name: 'get_theme_cheat',
    description: 'Whether the theme cheat code is on for this device: every theme unlocked whatever the level. The code is at the bottom of the README. Read-only.',
    requiresConfirmation: false,
    parameters: { type: 'object', properties: {} },
    execute: async () => ({ enabled: isThemeCheatOn() }),
};

export const setThemeCheatTool: AIToolDefinition<ThemeCheatResult, ThemeCheatResult> = {
    name: 'set_theme_cheat',
    description: 'Turns the theme cheat code on (every theme unlocked) or off (back to the themes of the real level; a theme above it is replaced by a base theme). A display preference of this device only: the level, the XP and the financial data do not change.',
    requiresConfirmation: false,
    parameters: {
        type: 'object',
        properties: {
            enabled: { type: 'boolean', description: 'true: unlock every theme. false: back to the real level.' },
        },
        required: ['enabled'],
    },
    execute: async (params) => {
        if (typeof params?.enabled !== 'boolean') throw new Error('enabled must be true or false');
        return { enabled: setThemeCheat(params.enabled) };
    },
};
