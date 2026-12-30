/**
 * The file of an estate as a document (Epic E60 — TGLA-436), to keep or to take to the notaire or the solicitor: the five
 * steps of the page one after the other, in the same words, then the official pages the figures come from.
 */
import { taxYearContaining } from '../core/taxYear';
import { TAX_ENGINE_VERSION } from '../engine/report';
import { estimateEstate, otherSide, totalTax, viewOf, wealthOf, type DeathEstimate, type EstateEstimate, type EstateSide } from '../estate/estate';
import type { EstateCase } from '../estate/estateService';
import type { EstateSaving } from '../estate/estateSavings';
import { datesAhead } from '../estate/estateReminders';
import { aimsWords, choiceName, estateText, kindsWords, linesOf, planWords, savingsOf, savingWords, sayLine, taskWords, type EstateText, type LineWords, type Savings } from '../estate/estateWords';
import { getJurisdiction } from '../jurisdictions';
import { getRegistryInfo, registryRules } from '../registry/loadRegistry';
import { listParams } from '../registry/schema';
import { localDay } from '../../portfolio/valuationHistory';
import { reminderText } from '../reminders/reminderText';
import { madeWith, renderTaxPdf, sourceBlocks, type PdfBlock, type PdfTexts, type TaxPdfDocument } from './pdf';

/** Where the registry keeps what an estate uses: neither a child's savings, nor what is taken out of a life insurance */
const RATES = /^(gifts\.(?!childInterestLimit)|(newHomeGifts|reducedGifts|notary|companies|estates|usufruct|heirs|reliefs|afterDeath)\.|lifeInsurance\.(deathAllowancePerBeneficiary|premiumsBeforeAge)$)/;

const heading = (text: string): PdfBlock => ({ kind: 'heading', text });
const subheading = (text: string): PdfBlock => ({ kind: 'subheading', text });
const paragraph = (text: string, tone?: 'muted' | 'warning'): PdfBlock => ({ kind: 'paragraph', text, ...(tone ? { tone } : {}) });

/** Facts with their name, which can be long on both sides */
const facts = (title: string, rows: string[][]): PdfBlock[] => (rows.length === 0 ? [] : [{ kind: 'table', columns: [{ title, width: 0.45 }, { title: '', width: 0.55 }], rows }]);

/** A list of the page; its amounts to the right when it has some. */
function linesTable({ t }: EstateText, title: string, lines: readonly LineWords[], amounts?: string): PdfBlock[] {
    if (lines.length === 0) return [];
    const columns = [{ title: t('estate:assets.name'), width: 0.35 }, { title: t('estate:pdf.details'), width: amounts ? 0.45 : 0.65 }, ...(amounts ? [{ title: amounts, width: 0.2, align: 'right' as const }] : [])];
    return [subheading(title), { kind: 'table', columns, rows: lines.map(({ name, about, amount = '' }) => [name, about.join(' · '), ...(amounts ? [amount] : [])]) }];
}

function wealthBlocks(item: EstateCase, text: EstateText): PdfBlock[] {
    const { t, money, member } = text;
    const { file } = item;
    const words = linesOf(item, text);
    const { assets, contracts, debts, net } = wealthOf(file);
    return [
        heading(t('estate:steps.assets')),
        ...linesTable(text, t('estate:assets.title'), file.assets.map(words.asset), t('estate:assets.value')),
        ...linesTable(text, t('estate:contracts.title'), file.contracts.map(words.contract), t('estate:assets.value')),
        ...linesTable(text, t('estate:debts.title'), file.debts.map(words.debt), t('estate:debts.amount')),
        {
            kind: 'figures',
            rows: [
                ...([['assets', assets], ['contracts', contracts], ['debts', -debts]] as const).map(([key, amount]) => ({ label: t(`estate:summary.${key}`), value: money(amount) })),
                { label: t('estate:summary.net'), value: money(net), strong: true },
                ...(file.partner ? (['main', 'partner'] as const).map(who => ({ label: member(who), value: money(wealthOf(file, who).net) })) : []),
            ],
        },
    ];
}

