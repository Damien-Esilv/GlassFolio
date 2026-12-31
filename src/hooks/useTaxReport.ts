import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import type { FiscalProfile } from '../types/types.backend';
import type { TaxReport } from '../services/tax/engine/report';
import { getJurisdiction, type JurisdictionId } from '../services/tax/jurisdictions';
import { taxReportService } from '../services/tax/taxReportService';
import { useRatesPrint } from './useTaxRates';

const EMPTY_PROFILE: FiscalProfile = Object.freeze({});

export interface TaxReportState {
    profile: FiscalProfile;
    jurisdiction: JurisdictionId | null;
    years: string[];
    taxYear: string | null;
    setTaxYear: (year: string) => void;
    /** Computes the report again (after the year's earned income changed) and keeps the current one shown meanwhile */
    refresh: () => void;
    report: TaxReport | null;
    isLoading: boolean;
    failed: boolean;
}

export interface TaxReportOptions {
    /** Year shown without `?year=`: the last complete one (to declare) or the one running (to act on) */
    defaultYear?: 'complete' | 'current';
}

export interface TaxYearState extends Pick<TaxReportState, 'profile' | 'jurisdiction' | 'years' | 'taxYear' | 'setTaxYear'> {
    /** Department, nation… of the profile */
    subdivisionId: string | undefined;
}

/** The tax country of the profile and the year in the URL (`?year=`), by default the last complete one. */
export function useTaxYear(options: TaxReportOptions = {}): TaxYearState {
    const { user } = useAuth();
    const [searchParams, setSearchParams] = useSearchParams();
    const profile = user?.preferences?.fiscalProfile ?? EMPTY_PROFILE;
    const profileKey = JSON.stringify(profile);
    const resolved = useMemo(() => taxReportService.resolveProfile(profile), [profileKey]); // eslint-disable-line react-hooks/exhaustive-deps -- profile is read through profileKey
    const jurisdiction = resolved?.jurisdiction ?? null;
    const years = useMemo(() => taxReportService.supportedTaxYears(profile), [profileKey]); // eslint-disable-line react-hooks/exhaustive-deps -- profile is read through profileKey
    const asked = searchParams.get('year');
    const running = jurisdiction ? getJurisdiction(jurisdiction).taxYear.containing(new Date().toISOString().slice(0, 10)) : null;
    const fallback = options.defaultYear === 'current' && running && years.includes(running) ? running : taxReportService.defaultTaxYear(profile);
    const taxYear = asked && jurisdiction && getJurisdiction(jurisdiction).taxYear.window(asked) ? asked : fallback;
    const setTaxYear = (year: string): void => {
        const next = new URLSearchParams(searchParams);
        next.set('year', year);
        setSearchParams(next, { replace: true });
    };
    return { profile, jurisdiction, subdivisionId: resolved?.subdivisionId ?? undefined, years, taxYear, setTaxYear };
}

/** The tax report of that year (Epic E55). Recomputed when the profile, the year, the rates or the data change. */
export function useTaxReport(options: TaxReportOptions = {}): TaxReportState {
    const { profile, jurisdiction, years, taxYear, setTaxYear } = useTaxYear(options);
    const profileKey = JSON.stringify(profile);
    const rates = useRatesPrint();
    const { revision } = useData();

    const [report, setReport] = useState<TaxReport | null>(null);
    const [isLoading, setIsLoading] = useState(Boolean(jurisdiction));
    const [failed, setFailed] = useState(false);
    const [version, setVersion] = useState(0);

    useEffect(() => {
        if (!jurisdiction || !taxYear) {
            setReport(null);
            setIsLoading(false);
            return;
        }
        // A late answer for a year the user already left must not replace the current one
        let cancelled = false;
        setIsLoading(true);
        setFailed(false);
        taxReportService.getTaxReport(taxYear, profile)
            .then(result => { if (!cancelled) setReport(result); })
            .catch(() => { if (!cancelled) { setReport(null); setFailed(true); } })
            .finally(() => { if (!cancelled) setIsLoading(false); });
        return () => {
            cancelled = true;
        };
    }, [jurisdiction, taxYear, profileKey, rates, revision, version]); // eslint-disable-line react-hooks/exhaustive-deps -- profile is read through profileKey

    const refresh = (): void => setVersion(value => value + 1);

    return { profile, jurisdiction, years, taxYear, setTaxYear, refresh, report, isLoading, failed };
}
