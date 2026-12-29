/** What a person of the household is called, on every screen, in the PDF and by the AI tools (Epic E59 — TGLA-388). */
import { isPartnerId, jointPartnerOf, SELF_ID, type HouseholdMember } from './household';

/** The page's `t`, or that of another language */
type Translate = (key: string, options: Record<string, unknown>) => string;

export function personName(id: string, members: readonly HouseholdMember[], t: Translate): string {
    if (id === SELF_ID) return t('tax:earnedIncome.you', {});
    const partner = jointPartnerOf(id);
    if (partner !== null) {
        // Named after who shares it only when there were several partners
        const several = members.filter(member => isPartnerId(member.id)).length > 1;
        return several ? t('tax:household.jointWith', { name: personName(partner, members, t) }) : t('tax:household.joint', {});
    }
    return members.find(member => member.id === id)?.name || t(isPartnerId(id) ? 'tax:earnedIncome.partner' : 'tax:earnedIncome.memberUnnamed', {});
}
