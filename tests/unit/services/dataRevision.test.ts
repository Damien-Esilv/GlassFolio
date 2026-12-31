/** What a page worked out from the stored records is worked out again when `db.getRevision()` changes (TGLA-448). */
import { describe, expect, it } from 'vitest';
import { db } from '../../../src/services/db';
import { appStorage } from '../../../src/services/storage/appStorage';

const changes = (write: () => void): boolean => {
    const before = db.getRevision();
    write();
    return db.getRevision() !== before;
};

describe('the revision of the data', () => {
    it.each([
        'glassfolio_unified_transactions', 'glassfolio_bank_operations_2026', 'glassfolio_chain_operations_0', 'glassfolio_accounts', 'glassfolio_instruments',
        'glassfolio_positions', 'glassfolio_valuation_points', 'glassfolio_manual_price_history', 'glassfolio_liabilities', 'glassfolio_cashflow_budgets',
        'glassfolio_cashflow_upcoming', 'glassfolio_rental_income', 'glassfolio_a_record_of_tomorrow',
    ])('changes with what the user owns: %s', key => {
        expect(changes(() => appStorage.setItem(key, '[]'))).toBe(true);
        expect(changes(() => appStorage.setItem(key, '[]'))).toBe(false);
        expect(changes(() => appStorage.removeItem(key))).toBe(true);
    });

    it.each([
        'glassfolio_alerts', 'glassfolio_alert_rules', 'glassfolio_quests', 'glassfolio_xp_events', 'glassfolio_achievements', 'glassfolio_goals', 'glassfolio_user',
        'glassfolio_ai_chats_v1', 'glassfolio_security_audit_log', 'glassfolio_last_seen_release', 'glassfolio_price_cache', 'gf_sidebar_width',
    ])('says nothing of what the app notes as it runs, nor of what the contexts give: %s', key => {
        expect(changes(() => appStorage.setItem(key, '[]'))).toBe(false);
        expect(changes(() => appStorage.removeItem(key))).toBe(false);
    });
});