function familyBlocks(item: EstateCase, side: EstateSide, texts: PdfTexts): PdfBlock[] {
    const { file } = item;
    const text = estateText(item, side, texts);
    const { t, spec, day, date, member } = text;
    const { subdivision } = getJurisdiction(file.jurisdiction);
    const region = subdivision?.kind === 'region' && file.region ? subdivision.options().find(({ id }) => id === file.region) : undefined;
    const born = (who: EstateSide): string[][] => {
        const { birthDate } = file[who] ?? {};
        return birthDate ? [[t('estate:situation.birthDate', { name: member(who) }), date(birthDate)]] : [];
    };
    const situation = [
        [t('estate:situation.union'), t(`tax:household.statuses.${file.jurisdiction}.${file.union}`)],
        ...(file.union === 'married' && spec.regimes.length > 0 ? [[t('estate:situation.regime'), t(`estate:regimes.${file.regime ?? spec.regimes[0]}.name`)]] : []),
        ...born('main'), ...(file.partner ? born('partner') : []),
        ...(subdivision && region ? [[t(subdivision.labelKey), region.labelKey ? t(region.labelKey) : region.label ?? region.id]] : []),
    ];
    const sides: readonly EstateSide[] = file.partner ? [side, otherSide(side)] : [side];
    return [
        heading(t('estate:steps.family')),
        ...facts(t('estate:situation.title'), situation),
        ...linesTable(text, t('estate:people.title'), file.people.map(linesOf(item, text).person)),
        ...sides.flatMap(who => {
            const seen = estateText(item, who, texts);
            const words = linesOf(item, seen);
            const { partner, legacies = [] } = file.wishes[who] ?? {};
            const choices = file.partner ? spec.partnerChoices(viewOf(file, who, day)) : [];
            const left = choices.find(({ id }) => id === partner) ?? choices[0];
            const said = [
                ...facts(t('estate:wishes.title'), left ? [[t('estate:wishes.partner'), choiceName(left, t)]] : []),
                ...linesTable(seen, t('estate:wishes.legacies'), legacies.map(words.legacy)),
                ...linesTable(seen, t('estate:gifts.title'), file.gifts.filter(({ from = 'main' }) => from === who).map(words.gift), t('estate:gifts.amount')),
            ];
            return file.partner && said.length > 0 ? [subheading(t('estate:who.concerned', { name: member(who) })), ...said] : said;
        }),
    ];
}

/** One death: who receives what, how each tax is worked out, and what to know. */
function deathBlocks(item: EstateCase, title: string, intro: string | undefined, { figures, heirs, total, tax, notes }: DeathEstimate, text: EstateText): PdfBlock[] {
    const { t, money, person } = text;
    const say = (label: string, amount: number): string => t('estate:pdf.line', { label, value: money(amount) });
    const me = heirs.find(({ personId }) => personId === item.self);
    return [
        subheading(title),
        ...(intro ? [paragraph(intro, 'muted')] : []),
        ...(me ? [paragraph(t('estate:shares.you', { received: money(me.total), tax: money(me.tax), kept: money(me.total - me.tax) }))] : []),
        { kind: 'figures', rows: [{ label: t('estate:shares.total'), value: money(total) }, { label: t('estate:shares.tax'), value: money(tax), strong: true }] },
        ...(heirs.length === 0 ? [] : [
            {
                kind: 'table' as const,
                columns: [{ title: t('estate:assets.name'), width: 0.4 }, ...['receives', 'owes', 'keeps'].map(key => ({ title: t(`estate:shares.${key}`), width: 0.2, align: 'right' as const }))],
                rows: heirs.map(heir => [person(heir.personId), money(heir.total), money(heir.tax), money(heir.total - heir.tax)]),
            },
            {
                kind: 'list' as const,
                items: heirs.map(({ personId, received, steps, exempt }) => ({
                    title: person(personId),
                    text: [
                        ...received.map(line => say(sayLine('received', line, text), line.amount)),
                        ...(exempt ? [t(`estate:exempt.${exempt}`)] : steps.map(line => say(sayLine('calc', line, text), line.amount))),
                    ].join('\n'),
                })),
            },
        ]),
        ...(notes.length > 0 ? [{ kind: 'list' as const, items: notes.map(note => ({ text: sayLine('notes', note, text) })) }] : []),
        ...(figures.length > 0 ? [subheading(t('estate:shares.base')), { kind: 'figures' as const, rows: figures.map(line => ({ label: sayLine('figures', line, text), value: money(line.amount) })) }] : []),
    ];
}

