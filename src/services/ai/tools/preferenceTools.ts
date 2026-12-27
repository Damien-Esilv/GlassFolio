/**
 * AI / MCP tools of the display preferences: animations (Epic E53, TGLA-348), logo colour (TGLA-369), accessibility mode (TGLA-426), immersive colours (TGLA-428).
 * Device preferences, not financial data:
 *   - get_animation_preference: Full, None or Custom, the switch of each kind of animation, and what plays.
 *   - set_animation_preference: chooses the mode (and, for Custom, the switches) on this device.
 *   - get_accessibility_preference / set_accessibility_preference: larger text, contrast, colours, buttons, keyboard.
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
import {
    ACCESSIBILITY_OPTIONS,
    TEXT_SIZES,
    getAccessibilityPreference,
    isAccessibilityOptionOn,
    isTextSize,
    setAccessibilityPreference,
    type AccessibilityPreference,
    type AccessibilityToggles,
    type TextSize,
} from '../../preferences/accessibilityPreferences';
import { getImmersiveColours, setImmersiveColours } from '../../preferences/immersiveColours';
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

interface AccessibilityResult {
    enabled: boolean;
    /** False while nothing was chosen on this device: the system's contrast setting decides. */
    chosen: boolean;
    textSize: TextSize;
    /** The choices, kept while the mode is off. */
    options: AccessibilityToggles;
    /** What actually applies now. */
    active: AccessibilityToggles;
}

const describeAccessibility = (preference: AccessibilityPreference): AccessibilityResult => ({
    enabled: preference.enabled,
    chosen: preference.chosen,
    textSize: preference.textSize,
    options: preference.options,
    active: Object.fromEntries(ACCESSIBILITY_OPTIONS.map(option => [option, isAccessibilityOptionOn(option, preference)])) as AccessibilityToggles,
});

const ACCESSIBILITY_HELP =
    'contrast (stronger text and lines), colorSafe (gains in blue and losses in orange, for colour blindness), targets (larger buttons and fields), markers (thick keyboard focus and underlined links), spacing (more space between letters and lines)';

export const getAccessibilityPreferenceTool: AIToolDefinition<Record<string, never>, AccessibilityResult> = {
    name: 'get_accessibility_preference',
    description: `The accessibility mode of this device (Settings → Appearance → Accessibility mode): on or off, text size, options and what applies now. Options: ${ACCESSIBILITY_HELP}. Read-only.`,
    requiresConfirmation: false,
    parameters: { type: 'object', properties: {} },
    execute: async () => describeAccessibility(getAccessibilityPreference()),
};

interface SetAccessibilityParams {
    enabled: boolean;
    textSize?: TextSize;
    options?: Partial<AccessibilityToggles>;
}

export const setAccessibilityPreferenceTool: AIToolDefinition<SetAccessibilityParams, AccessibilityResult> = {
    name: 'set_accessibility_preference',
    description: `Turns the accessibility mode of this device on or off, and sets its text size and options: ${ACCESSIBILITY_HELP}. What is not given keeps its value. A display preference of this device only, applied at once; no financial data changes.`,
    requiresConfirmation: false,
    parameters: {
        type: 'object',
        properties: {
            enabled: { type: 'boolean', description: 'true: turn the mode on. false: back to the usual display.' },
            textSize: { type: 'string', enum: [...TEXT_SIZES], description: 'standard, large (+12.5 %) or larger (+25 %).' },
            options: {
                type: 'object',
                description: 'true to turn an option on, false to turn it off.',
                properties: Object.fromEntries(ACCESSIBILITY_OPTIONS.map(option => [option, { type: 'boolean', description: `The ${option} option.` }])),
            },
        },
        required: ['enabled'],
    },
    execute: async (params) => {
        if (typeof params?.enabled !== 'boolean') throw new Error('enabled must be true or false');
        if (params.textSize !== undefined && !isTextSize(params.textSize)) throw new Error(`textSize must be one of: ${TEXT_SIZES.join(', ')}`);
        const options: Partial<AccessibilityToggles> = {};
        for (const option of ACCESSIBILITY_OPTIONS) {
            const value = params.options?.[option];
            if (typeof value === 'boolean') options[option] = value;
        }
        return describeAccessibility(setAccessibilityPreference({ enabled: params.enabled, textSize: params.textSize, options }));
    },
};

interface ImmersiveResult {
    enabled: boolean;
}

export const getImmersiveColoursTool: AIToolDefinition<Record<string, never>, ImmersiveResult> = {
    name: 'get_immersive_colors',
    description: 'Whether full immersive colours are on for this device (Settings → Appearance → Full immersion): warnings and errors then take the theme\'s colours instead of orange and red. Read-only.',
    requiresConfirmation: false,
    parameters: { type: 'object', properties: {} },
    execute: async () => ({ enabled: getImmersiveColours() }),
};

export const setImmersiveColoursTool: AIToolDefinition<ImmersiveResult, ImmersiveResult> = {
    name: 'set_immersive_colors',
    description: 'Turns full immersive colours on or off: warnings and errors take the theme\'s colours, or stay orange and red (the default). Gains, losses and charts follow the theme either way. A display preference of this device only; no financial data changes.',
    requiresConfirmation: false,
    parameters: {
        type: 'object',
        properties: { enabled: { type: 'boolean', description: 'true: warnings and errors take the theme\'s colours.' } },
        required: ['enabled'],
    },
    execute: async (params) => {
        if (typeof params?.enabled !== 'boolean') throw new Error('enabled must be true or false');
        return { enabled: setImmersiveColours(params.enabled) };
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
