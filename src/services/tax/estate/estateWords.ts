/**
 * A file in words, the same on the page, in the PDF and from the AI tools (Epic E60 — TGLA-433): what its people and its
 * things are called, what is worth saying of each line, and the sentences of an estimate.
 */
import { localDay } from '../../portfolio/valuationHistory';
import type { ReportText, ReportTranslate } from '../export/reportText';
import { taxYearContaining } from '../core/taxYear';
import type { GuideTopic } from '../engine/guide';
import { ageOn } from '../household/household';
import { getJurisdiction, type JurisdictionId } from '../jurisdictions';
import {
    estimateEstate, otherSide, ownerOf, PARTNER, totalTax,
    type EstateAsset, type EstateContract, type EstateDebt, type EstateFile, type EstateGift, type EstateLegacy, type EstateLine, type EstateNote, type EstatePerson, type EstateQuestion, type EstateSide,
    type EstateSpec, type EstateTask, type EstateWay, type PartnerOption,
} from './estate';
import { kindWeights, type EstateKind, type KindWeight } from './estateKinds';
import { planEstate, type EstatePlan } from './estatePlanner';
import { compareSavings, keyOf, NOTICEABLE, type EstateSaving } from './estateSavings';
import { estateDay, hasHappened, HOUSEHOLD_CASE, whoOf, type EstateCase } from './estateService';

type Named = Pick<EstateCase, 'id' | 'file' | 'self'>;

// ---- Names ----

/** One of the two people a file is about. */
export function memberName({ id, file }: Named, side: EstateSide, t: ReportTranslate): string {
    const { name } = file[side] ?? {};
    if (side === 'partner') return name || (id === HOUSEHOLD_CASE ? t('tax:earnedIncome.partner') : t('estate:who.partnerOf', { name: file.main.name }));
    return id === HOUSEHOLD_CASE ? t('tax:earnedIncome.you') : name ?? '';
}

/** Someone who receives when `side` dies: the survivor of the couple, or a person of the file. */
export function heirName(item: Named, side: EstateSide, personId: string, t: ReportTranslate): string {
    if (personId === PARTNER) return memberName(item, otherSide(side), t);
    if (personId === item.self) return t('tax:earnedIncome.you');
    const { people } = item.file;
    const person = people.find(({ id }) => id === personId);
    if (!person || person.name) return person?.name ?? '';
    // Two children without a name are told apart by a number
    const alike = people.filter(({ id, name, relation }) => !name && relation === person.relation && id !== item.self);
    const place = t(`estate:relations.${person.relation}`);
    return alike.length > 1 ? `${place} ${alike.indexOf(person) + 1}` : place;
}

/** Everyone the files are about, the user first; `who`: their address. */
export const everyoneIn = <T extends Named>(cases: readonly T[], t: ReportTranslate): Array<{ who: string; name: string; item: T; side: EstateSide }> =>
    cases.flatMap(item => (item.file.partner ? ['main', 'partner'] as const : ['main'] as const).map(side => ({ who: whoOf(item.id, side), name: memberName(item, side, t), item, side })));

/** What the partner is left, and the will it takes. */
export const choiceName = ({ id, needsDeed }: PartnerOption, t: ReportTranslate): string => {
    const choice = t(`estate:partnerChoices.${id}`);
    return needsDeed ? t('estate:wishes.withWill', { choice }) : choice;
};

// ---- A file, seen from the one who dies ----

/** The translator and the formats of a language */
export interface EstateFormat extends Pick<ReportText, 'money' | 'params'> {
    t: ReportTranslate;
    /** A day of a list, short */
    date: (day: string) => string;
}

export interface EstateText extends EstateFormat {
    spec: EstateSpec;
    /** The day of the death that is worked out */
    day: string;
    /** One of the couple, and anyone of the file */
    member: (side: EstateSide) => string;
    person: (personId: string) => string;
    /** What a kind of thing, or of contract, is called; something owned, by its name or by what it is */
    kindName: (kind: EstateKind) => string;
    assetName: (asset: Pick<EstateAsset, 'label' | 'kind'>) => string;
    /** What becomes of it, the trap to avoid, or what a commitment asks for; nothing in a year whose rules are not known */
    kindSays: (kind: EstateKind, part: 'death' | 'avoid' | 'hint') => string | undefined;
    asks: (question: EstateQuestion) => boolean;
    /** Years and ages the questions mention */
    figures: Record<string, string>;
}

