/**
 * French tax calendar (Epic E55 — TGLA-352): income of year N is
 * declared in spring N+1, online deadlines differ by department zone. Pure: no storage, no network.
 */
import type { FiscalCalendarData } from '../../../../types/types.backend';

/**
 * Helper to get the Nth day of week in a given month (e.g. 2nd Thursday of April)
 */
function getNthDayOfMonth(year: number, month: number, targetDayOfWeek: number, occurrence: number): Date {
    const date = new Date(Date.UTC(year, month, 1));
    let count = 0;
    while (date.getUTCMonth() === month) {
        if (date.getUTCDay() === targetDayOfWeek) {
            count++;
            if (count === occurrence) return new Date(date);
        }
        date.setUTCDate(date.getUTCDate() + 1);
    }
    return new Date(Date.UTC(year, month, 15));
}

/**
 * Helper to format date as YYYY-MM-DD
 */
function formatDateISO(d: Date): string {
    return d.toISOString().split('T')[0];
}

// ============================================================================
// DYNAMIC ALGORITHMIC CALENDAR COMPUTATION (FUTUR-PROOF)
// ============================================================================

/**
 * Compute the French fiscal calendar for any given fiscal year.
 * Income earned in fiscalYear N is declared in spring of year N+1.
 * Uses official DGFiP rules to calculate realistic dates for ANY past or future year.
 */
export function computeFrenchTaxCalendar(fiscalYear: number | string): FiscalCalendarData {
    const yearNum = typeof fiscalYear === 'string' ? parseInt(fiscalYear, 10) : fiscalYear;
    const declYear = yearNum + 1;

    // Fixed / official historical dates for 2024 & 2025
    if (yearNum === 2024) {
        return {
            year: '2024',
            declarationYear: '2025',
            ifuReceptionStart: '2025-02-15',
            ifuReceptionEnd: '2025-03-31',
            declarationOpening: '2025-04-10',
            paperDeclarationDeadline: '2025-05-20',
            declarationDeadline: '2025-06-05',
            zoneDeadlines: {
                zone1: '2025-05-22',
                zone2: '2025-05-28',
                zone3: '2025-06-05',
            },
            taxNoticeDate: '2025-07-25',
            correctionEnd: '2025-11-30',
            yearEndDeadline: '2024-12-31',
            source: 'computed',
            lastUpdated: new Date().toISOString(),
        };
    }

    if (yearNum === 2025) {
        return {
            year: '2025',
            declarationYear: '2026',
            ifuReceptionStart: '2026-02-15',
            ifuReceptionEnd: '2026-03-31',
            declarationOpening: '2026-04-09',
            paperDeclarationDeadline: '2026-05-20',
            declarationDeadline: '2026-06-04',
            zoneDeadlines: {
                zone1: '2026-05-21',
                zone2: '2026-05-28',
                zone3: '2026-06-04',
            },
            taxNoticeDate: '2026-07-25',
            correctionEnd: '2026-11-30',
            yearEndDeadline: '2025-12-31',
            source: 'computed',
            lastUpdated: new Date().toISOString(),
        };
    }

    // Dynamic extrapolation for yearNum > 2025 or any other year:
    // 1. Opening: 2nd Thursday of April in declaration year
    const openingDate = getNthDayOfMonth(declYear, 3, 4, 2); // Month 3 is April (0-indexed), 4 is Thursday

    // 2. Paper declaration: around May 20
    const paperDate = new Date(Date.UTC(declYear, 4, 20));

    // 3. Zone 1: Penultimate Thursday of May
    const zone1Date = getNthDayOfMonth(declYear, 4, 4, 3);

    // 4. Zone 2: Last Thursday of May
    const zone2Date = getNthDayOfMonth(declYear, 4, 4, 4);

    // 5. Zone 3: 1st Thursday of June
    const zone3Date = getNthDayOfMonth(declYear, 5, 4, 1); // Month 5 is June

    return {
        year: String(yearNum),
        declarationYear: String(declYear),
        ifuReceptionStart: `${declYear}-02-15`,
        ifuReceptionEnd: `${declYear}-03-31`,
        declarationOpening: formatDateISO(openingDate),
        paperDeclarationDeadline: formatDateISO(paperDate),
        declarationDeadline: formatDateISO(zone3Date),
        zoneDeadlines: {
            zone1: formatDateISO(zone1Date),
            zone2: formatDateISO(zone2Date),
            zone3: formatDateISO(zone3Date),
        },
        taxNoticeDate: `${declYear}-07-25`,
        correctionEnd: `${declYear}-11-30`,
        yearEndDeadline: `${yearNum}-12-31`,
        source: 'computed',
        lastUpdated: new Date().toISOString(),
    };
}
