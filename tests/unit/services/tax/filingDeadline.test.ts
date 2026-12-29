/** The return to file next, in the user's tax country (Epic E55 — TGLA-352): the alert engine warns before it. */
import { describe, expect, it } from 'vitest';
import type { FiscalProfile } from '../../../../src/types/types.backend';
import { upcomingFilingDeadline } from '../../../../src/services/tax/filingDeadline';

const profile = (jurisdiction: 'FR' | 'UK', subdivisionId?: string): FiscalProfile => ({ jurisdiction, subdivisionId } as FiscalProfile);

describe('upcomingFilingDeadline', () => {
    it('is the online deadline of the department, for the income of the year before', () => {
        expect(upcomingFilingDeadline(profile('FR', '75'), '2026-05-10')).toEqual({ jurisdiction: 'FR', taxYear: '2025', date: '2026-06-04', daysLeft: 25, opening: '2026-04-09' });
        expect(upcomingFilingDeadline(profile('FR', '01'), '2026-05-10')).toMatchObject({ date: '2026-05-21', daysLeft: 11 });
        expect(upcomingFilingDeadline(profile('FR', '01'), '2026-05-21')).toMatchObject({ daysLeft: 0 });
    });

    it('is 31 January in the United Kingdom, for the tax year that ended in April', () => {
        expect(upcomingFilingDeadline(profile('UK'), '2027-01-10')).toEqual({ jurisdiction: 'UK', taxYear: '2025-26', date: '2027-01-31', daysLeft: 21 });
        expect(upcomingFilingDeadline(profile('UK'), '2026-04-06')).toMatchObject({ taxYear: '2025-26', date: '2027-01-31' });
    });

    it('says nothing once it is past, or without a tax country', () => {
        expect(upcomingFilingDeadline(profile('FR', '75'), '2026-06-05')).toBeNull();
        expect(upcomingFilingDeadline(undefined, '2026-05-10')).toBeNull();
    });
});