export function estateText(item: Named, side: EstateSide, format: EstateFormat): EstateText {
    const { t, params } = format;
    const { jurisdiction } = item.file;
    const { estate } = getJurisdiction(jurisdiction);
    const day = estateDay(item.file);
    const kindName: EstateText['kindName'] = kind => t(`estate:kinds.${jurisdiction}.${kind}.name`);
    const rules = estate.kinds(day);
    return {
        ...format, spec: estate, day,
        member: who => memberName(item, who, t),
        person: personId => heirName(item, side, personId, t),
        kindName, assetName: ({ label, kind }) => label || kindName(kind),
        kindSays: (kind, part) => rules[kind] && t(`estate:kinds.${jurisdiction}.${kind}.${part}`, params(rules[kind].params)),
        asks: question => estate.questions.includes(question),
        figures: params(estate.questionParams(day)),
    };
}

/** The sheet of the guide on the subject, with the figures in force on a day. */
export const estateTopic = (jurisdiction: JurisdictionId, day: string): GuideTopic | undefined =>
    getJurisdiction(jurisdiction).guide(taxYearContaining(jurisdiction, day)).find(({ page }) => page === '/tax/estate');

/** Something listed: what it is called, what is worth saying of it, and its amount. */
export interface LineWords {
    name: string;
    about: string[];
    amount?: string;
}

/** Everything a couple owns is of both: there is nothing to ask */
export const asksOwner = ({ partner, union, regime }: EstateFile): boolean => Boolean(partner) && !(union === 'married' && regime === 'universal');

/** Each line of a file in words. */
export function linesOf({ file }: Named, { t, money, params, date, member, person, kindName, assetName }: EstateText) {
    const line = (name: string, about: ReadonlyArray<string | false | undefined>, amount?: number): LineWords =>
        ({ name, about: about.filter((said): said is string => Boolean(said)), ...(amount === undefined ? {} : { amount: money(amount) }) });
    const percent = (part: number): string => params({ rate: part }).rate;
    const whose = (one: EstateAsset | EstateDebt): string | false => {
        const owner = ownerOf(one, file);
        return asksOwner(file) && (owner === 'both' ? t('estate:side.both') : member(owner));
    };
    const familyOf = ({ relation, parentId, of = 'main' }: EstatePerson): string | false => {
        if (parentId) return t('estate:people.parentIs', { name: person(parentId) });
        if (!file.partner || of === 'both' || relation === 'friend' || relation === 'charity') return false;
        return t(relation === 'child' ? 'estate:people.parentIs' : 'estate:people.familyIs', { name: member(of) });
    };
    return {
        asset: (asset: EstateAsset): LineWords => line(assetName(asset), [
            asset.label !== '' && kindName(asset.kind), whose(asset), Boolean(asset.gain) && t('estate:assets.gainShort', { amount: money(asset.gain ?? 0) }), asset.committed && t('estate:assets.committedShort'),
        ], asset.value),
        contract: ({ kind, label, value, holder = 'main', beneficiaries = [], split }: EstateContract): LineWords => {
            const what = kindName(kind);
            const names = beneficiaries.map(({ personId, share }) => (beneficiaries.length > 1 ? `${person(personId)} (${percent(share)})` : person(personId)));
            return line(label || what, [label !== '' && what, Boolean(file.partner) && member(holder), names.length > 0 && t('estate:contracts.named', { names: names.join(', ') }), split && t('estate:contracts.splitShort')], value);
        },
        debt: (debt: EstateDebt): LineWords => line(debt.label || t('estate:debts.one'), [whose(debt), debt.insured && t('estate:debts.insuredShort')], debt.amount),
        person: (who: EstatePerson): LineWords => line(person(who.id), [
            t(`estate:relations.${who.relation}`), familyOf(who), who.birthDate && date(who.birthDate), who.deceased && t('estate:people.deceasedShort'), who.disabled && t('estate:people.disabledShort'),
        ]),
        legacy: ({ personId, assetId, share, amount = 0 }: EstateLegacy): LineWords => {
            const asset = file.assets.find(({ id }) => id === assetId);
            return line(t('estate:wishes.name', { name: person(personId) }), [asset ? assetName(asset) : share === undefined ? money(amount) : t('estate:wishes.shareOf', { share: percent(share) })]);
        },
        gift: ({ personId, date: given, amount, familyCash, extra }: EstateGift): LineWords =>
            line(t('estate:gifts.name', { name: person(personId) }), [date(given), familyCash && t('estate:gifts.familyCashShort'), extra && t('estate:gifts.extraShort')], amount),
    };
}

// ---- What an estimate says ----

/** A line, or a note, of an estimate: `estate:<group>.<key>` */
export const sayLine = (group: 'figures' | 'received' | 'calc' | 'notes', { key, params: values }: Pick<EstateLine | EstateNote, 'key' | 'params'>, { t, params }: Pick<EstateFormat, 't' | 'params'>): string =>
    t(`estate:${group}.${key}`, params(values));

