/**
 * Tax guide (Epic E55 — TGLA-365): every topic of every supported year has its texts in both languages, every
 * value a text shows comes from the registry, and every form and lever it points to exists.
 */
import { describe, expect, it } from 'vitest';
import frTax from '../../../../locales/fr/tax.json';
import enTax from '../../../../locales/en/tax.json';
import { GUIDE_CATEGORIES, type GuideTopic } from '../../../../src/services/tax/engine/guide';
import { getJurisdiction, JURISDICTION_IDS } from '../../../../src/services/tax/jurisdictions';

interface TopicTexts {
    title: string;
    summary: string;
    rules: string;
    declare: string;
    example?: string;
    pitfalls?: string;
    notes?: Record<string, string>;
}

const TODAY = '2026-12-21';
const LOCALES = {
    fr: { topics: frTax.guideTopics as Record<string, TopicTexts>, levers: frTax.levers as Record<string, unknown> },
    en: { topics: enTax.guideTopics as Record<string, TopicTexts>, levers: enTax.levers as Record<string, unknown> },
};
const placeholders = (text: string): string[] => [...text.matchAll(/\{\{(\w+)\}\}/g)].map(match => match[1]);

function topicsByYear(): { jurisdiction: string; taxYear: string; topics: GuideTopic[] }[] {
    return JURISDICTION_IDS.flatMap(id => {
        const module = getJurisdiction(id);
        return module.taxYear.supported(TODAY).map(taxYear => ({ jurisdiction: id, taxYear, topics: module.guide(taxYear) }));
    });
}

