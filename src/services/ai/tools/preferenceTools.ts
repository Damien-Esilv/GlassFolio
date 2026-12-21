/**
 * AI / MCP tools of the animation preference (Epic E53 — TGLA-348). A device preference, not financial data:
 *   - get_animation_preference: Full, None or Custom, the switch of each kind of animation, and what plays.
 *   - set_animation_preference: chooses the mode (and, for Custom, the switches) on this device.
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