/** What the law allows to pay less, for a file. */
export interface Savings {
    tax: number;
    /** What fits the file, each one worked out alone, the most useful first */
    savings: EstateSaving[];
    /** Everything else */
    others: EstateWay[];
    /** Null without the answers it depends on, and once the death has happened */
    plan: EstatePlan | null;
    /** What comes first: `estate:<note>` */
    note: 'savings.past' | 'plan.noTax' | 'plan.ask' | 'plan.askKeep' | 'plan.none' | 'plan.intro';
}

/** A commitment on a business, on land or on woods is of no use to who has none. */
function concerns({ assetQuestions }: EstateSpec, { assets }: EstateFile, { kinds = [] }: EstateWay): boolean {
    const asked: Readonly<Partial<Record<string, string>>> = assetQuestions;
    return kinds.length === 0 || kinds.some(kind => asked[kind] !== 'committed' || assets.some(asset => asset.kind === kind));
}

export function savingsOf(spec: EstateSpec, file: EstateFile, side: EstateSide): Savings {
    const day = estateDay(file);
    const tax = totalTax(estimateEstate(spec, file, side, day));
    const past = hasHappened(file);
    // Once the death has happened, only what the heirs can still choose
    const isOpen = (way: EstateWay): boolean => !past || Boolean(way.afterDeath && (file.partner || way.topic !== 'partner') && concerns(spec, file, way));
    const savings = compareSavings(spec, file, side, day).filter(isOpen);
    const others = spec.ways(day).filter(way => isOpen(way) && !savings.some(({ id }) => id === way.id));
    if (past) return { tax, savings, others, plan: null, note: 'savings.past' };
    const plan = planEstate(spec, file, side, day);
    const { effort, giving } = file.aims ?? {};
    const found = (plan?.steps ?? savings).length > 0;
    const asked = effort && giving ? 'plan.askKeep' : 'plan.ask';
    return {
        tax, savings, others, plan,
        note: tax === 0 && !found ? 'plan.noTax' : !plan ? asked : found ? 'plan.intro' : 'plan.none',
    };
}

export interface SavingWords {
    title: string;
    text: string;
    /** One step after the other */
    how: string[];
    /** What it costs or takes away */
    lose: string;
    /** What it changes, and when it counts */
    badges: Array<{ id: 'saves' | 'avoids' | 'protects' | 'costs' | 'pending' | 'during' | 'after' | 'atOnce'; tone: 'positive' | 'brand' | 'warning' | 'neutral'; text: string }>;
    /** The figures behind it, one below the other */
    rows: Array<{ label: string; value: string; strong?: boolean }>;
}

type Change = Pick<EstateSaving, 'tax' | 'upTo' | 'avoids' | 'partner' | 'given' | 'after' | 'period'>;

function badgesOf({ tax, upTo, avoids, partner, given, after, period }: Change, { t, money, date }: EstateFormat): SavingWords['badges'] {
    const saved = tax?.saving ?? 0;
    return [
        ...(saved > 0 ? [{ id: 'saves' as const, tone: 'positive' as const, text: t(upTo ? 'estate:savings.savesUpTo' : 'estate:savings.saves', { amount: money(saved) }) }] : []),
        ...(avoids ? [{ id: 'avoids' as const, tone: 'positive' as const, text: t('estate:savings.avoids', { amount: money(avoids) }) }] : []),
        ...(tax && saved <= 0 && partner ? [{ id: 'protects' as const, tone: 'brand' as const, text: t('estate:savings.protects') }] : []),
        ...(saved < 0 ? [{ id: 'costs' as const, tone: 'warning' as const, text: t('estate:savings.costs', { amount: money(-saved) }) }] : []),
        ...(period?.pending ? [{ id: 'pending' as const, tone: 'warning' as const, text: t('estate:savings.pending') }] : []),
        ...(period?.end ? [{ id: 'during' as const, tone: 'neutral' as const, text: t('estate:savings.during', { start: date(period.start), end: date(period.end) }) }] : []),
        ...(after ? [{ id: 'after' as const, tone: 'neutral' as const, text: t(`estate:savings.after.${after.unit}`, { count: after.count }) }] : []),
        ...(given && !after ? [{ id: 'atOnce' as const, tone: 'neutral' as const, text: t('estate:savings.atOnce') }] : []),
    ];
}