function shareBlocks(item: EstateCase, side: EstateSide, estimate: EstateEstimate, texts: PdfTexts): PdfBlock[] {
    const { file } = item;
    const text = estateText(item, side, texts);
    const { t, spec, day, money, member } = text;
    const survivor = otherSide(side);
    const { assets, contracts } = wealthOf(file);
    if (assets + contracts === 0) return [heading(t('estate:steps.shares')), paragraph(t('estate:shares.nothing'))];
    const { first, second } = estimate;
    return [
        heading(t('estate:steps.shares')),
        ...(second ? [{ kind: 'figures' as const, rows: [{ label: t('estate:shares.taxBoth'), value: money(totalTax(estimate)), strong: true }] }] : []),
        ...deathBlocks(item, t(second ? 'estate:shares.first' : 'estate:shares.only', { name: member(side) }), file.union === 'married' && file.regime === 'universal' ? t('estate:shares.passed') : undefined, first, text),
        ...(second ? deathBlocks(item, t('estate:shares.second', { name: member(survivor) }), t('estate:shares.secondIntro'), second, estateText(item, survivor, texts)) : []),
        paragraph(t('estate:pdf.line', { label: t('estate:official.title'), value: spec.official(viewOf(file, side, day), first).url }), 'muted'),
    ];
}

/** Where a rule is written, on one line */
const lawOf = ({ legalRef, officialUrl }: { legalRef?: string; officialUrl: string }): string => [legalRef, officialUrl].filter(Boolean).join(' · ');

/** With their answers, the plan; without them, each solution that fits, worked out alone. */
function savingBlocks(item: EstateCase, side: EstateSide, { tax, savings, others, plan, note }: Savings, text: EstateText): PdfBlock[] {
    const { t, money } = text;
    const { file } = item;
    const title = heading(t('estate:steps.savings'));
    const total: PdfBlock = { kind: 'figures', rows: [{ label: t(file.partner ? 'estate:savings.taxBoth' : 'estate:savings.taxToday'), value: money(tax), strong: true }] };
    const inFull = (saving: EstateSaving, step?: number): PdfBlock[] => {
        const words = savingWords(item, side, saving, text);
        return [
            subheading([step ? `${step}. ${words.title}` : words.title, t(`estate:aims.efforts.${saving.effort}.name`), ...words.badges.map(badge => badge.text)].join(' · ')),
            paragraph(words.text),
            ...(words.rows.length > 0 ? [{ kind: 'figures' as const, rows: words.rows }] : []),
            { kind: 'list', items: words.how.map(line => ({ text: line })) },
            paragraph(words.lose, 'muted'),
            paragraph(lawOf(saving), 'muted'),
        ];
    };
    if (note === 'savings.past') return [title, paragraph(t(`estate:${note}`)), ...[...savings, ...others].flatMap(way => inFull(way))];
    if (note === 'plan.noTax') return [title, total, paragraph(t(`estate:${note}`))];
    if (!plan) return [title, total, ...(savings.length > 0 ? [paragraph(t('estate:ways.intro'), 'muted')] : []), ...savings.flatMap(saving => inFull(saving))];
    const { rows, leftOut } = planWords(item, side, plan, text);
    return [
        title, ...facts(t('estate:aims.title'), aimsWords(item, text).map(({ label, value }) => [label, value])),
        plan.steps.length > 0 ? { kind: 'figures', rows } : total,
        paragraph(t(`estate:${note}`), plan.steps.length > 0 ? 'muted' : undefined),
        ...plan.steps.flatMap((step, index) => inFull(step, index + 1)),
        ...facts(t('estate:plan.leftOut'), leftOut.map(({ title: name, why, effect }) => [name, [why, effect].filter(Boolean).join(' · ')])),
    ];
}

/** What time changes for the one who dies; nothing once the death has happened. */
function dateBlocks(item: EstateCase, side: EstateSide, texts: PdfTexts): PdfBlock[] {
    const { t, person } = estateText(item, side, texts);
    const { currency } = getJurisdiction(item.file.jurisdiction);
    const items = datesAhead(item, side, localDay(), person).map(date => {
        const { title, body, due, worth } = reminderText(date, t, texts.language, currency);
        return { title, text: [due, body, ...worth, date.officialUrl].filter(Boolean).join('\n') };
    });
    return items.length === 0 ? [] : [heading(t('estate:dates.title')), { kind: 'list', items }];
}