describe('tax guide', () => {
    it('gives each country a guide for every supported year, with unique topic ids', () => {
        for (const { jurisdiction, taxYear, topics } of topicsByYear()) {
            expect(topics.length, `${jurisdiction} ${taxYear}`).toBeGreaterThan(8);
            expect(new Set(topics.map(topic => topic.id)).size).toBe(topics.length);
            for (const topic of topics) expect(GUIDE_CATEGORIES).toContain(topic.category);
        }
    });

    it('has every topic text in both languages, and no text without a topic', () => {
        const produced = new Set(topicsByYear().flatMap(({ topics }) => topics.map(topic => topic.id)));
        for (const { topics } of Object.values(LOCALES)) expect(Object.keys(topics).sort()).toEqual([...produced].sort());
        for (const { topics } of topicsByYear()) {
            for (const topic of topics) {
                for (const [language, locale] of Object.entries(LOCALES)) {
                    const texts = locale.topics[topic.id];
                    const label = `${language} ${topic.id}`;
                    for (const key of ['title', 'summary', 'rules', 'declare'] as const) expect(texts[key], `${label}.${key}`).toBeTruthy();
                    if (topic.example) expect(texts.example, `${label}.example`).toBeTruthy();
                    if (topic.pitfalls) expect(texts.pitfalls, `${label}.pitfalls`).toBeTruthy();
                    for (const note of topic.notes ?? []) expect(texts.notes?.[note], `${label}.notes.${note}`).toBeTruthy();
                }
            }
        }
    });

    it('shows only values the topic computes from the registry', () => {
        for (const { jurisdiction, taxYear, topics } of topicsByYear()) {
            for (const topic of topics) {
                for (const [language, locale] of Object.entries(LOCALES)) {
                    const texts = locale.topics[topic.id];
                    const shown = [texts.title, texts.summary, texts.rules, texts.declare];
                    if (topic.example) shown.push(texts.example ?? '');
                    if (topic.pitfalls) shown.push(texts.pitfalls ?? '');
                    for (const note of topic.notes ?? []) shown.push(texts.notes?.[note] ?? '');
                    for (const name of shown.flatMap(placeholders)) {
                        expect(topic.params, `${jurisdiction} ${taxYear} ${language} ${topic.id}: {{${name}}}`).toHaveProperty(name);
                    }
                }
                for (const value of Object.values(topic.params)) {
                    if (typeof value === 'number') expect(Number.isFinite(value), `${topic.id} ${taxYear}`).toBe(true);
                }
            }
        }
    });

    it('points only to forms the country declares and levers the optimisation page knows', () => {
        for (const { jurisdiction, topics } of topicsByYear()) {
            const forms = new Set(getJurisdiction(jurisdiction as 'FR' | 'UK').forms.map(form => form.id));
            for (const topic of topics) {
                for (const form of topic.forms ?? []) expect(forms.has(form), `${topic.id} → ${form}`).toBe(true);
                for (const lever of topic.levers ?? []) {
                    for (const locale of Object.values(LOCALES)) {
                        expect(locale.levers, `${topic.id} → ${lever}`).toHaveProperty(lever);
                        // The guide shows the lever's title with the topic's own values
                        const title = (locale.levers[lever] as { title: string }).title;
                        for (const name of placeholders(title)) expect(topic.params, `${topic.id} → ${lever}: {{${name}}}`).toHaveProperty(name);
                    }
                }
            }
        }
    });

    it('notes the UK rate change only for the year it happened in', () => {
        const uk = getJurisdiction('UK');
        const changed = uk.guide('2024-25').find(topic => topic.id === 'ukShares');
        expect(changed?.notes).toEqual(['rateChange']);
        expect(changed?.params.changeDate).toBe('2024-10-30');
        expect(uk.guide('2025-26').find(topic => topic.id === 'ukShares')?.notes).toBeUndefined();
    });

    it('computes the worked examples from the year\'s rates', () => {
        const fr = getJurisdiction('FR').guide('2025');
        const crypto = fr.find(topic => topic.id === 'frCrypto');
        expect(crypto?.params.exampleGain).toBe(2500);
        expect(crypto?.params.exampleTax).toBeCloseTo(2500 * Number(crypto?.params.pfuRate), 2);
        const metals = fr.find(topic => topic.id === 'frMetals');
        // 10 years held, abatement from the 3rd year: 8 years × 5 %
        expect(metals?.params.exampleAbatementRate).toBeCloseTo(0.4, 10);
        expect(metals?.params.exampleTaxable).toBe(2400);
        const chattels = getJurisdiction('UK').guide('2025-26').find(topic => topic.id === 'ukChattels');
        // £8,000 sale, £6,000 limit: cap 5/3 × £2,000
        expect(chattels?.params.exampleCap).toBeCloseTo(3333.33, 2);
        expect(chattels?.params.exampleTaxable).toBeCloseTo(3333.33, 2);
    });

    it('explains estates in each country with the official examples, and opens the page that works them out (TGLA-435)', () => {
        const topic = (id: 'FR' | 'UK', taxYear: string, name: string): GuideTopic | undefined => getJurisdiction(id).guide(taxYear).find(item => item.id === name);
        // €150,000 left to one child
        for (const year of ['2024', '2025', '2026']) expect(topic('FR', year, 'frEstate')).toMatchObject({ page: '/tax/estate', example: true, pitfalls: true, params: { exampleTaxed: 50_000, exampleTax: 8_194 } });
        // £500,000: 40 % of £175,000; nothing with a home left to the children
        for (const year of ['2024-25', '2025-26', '2026-27']) expect(topic('UK', year, 'ukEstate')).toMatchObject({ page: '/tax/estate', category: 'estate', params: { exampleTaxed: 175_000, exampleTax: 70_000, exampleHomeTax: 0 } });
    });
});

describe('tax guide — French social rates', () => {
    it('lists the reduced rate exceptions only when the rates differ', () => {
        const fr = getJurisdiction('FR');
        const securities2026 = fr.guide('2026').find(topic => topic.id === 'frSecurities');
        expect(securities2026?.params.socialRate).toBeCloseTo(0.186, 10);
        expect(securities2026?.params.reducedSocialRate).toBeCloseTo(0.172, 10);
        expect(securities2026?.notes).toEqual(['socialExceptions']);
        // Dividends and interest paid in 2025 stay at 17.2 %: nothing to note that year
        expect(fr.guide('2025').find(topic => topic.id === 'frDividends')?.notes).toBeUndefined();
        expect(fr.guide('2026').find(topic => topic.id === 'frDividends')?.notes).toEqual(['socialExceptions']);
        expect(fr.guide('2026').find(topic => topic.id === 'frLifeInsurance')?.params.socialRate).toBeCloseTo(0.172, 10);
    });
});