/** What the partner has after the first death, without a choice or a whole plan, then with it */
const partnerRows = (of: 'savings' | 'plan', partner: EstateSaving['partner'], name: string, { t, money }: EstateFormat): SavingWords['rows'] =>
    (partner ? [{ label: t(`estate:${of}.partnerWithout`, { name }), value: money(partner.before) }, { label: t(`estate:${of}.partnerThen`, { name }), value: money(partner.after) }] : []);

/** What a way is called, with the things or the people it is about. */
function savingTitle({ file: { assets } }: Named, { id, about = [], params: values }: EstateSaving, { t, params, person, assetName }: EstateText): string {
    const title = t(`estate:savings.items.${id}.title`, params({ ...values }));
    const names = about.map(one => {
        const asset = assets.find(owned => owned.id === one);
        return asset ? assetName(asset) : person(one);
    });
    return names.length > 0 ? t('estate:savings.titleAbout', { title, names: names.join(', ') }) : title;
}

/** A way to pay less, in the words of a language: what holds for everyone, then what is only true of this file. */
export function savingWords(item: Named, side: EstateSide, saving: EstateSaving, text: EstateText): SavingWords {
    const { t, money, params, member, person } = text;
    const { file: { partner: couple, aims } } = item;
    const { id, here, say: particular = 'here', choice, params: values, given = [], from = [], tax, after, taxIn = after, cost, fees, partner } = saving;
    // Not the tax of today: older gifts are forgotten by then, people are older and voted laws have started
    const taxLabel = (which: 'taxWithout' | 'taxThen'): string => (taxIn ? t(`estate:savings.${which}In.${taxIn.unit}`, { count: taxIn.count }) : t(`estate:savings.${which}`));
    const say = (part: string, more?: EstateSaving['here']): string => t(`estate:savings.items.${id}.${part}`, params({ ...values, ...more }));
    return {
        title: savingTitle(item, saving, text),
        text: [say('text'), here && say(particular, here), choice && t(`estate:savings.best.${aims?.first ?? 'tax'}`, { choice: t(`estate:partnerChoices.${choice}`) })].filter(Boolean).join(' '),
        how: [...(saving.period?.pending ? [t('estate:savings.pendingHow')] : []), ...say('how').split('\n').filter(Boolean)], lose: say('lose'),
        badges: badgesOf(saving, text),
        rows: tax ? [
            ...(couple && from.length > 0 ? [{ label: t('estate:savings.from'), value: from.map(member).join(', ') }] : []),
            ...given.map(({ personId, amount }) => ({ label: t('estate:savings.receives', { name: person(personId) }), value: money(amount) })),
            ...partnerRows('savings', partner, member(otherSide(side)), text),
            { label: taxLabel('taxWithout'), value: money(tax.before) }, { label: taxLabel('taxThen'), value: money(tax.after), strong: true },
            ...(cost === undefined ? [] : [{ label: t('estate:savings.cost'), value: money(cost) }]),
            ...(fees === undefined ? [] : [{ label: t('estate:savings.fees'), value: money(fees) }]),
        ] : [],
    };
}

/** A kind of thing, or of contract, in the words of a language. */
export interface KindWords extends Pick<EstateWay, 'legalRef' | 'officialUrl'> {
    kind: EstateKind;
    name: string;
    /** What the file holds of it, and what the tax would be less without it */
    value?: number;
    tax?: number;
    /** What becomes of it at the death, and the trap to avoid */
    death: string;
    avoid: string;
    /** What can be done with it, what is worked out for the file first */
    ways: Array<{ key: string; title: string; effect?: string }>;
}

/** What the file holds, what weighs most on the tax first, then the other kinds the law of the country knows. */
export function kindsWords(item: Named, side: EstateSide, { savings, others }: Pick<Savings, 'savings' | 'others'>, text: EstateText): { owned: KindWords[]; others: KindWords[] } {
    const { spec, day, kindName, kindSays } = text;
    const { file } = item;
    const rules = spec.kinds(day);
    const wordsOf = ({ kind, ...weight }: Pick<KindWeight, 'kind'> & Partial<KindWeight>, ways: readonly EstateSaving[]): KindWords[] => {
        const rule = rules[kind];
        if (!rule) return [];
        const things = file.assets.filter(asset => asset.kind === kind).map(({ id }) => id);
        return [{
            kind, name: kindName(kind), ...weight, death: kindSays(kind, 'death') ?? '', avoid: kindSays(kind, 'avoid') ?? '', legalRef: rule.legalRef, officialUrl: rule.officialUrl,
            ways: ways.filter(({ kinds = [], about }) => kinds.includes(kind) && (!about || about.some(id => things.includes(id)))).map(way => {
                const effect = badgesOf(way, text).filter(({ id }) => id !== 'atOnce').map(badge => badge.text).join(' · ');
                return { key: keyOf(way), title: savingTitle(item, way, text), ...(effect ? { effect } : {}) };
            }),
        }];
    };
    const weights = kindWeights(spec, file, side, day);
    return {
        owned: weights.flatMap(weight => wordsOf(weight, [...savings, ...others])),
        others: [...spec.assetKinds, ...spec.contractKinds].filter(kind => weights.every(weight => weight.kind !== kind)).flatMap(kind => wordsOf({ kind }, spec.ways(day))),
    };
}

