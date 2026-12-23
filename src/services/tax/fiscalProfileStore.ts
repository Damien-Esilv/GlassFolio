/**
 * Changes the stored fiscal profile from outside the settings page (Epic E55 — TGLA-366): an AI tool the user approved.
 * The session's copy of the profile lives in AuthContext, which hears the event and shows the change at once.
 */
import type { FiscalProfile } from '../../types/types.backend';
import { userRepository } from '../repositories';
import { FISCAL_PROFILE_CHANGED_EVENT } from './fiscalProfileEvent';
import { normalizeFiscalProfile, toStoredFiscalProfile, type NormalizedFiscalProfile } from './jurisdictions';

/** Saves the profile `change` returns; null when no user is signed in. */
export async function changeFiscalProfile(change: (current: NormalizedFiscalProfile) => NormalizedFiscalProfile): Promise<NormalizedFiscalProfile | null> {
    const user = await userRepository.getUser().catch(() => null);
    if (!user) return null;
    const previous = user.preferences?.fiscalProfile;
    const next = change(normalizeFiscalProfile(previous));
    const fiscalProfile = toStoredFiscalProfile(next, previous);
    await userRepository.saveUser({ ...user, preferences: { ...user.preferences, fiscalProfile } } as typeof user);
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<FiscalProfile>(FISCAL_PROFILE_CHANGED_EVENT, { detail: fiscalProfile }));
    return next;
}
