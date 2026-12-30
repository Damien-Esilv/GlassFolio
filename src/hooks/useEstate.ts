/**
 * The files of the page « Inheritance » (Epic E60 — TGLA-433). A change shows at once, then goes to the vault; one that
 * is refused is taken back.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { EstateFile, EstateSide } from '../services/tax/estate/estate';
import { consistentEstate } from '../services/tax/estate/estateChanges';
import type { EstateError } from '../services/tax/estate/estateSchema';
import { estateService, HOUSEHOLD_CASE, whoIn, whoOf, type EstateCase, type EstateResult, type Relative } from '../services/tax/estate/estateService';
import { getJurisdiction, type JurisdictionId } from '../services/tax/jurisdictions';

/** Answers with what is wrong, or null once it is saved */
export type UpdateEstate = (change: (file: EstateFile) => EstateFile) => Promise<EstateError | null>;

export interface EstateState {
    cases: readonly EstateCase[] | null;
    failed: boolean;
    /** The file shown, and which of the couple is the one who dies */
    item: EstateCase | null;
    side: EstateSide;
    update: UpdateEstate;
    add: (relative: Relative) => Promise<EstateError | null>;
    remove: () => Promise<void>;
}

const NOT_SAVED: EstateResult = { success: false, error: 'not_saved' };
const withCase = (cases: readonly EstateCase[], item: EstateCase): EstateCase[] => cases.map(current => (current.id === item.id ? item : current));

/** `who`: the one the page is about, `pick` to change (see whoOf). */
export function useEstate(jurisdiction: JurisdictionId | null, subdivisionId: string | undefined, who: string | null, pick: (who: string) => void): EstateState {
    const [cases, setCases] = useState<readonly EstateCase[] | null>(null);
    const [failed, setFailed] = useState(false);
    const picked = whoIn(who);
    // On screen, which the next change starts from; and in the vault, to go back to
    const shown = useRef<readonly EstateCase[]>([]);
    const kept = useRef<readonly EstateCase[]>([]);

    const show = useCallback((list: readonly EstateCase[]): void => {
        shown.current = list;
        setCases(list);
    }, []);

    useEffect(() => {
        setCases(null);
        setFailed(false);
        if (!jurisdiction) return;
        let cancelled = false;
        estateService.list({ jurisdiction, subdivisionId })
            .then(list => {
                if (cancelled) return;
                kept.current = list;
                show(list);
            })
            .catch(() => { if (!cancelled) setFailed(true); });
        return () => { cancelled = true; };
    }, [jurisdiction, subdivisionId, show]);

    const item = cases?.find(({ id }) => id === picked.id) ?? cases?.[0] ?? null;

    const reload = async (id: string): Promise<void> => {
        if (!jurisdiction) return;
        const list = await estateService.list({ jurisdiction, subdivisionId });
        kept.current = list;
        show(list);
        pick(whoOf(id, 'main'));
    };

    const update: UpdateEstate = async change => {
        const current = shown.current.find(({ id }) => id === item?.id);
        if (!current) return 'not_saved';
        const next = { ...current, file: consistentEstate(change(current.file), getJurisdiction(current.file.jurisdiction).estate) };
        show(withCase(shown.current, next));
        const result = await estateService.save(next).catch(() => NOT_SAVED);
        if (result.success) kept.current = withCase(kept.current, result.saved);
        // A later change is on screen already: its own answer settles it
        if (shown.current.includes(next)) show(withCase(shown.current, kept.current.find(({ id }) => id === next.id) ?? next));
        return result.success ? null : result.error;
    };

    return {
        cases, failed, item, update,
        side: item?.file.partner ? picked.side : 'main',
        add: async relative => {
            if (!jurisdiction) return 'not_saved';
            const result = await estateService.add({ jurisdiction, subdivisionId }, relative).catch(() => NOT_SAVED);
            if (!result.success) return result.error;
            await reload(result.saved.id);
            return null;
        },
        remove: async () => {
            if (!item) return;
            await estateService.remove(item.id, item.file.jurisdiction);
            await reload(HOUSEHOLD_CASE);
        },
    };
}