/** What they said they are ready to do. */
export const aimsWords = ({ file: { aims: { effort, giving, keep, first = 'tax' } = {}, partner } }: Named, { t, money }: EstateFormat): Array<{ label: string; value: string }> => [
    ...(effort ? [{ label: t('estate:aims.effort'), value: t(`estate:aims.efforts.${effort}.name`) }] : []),
    ...(giving ? [{ label: t('estate:aims.giving'), value: t(`estate:aims.givings.${giving}.name`) }] : []),
    ...(giving === 'for_good' && keep !== undefined ? [{ label: t('estate:aims.keep'), value: money(keep) }] : []),
    ...(partner ? [{ label: t('estate:aims.first'), value: t(`estate:aims.firsts.${first}.name`) }] : []),
];

/** What a plan comes to, and what is not in it. */
export interface PlanWords extends Pick<SavingWords, 'badges' | 'rows'> {
    /** The first of the rows: the tax today, then on the day the plan counts, without it and with it */
    taxes: SavingWords['rows'];
    leftOut: Array<{ key: string; title: string; why: string; /** Alone */ effect?: string }>;
}

export function planWords(item: Named, side: EstateSide, { today, without, then, after, soon, later, cost, fees, partner, leftOut }: EstatePlan, text: EstateText): PlanWords {
    const { t, money, member, day } = text;
    const { file } = item;
    const { birthDate } = file[side] ?? {};
    const taxesIn = (when: EstatePlan['after'], alone: number, planned: number, strong?: true): PlanWords['taxes'] => [
        // By then older gifts are forgotten, people are older and voted laws have started, whatever they do
        ...(when && Math.abs(alone - today) >= NOTICEABLE ? [{ label: t(`estate:plan.withoutIn.${when.unit}`, { count: when.count }), value: money(alone) }] : []),
        {
            label: !when ? t('estate:plan.then')
                : when.unit === 'years' && birthDate ? t('estate:plan.thenAt', { count: when.count, age: ageOn(birthDate, day) + when.count })
                    : t(`estate:plan.thenIn.${when.unit}`, { count: when.count }),
            value: money(planned), ...(strong ? { strong } : {}),
        },
    ];
    const taxes = [{ label: t(file.partner ? 'estate:savings.taxBoth' : 'estate:savings.taxToday'), value: money(today) }, ...taxesIn(after, without, then, true)];
    return {
        badges: badgesOf({ tax: { before: without, after: then, saving: without - then }, partner, after }, text),
        taxes,
        rows: [
            ...taxes,
            ...(later ? taxesIn(later.in, later.without, later.then) : []),
            ...(cost > 0 ? [{ label: t('estate:savings.cost'), value: money(cost) }] : []),
            ...(soon === undefined ? [] : [{ label: t('estate:plan.soon'), value: money(soon) }]),
            ...(fees > 0 ? [{ label: t('estate:savings.fees'), value: money(fees) }] : []),
            ...partnerRows('plan', partner, member(otherSide(side)), text),
        ],
        leftOut: leftOut.map(({ saving, why }) => {
            const effect = badgesOf(saving, text).find(({ id }) => id === 'saves' || id === 'costs');
            return { key: keyOf(saving), title: savingTitle(item, saving, text), why: t(`estate:plan.why.${why}`), ...(effect ? { effect: effect.text } : {}) };
        }),
    };
}

export interface TaskWords {
    title: string;
    /** How long there is to do it */
    when: string;
    text: string;
    /** The last day for it: absent while there is no death to count from */
    deadline?: { text: string; passed: boolean };
}

/** Something to do after a death, in the words of a language. */
export function taskWords({ day }: Pick<EstateFile, 'day'>, { id, by, params: values }: EstateTask, { t, params, date }: EstateFormat): TaskWords {
    const say = (part: string): string => t(`estate:after.items.${id}.${part}`, params(values));
    const passed = by !== undefined && by < localDay();
    return {
        title: say('title'), when: say('when'), text: say('text'),
        ...(day && by ? { deadline: { passed, text: t(passed ? 'estate:after.passed' : 'estate:after.by', { date: date(by) }) } } : {}),
    };
}
