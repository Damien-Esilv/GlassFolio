import { useCallback, useEffect, useState } from 'react';
import { useData } from '../context/DataContext';
import { declarationService, type PreparedDeclaration } from '../services/tax/declaration/declarationService';
import type { ReturnId } from '../services/tax/jurisdictions/types';
import type { FiscalProfile } from '../types/types.backend';
import { useRatesPrint } from './useTaxRates';

export interface DeclarationState {
    prepared: PreparedDeclaration | null;
    isLoading: boolean;
    failed: boolean;
    /** Prepares the return again after a change; the current one stays shown meanwhile */
    refresh: () => void;
    /** Shows a return that was just prepared, without preparing it twice */
    show: (prepared: PreparedDeclaration) => void;
}

/** The return of a tax year, prepared from everything known (Epic E58 — TGLA-384); `returnId` picks one of its returns. */
export function useDeclaration(taxYear: string | null, profile: FiscalProfile, enabled: boolean, returnId?: ReturnId): DeclarationState {
    const profileKey = JSON.stringify(profile);
    const rates = useRatesPrint();
    const { revision } = useData();
    const [prepared, setPrepared] = useState<PreparedDeclaration | null>(null);
    const [isLoading, setIsLoading] = useState(enabled);
    const [failed, setFailed] = useState(false);
    const [version, setVersion] = useState(0);

    useEffect(() => {
        if (!enabled || !taxYear) {
            setPrepared(null);
            setIsLoading(false);
            return;
        }
        // A late answer for a year the user already left must not replace the current one
        let cancelled = false;
        setIsLoading(true);
        setFailed(false);
        declarationService.load(taxYear, profile, returnId)
            .then(result => { if (!cancelled) setPrepared(result); })
            .catch(() => { if (!cancelled) { setPrepared(null); setFailed(true); } })
            .finally(() => { if (!cancelled) setIsLoading(false); });
        return () => { cancelled = true; };
    }, [enabled, taxYear, profileKey, returnId, rates, revision, version]); // eslint-disable-line react-hooks/exhaustive-deps -- profile is read through profileKey

    const refresh = useCallback(() => setVersion(value => value + 1), []);
    return { prepared, isLoading, failed, refresh, show: setPrepared };
}
