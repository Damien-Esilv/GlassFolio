/**
 * The tax guide (Epic E55 — TGLA-365): one page per subject and per jurisdiction. Each topic carries the year's
 * figures from the registry, so the texts never hold a rate or a threshold of their own; the texts live under
 * `tax:guideTopics.<id>` (title, summary, rules, declare, and pitfalls or example when the topic has them).
 */

export const GUIDE_CATEGORIES = [
    'securities', 'wrappers', 'income', 'crypto', 'losses', 'property', 'movables', 'household', 'estate', 'compliance', 'calendar',
] as const;
export type GuideCategory = typeof GUIDE_CATEGORIES[number];

export interface GuideTopic {
    id: string;
    category: GuideCategory;
    /** Values the texts show: amounts in the jurisdiction's currency, rates as fractions, counts, ISO days */
    params: Record<string, string | number>;
    legalRef?: string;
    officialUrl?: string;
    /** Extra paragraphs of this year only (`notes.<key>`), e.g. rates that changed during the year */
    notes?: readonly string[];
    /** Forms of the jurisdiction (`module.forms` ids) used for this subject */
    forms?: readonly string[];
    /** Levers of the optimisation page that go with this subject */
    levers?: readonly string[];
    /** Page of the app that works it out with the user's figures */
    page?: string;
    /** The texts have a worked example (`example`, one line per step) */
    example?: boolean;
    /** The texts list common mistakes (`pitfalls`) */
    pitfalls?: boolean;
    /** The topic shows the jurisdiction's deadlines */
    calendar?: boolean;
}