/** Each kind of asset they own: what it adds to the tax, what becomes of it, the trap to avoid and what can be done. */
function kindBlocks(item: EstateCase, side: EstateSide, found: Savings, text: EstateText): PdfBlock[] {
    const { t, money } = text;
    const { owned } = kindsWords(item, side, found, text);
    if (found.note === 'savings.past' || owned.length === 0) return [];
    const line = (label: string, value: string): string => t('estate:pdf.line', { label, value });
    return [
        heading(t('estate:byKind.title')),
        paragraph(t('estate:byKind.intro'), 'muted'),
        {
            kind: 'table',
            columns: [{ title: t('estate:assets.kind'), width: 0.5 }, { title: t('estate:assets.value'), width: 0.25, align: 'right' }, { title: t('estate:byKind.added'), width: 0.25, align: 'right' }],
            rows: owned.map(({ name, value = 0, tax = 0 }) => [name, money(value), money(tax)]),
        },
        {
            kind: 'list',
            items: owned.map(({ name, death, avoid, ways, ...rule }) => ({
                title: name,
                text: [line(t('estate:byKind.death'), death), line(t('estate:byKind.avoid'), avoid), ...ways.map(({ title, effect }) => [title, effect].filter(Boolean).join(' · ')), lawOf(rule)].join('\n'),
            })),
        },
    ];
}

function afterBlocks({ file }: EstateCase, side: EstateSide, estimate: DeathEstimate, text: EstateText): PdfBlock[] {
    const { t, spec, day } = text;
    return [
        heading(t('estate:steps.after')),
        {
            kind: 'list', numbered: true,
            items: spec.tasks(viewOf(file, side, day), estimate).map(task => {
                const words = taskWords(file, task, text);
                return { title: words.title, text: [[words.when, words.deadline?.text].filter(Boolean).join(' · '), words.text, lawOf(task)].join('\n') };
            }),
        },
    ];
}

/** Everything the page says of the one who dies, as blocks of text. */
export function estateDocument(item: EstateCase, side: EstateSide, texts: PdfTexts): TaxPdfDocument {
    const { file } = item;
    const { jurisdiction } = file;
    const text = estateText(item, side, texts);
    const { t, spec, day, date, member } = text;
    const taxYear = taxYearContaining(jurisdiction, day);
    const rules = registryRules(jurisdiction, taxYear);
    const registry = getRegistryInfo(jurisdiction, taxYear);
    const used = new Set(listParams(rules.params).filter(({ path }) => RATES.test(path)).map(({ param }) => param.sourceId));
    const estimate = estimateEstate(spec, file, side, day);
    const savings = savingsOf(spec, file, side);
    const title = t('estate:pdf.title', { country: t(`tax:jurisdictions.${jurisdiction}`) });
    return {
        title,
        subtitle: [
            t('estate:who.concerned', { name: member(side) }),
            t(file.day ? 'estate:pdf.day' : 'estate:pdf.today', { date: date(day) }),
            ...(registry ? madeWith(registry, TAX_ENGINE_VERSION, texts) : []),
        ],
        blocks: [
            paragraph(t(`estate:disclaimer.${jurisdiction}`), 'warning'),
            ...wealthBlocks(item, text),
            ...familyBlocks(item, side, texts),
            ...shareBlocks(item, side, estimate, texts),
            ...savingBlocks(item, side, savings, text),
            ...dateBlocks(item, side, texts),
            ...kindBlocks(item, side, savings, text),
            ...afterBlocks(item, side, estimate.first, text),
            ...sourceBlocks(rules.sources.filter(({ id }) => used.has(id)), texts),
        ],
        footer: t(`estate:pdf.footer.${jurisdiction}`),
        pageLabel: (page, total) => t('tax:pdf.page', { page, total }),
        metadata: { title, subject: t('estate:title'), language: texts.language },
    };
}

/** The document, ready to save. */
export const buildEstatePdf = (item: EstateCase, side: EstateSide, texts: PdfTexts): Promise<Uint8Array> => renderTaxPdf(estateDocument(item, side, texts));
