import { useSyncExternalStore } from 'react';
import { ratesPrint, readRates, subscribeRates, type StoredRates } from '../services/tax/registry/rateCorrections';

/** Changes with the rates in force (Epic E59 — TGLA-393): what is computed from them depends on it. */
export const useRatesPrint = (): string => useSyncExternalStore(subscribeRates, ratesPrint);

/** What changed since this version of the app, and when the sources were last checked. */
export const useStoredRates = (): StoredRates => useSyncExternalStore(subscribeRates, readRates);
