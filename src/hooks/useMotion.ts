import { useSyncExternalStore } from 'react';
import {
    getMotionPreference,
    getMotionVersion,
    isMotionEnabled,
    subscribeMotion,
    type MotionCategory,
    type MotionPreference,
} from '../services/preferences/motionPreferences';

/** The animation preference of this device (TGLA-348), updated when it changes. */
export function useMotionPreference(): MotionPreference {
    // The version only changes through setMotionPreference, so reading the preference on it is stable
    useSyncExternalStore(subscribeMotion, getMotionVersion, getMotionVersion);
    return getMotionPreference();
}

/** Whether one kind of animation plays (counters, charts, entrances, feedback). */
export function useMotion(category: MotionCategory): boolean {
    return isMotionEnabled(category, useMotionPreference());
}
