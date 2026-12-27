import { useSyncExternalStore } from 'react';
import {
    getAccessibilityPreference,
    getAccessibilityVersion,
    subscribeAccessibility,
    type AccessibilityPreference,
} from '../services/preferences/accessibilityPreferences';

/** The accessibility mode of this device (TGLA-423), updated when it changes. */
export function useAccessibilityPreference(): AccessibilityPreference {
    useSyncExternalStore(subscribeAccessibility, getAccessibilityVersion, getAccessibilityVersion);
    return getAccessibilityPreference();
}
