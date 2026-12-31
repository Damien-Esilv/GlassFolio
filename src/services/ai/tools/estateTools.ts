/**
 * Estates (Epic E60 — TGLA-436) for the in-app assistant and MCP clients: what would be passed on when the user, their
 * partner or a relative dies, how to pay less, and what to do after a death. The figures and the words are the page's;
 * nothing is worked out here, and a change waits for the user's approval.
 */
import type { AIExecutionContext, AIToolDefinition, AIToolParameterProperty } from '../types';
import { round2 } from '../../tax/engine/report';
import {
  ESTATE_ASSET_KINDS, ESTATE_CONTRACT_KINDS, ESTATE_EFFORTS, ESTATE_GIVINGS, ESTATE_PRIORITIES, ESTATE_REGIMES, ESTATE_RELATIONS, ESTATE_UNIONS, estimateEstate, otherSide, ownerOf, PARTNER, PARTNER_CHOICES, totalTax, viewOf, wealthOf,
  type DeathEstimate, type EstateAsset, type EstateDebt, type EstateLine, type EstateSide,
} from '../../tax/estate/estate';
import { editEstate, type EstateEdits } from '../../tax/estate/estateEdits';
import type { EstateError } from '../../tax/estate/estateSchema';
import { estateService, hasHappened, whoOf, type EstateCase, type Relative } from '../../tax/estate/estateService';
import type { EstateSaving } from '../../tax/estate/estateSavings';
import { datesAhead } from '../../tax/estate/estateReminders';
import { aimsWords, everyoneIn, kindsWords, planWords, savingsOf, savingWords, sayLine, taskWords, type KindWords } from '../../tax/estate/estateWords';
import { RELATIVE_TIES } from '../../tax/estate/relatives';
import { getJurisdiction } from '../../tax/jurisdictions';
import { localDay } from '../../portfolio/valuationHistory';
import { APPROVAL_HELP, isFailure, NO_PROFILE_HELP } from './declarationTools';
import { ESTATE_LISTS, ESTATE_TEXTS, estatePlace, lineNames, openEstates, seenBy, type OpenEstates, type SeenEstate } from './estateFiles';
import { estatePreview } from './estatePreview';
import { PROFILE_MISSING, type ToolFailure } from './fiscalTools';
import { reminderInWords } from './reminderTools';

type Named = { id: string; name: string };
type EstateFailure = ToolFailure & { message?: string; at?: string; known?: Named[] | Array<{ who: string; name: string }>; choices?: Record<string, readonly string[]> };
type Words = Record<string, unknown>;

/** Without what only the page shows */
const figuresOf = (rows: ReadonlyArray<{ label: string; value: string }>): Array<{ label: string; value: string }> => rows.map(({ label, value }) => ({ label, value }));

const WHO_PARAM = {
  type: 'string',
  description: 'Who dies: household:main (the user, by default), household:partner, or the address of a relative, from files in the answer of estimate_estate',
} as const;
const PEOPLE_HELP = 'Fails with unknown_person, and who is known, when nobody has that address.';

// ---- Reading ----

/** The files of the user's country, and the one asked for. */
async function openFor(who: string | undefined, context?: AIExecutionContext): Promise<{ success: true; open: OpenEstates; seen: SeenEstate } | EstateFailure> {
  const place = await estatePlace();
  if (!place) return PROFILE_MISSING;
  const open = await openEstates(place, context);
  const everyone = everyoneIn(open.cases, open.t);
  const found = who ? everyone.find(one => one.who === who) : everyone[0];
  if (!found) return { success: false, error: 'unknown_person', known: everyone.map(({ who: address, name }) => ({ who: address, name })) };
  return { success: true, open, seen: seenBy(found.item, found.side, open) };
}

/** What is in a file, as save_estate takes it. */
function fileInWords(seen: SeenEstate): Words {
  const { item: { file, known, self }, side, text: { spec, day, person, assetName } } = seen;
  const { day: died, region, union, regime, main, partner, people, contracts, gifts, unusedBands, aims } = file;
  const names = lineNames(seen);
  const owned = <T extends EstateAsset | EstateDebt>({ holder: _holder, owner: _owner, ...line }: T, given: T): Words => ({ ...line, ...(partner ? { owner: ownerOf(given, file) } : {}) });
  const choices = partner ? spec.partnerChoices(viewOf(file, side, day)).map(({ id }) => id) : [];
  const leftOut = ESTATE_LISTS.flatMap(list => known[list].filter(({ id }) => !file[list].some(line => line.id === id)).map(({ id }) => ({ list, id, name: names[list](id) ?? id })));
  return {
    ...(died ? { day: died } : {}), ...(region ? { region } : {}), union, ...(union === 'married' && regime ? { regime } : {}), main,
    ...(partner ? { partner, leftToPartner: file.wishes[side]?.partner ?? choices[0], leftToPartnerChoices: choices } : {}),
    ...(unusedBands ? { unusedBands } : {}), ...(aims ? { aims } : {}),
    people: people.map(one => ({ ...one, name: person(one.id), ...(one.id === self ? { isTheUser: true } : {}) })),
    assets: file.assets.map(asset => ({ ...owned(asset, asset), label: assetName(asset) })),
    debts: file.debts.map(debt => owned(debt, debt)),
    contracts, gifts: gifts.filter(({ from = 'main' }) => from === side).map(({ from: _from, ...gift }) => gift), legacies: file.wishes[side]?.legacies ?? [],
    ...(leftOut.length > 0 ? { leftOut } : {}),
  };
}

/** One death: who receives what, and how each tax is worked out. */
function deathInWords({ item, side, text }: SeenEstate, { heirs, total, tax, figures, notes }: DeathEstimate): Words {
  const { t, person, member } = text;
  const lines = (group: 'figures' | 'received' | 'calc', all: readonly EstateLine[]): Array<{ label: string; amount: number }> => all.map(line => ({ label: sayLine(group, line, text), amount: round2(line.amount) }));
  return {
    of: member(side), passedOn: round2(total), tax: round2(tax),
    heirs: heirs.map(({ personId, received, steps, exempt, total: receives, tax: owes }) => ({
      id: personId, name: person(personId), ...(personId === item.self ? { isTheUser: true } : {}), receives: round2(receives), tax: round2(owes), keeps: round2(receives - owes),
      whatTheyReceive: lines('received', received), ...(exempt ? { exempt: t(`estate:exempt.${exempt}`) } : { calculation: lines('calc', steps) }),
    })),
    fromOwnedToTaxed: lines('figures', figures), notes: notes.map(note => sayLine('notes', note, text)),
  };
}

/** What the page says of the one who dies. */
function estimateInWords(seen: SeenEstate, open: OpenEstates, withTasks = false): Words {
  const { item, side, text } = seen;
  const { file } = item;
  const { t, spec, day, member } = text;
  const estimate = estimateEstate(spec, file, side, day);
  const { first, second } = estimate;
  const happened = hasHappened(file);
  const wealth = (of?: EstateSide): Words => Object.fromEntries(Object.entries(wealthOf(file, of)).map(([key, amount]) => [key, round2(amount)]));
  return {
    who: whoOf(item.id, side), name: member(side), country: file.jurisdiction, currency: open.currency, dayOfDeath: day, happened, disclaimer: t(`estate:disclaimer.${file.jurisdiction}`),
    files: everyoneIn(open.cases, t).map(({ who, name }) => ({ who, name })),
    tax: round2(totalTax(estimate)), wealth: wealth(), ...(file.partner ? { theirPart: wealth(side) } : {}),
    deaths: [deathInWords(seen, first), ...(second ? [deathInWords(seenBy(item, otherSide(side), open), second)] : [])],
    officialCalculator: spec.official(viewOf(file, side, day), first).url,
    file: fileInWords(seen),
    ...(withTasks || happened ? {
      afterDeath: spec.tasks(viewOf(file, side, day), first).map(task => {
        const { title, when, text: what, deadline } = taskWords(file, task, text);
        return { title, when, what, ...(deadline ? { by: task.by, late: deadline.passed } : {}), legalRef: task.legalRef, officialUrl: task.officialUrl };
      }),
    } : {}),
  };
}

export const estimateEstateTool: AIToolDefinition<{ who?: string; afterDeath?: boolean }, Words | EstateFailure> = {
  name: 'estimate_estate',
  texts: ESTATE_TEXTS,
  description:
    `Say what would be passed on if the user, their partner or a relative died: who receives what, the inheritance tax of each and how it is worked out, up to the death of the survivor for a couple. Also gives what the file holds (what is owned and owed, family, gifts, will) with the ids save_estate needs, what was left out, and files, the addresses of everyone who has one. For a death that happened, or with afterDeath, lists what to do and by when, with the official pages. Use it before save_estate and for any question about an inheritance. It is an estimate: always repeat the disclaimer. Read-only. ${PEOPLE_HELP} ${NO_PROFILE_HELP}`,
  parameters: {
    type: 'object',
    properties: {
      who: WHO_PARAM,
      afterDeath: { type: 'boolean', description: 'true: also list what to do after a death; it is always there once the death has happened' },
    },
  },
  execute: async ({ who, afterDeath }, context) => {
    const opened = await openFor(who, context);
    return isFailure(opened) ? opened : estimateInWords(opened.seen, opened.open, afterDeath);
  },
};

/** A way to pay less, in the words of the page. */
function savingInWords({ item, side, text }: SeenEstate, saving: EstateSaving): Words {
  const { title, text: explanation, badges, how, lose, rows } = savingWords(item, side, saving, text);
  return {
    title, level: text.t(`estate:aims.efforts.${saving.effort}.name`), explanation, ...(badges.length > 0 ? { effects: badges.map(badge => badge.text) } : {}),
    ...(saving.tax ? { saving: round2(saving.tax.saving), taxWithout: round2(saving.tax.before), taxAfter: round2(saving.tax.after) } : {}), ...(rows.length > 0 ? { figures: figuresOf(rows) } : {}),
    how, givesUp: lose, legalRef: saving.legalRef, officialUrl: saving.officialUrl,
  };
}

/** One kind of asset: what it adds to the tax, what becomes of it, the trap to avoid and what can be done. */
const kindInWords = ({ kind, name, value, tax, death, avoid, ways, legalRef, officialUrl }: KindWords): Words => ({
  kind, name, ...(value === undefined ? {} : { value: round2(value) }), ...(tax === undefined ? {} : { addsTax: round2(tax) }), atDeath: death, trap: avoid,
  ways: ways.map(({ title, effect }) => ({ title, ...(effect ? { effect } : {}) })), legalRef, officialUrl,
});

export const compareEstateSavingsTool: AIToolDefinition<{ who?: string; all?: boolean }, Words | EstateFailure> = {
  name: 'compare_estate_savings',
  texts: ESTATE_TEXTS,
  description:
    `Say how to pay less inheritance tax when the user, their partner or a relative dies. plan: the steps that fit what they said they are ready to do, each one worked out after the former ones, so that their savings add up; leftOut says why the rest is not in it. Without a plan, ask them the questions of aims (save_estate), never answer for them, record the answers, then come back. ways: each solution that fits the file, worked out alone, the most useful first; never add these up. Each one gives the tax it saves on every death, when it counts, how to do it, what it costs and takes away (a gift is final), with the law and the official page. nextDates: the days to come that change something for this file, such as a gift that can be made again without tax, an age limit or a law that starts, with what acting is worth and what a death costs before and after that day. byKind: for each kind of asset they own, the tax it adds, what becomes of it at the death, the trap to avoid and what can be done with it; never add these up either. all: true also explains every other solution the law allows, such as a property company or a trust, and the kinds of assets they do not own (otherKinds). Nothing is saved. These are possibilities to discuss with a notaire or a solicitor, not advice to act on. ${PEOPLE_HELP} ${NO_PROFILE_HELP}`,
  parameters: {
    type: 'object',
    properties: {
      who: WHO_PARAM,
      all: { type: 'boolean', description: 'true: also explain the solutions that do not fit the file, and the kinds of assets it does not hold' },
    },
  },
  execute: async ({ who, all }, context) => {
    const opened = await openFor(who, context);
    if (isFailure(opened)) return opened;
    const { open, seen } = opened;
    const { item, side, text } = seen;
    const { t, spec, member } = text;
    const found = savingsOf(spec, item.file, side);
    const { tax, savings, others, plan, note } = found;
    const happened = note === 'savings.past';
    const kinds = happened ? undefined : kindsWords(item, side, found, text);
    const inWords = (saving: EstateSaving): Words => savingInWords(seen, saving);
    const planned = plan && planWords(item, side, plan, text);
    return {
      who: whoOf(item.id, side), name: member(side), currency: open.currency, disclaimer: t(`estate:disclaimer.${item.file.jurisdiction}`), taxToday: round2(tax), note: t(`estate:${note}`),
      ...(item.file.aims ? { choices: aimsWords(item, text) } : {}),
      ...(plan && planned ? {
        plan: { taxWithout: round2(plan.without), taxAfter: round2(plan.then), effects: planned.badges.map(badge => badge.text), figures: figuresOf(planned.rows), steps: plan.steps.map(inWords), leftOut: planned.leftOut.map(({ key: _key, ...words }) => words) },
      } : {}),
      ways: (happened ? [...savings, ...others] : savings).map(inWords), ...(all && !happened ? { otherWays: others.map(inWords) } : {}),
      ...(kinds ? {
        nextDates: datesAhead(item, side, localDay(), text.person).map(date => reminderInWords(date, t, open.language, open.currency)),
        byKind: kinds.owned.map(kindInWords), ...(all ? { otherKinds: kinds.others.map(kindInWords) } : {}),
      } : {}),
      saved: false,
    };
  },
};

// ---- Changing ----

/** Why a change is refused, in the words of the page, with what would fit. */
function refused(error: EstateError | 'not_found', at: string | undefined, { item: { file }, side, text }: SeenEstate): EstateFailure {
  const { t, spec, day, person, member, assetName } = text;
  const { subdivision } = getJurisdiction(file.jurisdiction);
  const known = error === 'missing_person'
    ? [...file.people.map(({ id }) => ({ id, name: person(id) })), ...(file.partner ? [{ id: PARTNER, name: member(otherSide(side)) }] : [])]
    : error === 'missing_asset' ? file.assets.map(asset => ({ id: asset.id, name: assetName(asset) })) : undefined;
  return {
    success: false, error, ...(error === 'not_found' ? {} : { message: t(`estate:errors.${error}`) }), ...(at ? { at } : {}), ...(known ? { known } : {}),
    ...(error === 'invalid_choice' ? {
      choices: {
        unions: ESTATE_UNIONS, regimes: spec.regimes, relations: ESTATE_RELATIONS, assetKinds: spec.assetKinds, contractKinds: spec.contractKinds, efforts: ESTATE_EFFORTS, givings: ESTATE_GIVINGS,
        ...(subdivision?.kind === 'region' ? { regions: subdivision.options().map(({ id }) => id) } : {}), leftToPartner: file.partner ? spec.partnerChoices(viewOf(file, side, day)).map(({ id }) => id) : [],
      },
    } : {}),
  };
}

const ID: AIToolParameterProperty = { type: 'string', description: 'Id of a line of the file; leave out to add one' };
const REMOVE: AIToolParameterProperty = { type: 'boolean', description: 'true: take this line out of the file' };
const PERSON: AIToolParameterProperty = { type: 'string', description: 'Id or name of a person of the file; partner for the other one of the couple' };
const DATE_HELP = 'YYYY-MM-DD, empty to take it away';
const listOf = (description: string, properties: Record<string, AIToolParameterProperty>): AIToolParameterProperty => ({ type: 'array', description, items: { type: 'object', description: 'One line', properties: { id: ID, remove: REMOVE, ...properties } } });
const memberOf = (description: string): AIToolParameterProperty => ({
  type: 'object', description,
  properties: { name: { type: 'string', description: 'First name' }, birthDate: { type: 'string', description: DATE_HELP }, disabled: { type: 'boolean', description: 'A disability prevents them from working normally' } },
});

interface SaveEstateInput extends EstateEdits {
  who?: string;
  newRelative?: Relative;
  remove?: boolean;
}

export const saveEstateTool: AIToolDefinition<SaveEstateInput, { success: true; who: string; estimate: Words } | { success: true; removed: string } | EstateFailure> = {
  name: 'save_estate',
  texts: ESTATE_TEXTS,
  description:
    `Record or correct what someone would leave: what they own and owe, their family, the gifts they made, their will, and what they are ready to do to pay less. The user's own file already follows their accounts, loans and household: correct only what is missing or wrong, estimate_estate shows it. newRelative opens the file of a parent, a grandparent… with the user in their place in the family; what a relative owns is never counted in the user's wealth. Only what is given changes, and an empty text takes a fact away. In a list, an element without id is added, one with an id is corrected, remove takes it out, and naming the id of one left out brings it back. People and things go by their id, or by their name when only one has it, those of the same call included. gifts, legacies and leftToPartner are those of the person who dies. Answers with the new estimate. ${APPROVAL_HELP} ${PEOPLE_HELP} ${NO_PROFILE_HELP}`,
  requiresConfirmation: true,
  preview: estatePreview,
  parameters: {
    type: 'object',
    properties: {
      who: WHO_PARAM,
      newRelative: {
        type: 'object', description: 'Opens a new file, about a relative; who is then left out',
        properties: { name: { type: 'string', description: 'First name' }, tie: { type: 'string', enum: [...RELATIVE_TIES], description: 'What this person is to the user' }, birthDate: { type: 'string', description: 'YYYY-MM-DD' } },
        required: ['name', 'tie'],
      },
      remove: { type: 'boolean', description: "true: delete the file of that relative; for the household, erase every correction and go back to what the app knows. Nothing else is changed then" },
      day: { type: 'string', description: `Day of the death, when it is not today: one that happened, or one to come. ${DATE_HELP}` },
      region: { type: 'string', description: 'Part of the country whose law applies, when it has several: england, wales, northern_ireland, scotland' },
      union: { type: 'string', enum: [...ESTATE_UNIONS], description: 'Family situation; cohabiting: a couple without marriage or civil partnership' },
      regime: { type: 'string', enum: [...ESTATE_REGIMES], description: 'France, married: community (no contract), separation, or universal' },
      main: memberOf('The person the file is about'),
      partner: memberOf('Their spouse or partner'),
      leftToPartner: { type: 'string', enum: [...PARTNER_CHOICES], description: 'What the partner is left: one of leftToPartnerChoices of estimate_estate; the first one is what the law gives without a will' },
      unusedBands: {
        type: 'object', description: 'United Kingdom, widowed: part of each threshold the late spouse did not use, from 0 to 1 (1 when everything was left to the survivor)',
        properties: { threshold: { type: 'number', description: 'General threshold' }, home: { type: 'number', description: 'Home threshold' } },
      },
      people: listOf('Family, and anyone else who receives something. Add a child who died if they had children: these take their place', {
        name: { type: 'string', description: 'First name, or the name of the charity' },
        relation: { type: 'string', enum: [...ESTATE_RELATIONS], description: 'What this person is to the one the file is about' },
        of: { type: 'string', enum: ['main', 'partner', 'both'], description: 'For a couple: whose child, or whose relative' },
        parentId: { type: 'string', description: 'Id or name of their parent, for a grandchild, a great-grandchild, a nephew or a niece' },
        birthDate: { type: 'string', description: DATE_HELP },
        deceased: { type: 'boolean', description: 'Died already' },
        disabled: { type: 'boolean', description: 'A disability prevents them from working normally' },
        livesElsewhere: { type: 'boolean', description: 'A child who does not live in the main home' },
        spared: { type: 'boolean', description: 'France, brother or sister: lived with the person for the years the law asks, without a partner, and is old enough or disabled' },
      }),
      assets: listOf('What is owned, contracts apart', {
        label: { type: 'string', description: 'What it is called' },
        kind: { type: 'string', enum: [...ESTATE_ASSET_KINDS], description: 'home: main home; investments: shares and funds; tax_free: PEA in France, ISA in the United Kingdom; crypto: coins; business: a company or a share of one that the family runs; farmland: let on a long lease in France; woodland: woods, or shares of a forestry group; movables: furniture and belongings of an inventory; market_shares: United Kingdom, shares on AIM' },
        value: { type: 'number', description: "Whole value today, in the country's currency, without taking off the loan" },
        gain: { type: 'number', description: 'Shares, funds, coins and, in the United Kingdom, a property to let: part of the value that is a gain since they were bought, 0 when there is none. It says which tax on gains a gift or a death avoids, or brings' },
        committed: { type: 'boolean', description: 'France, only once the family has agreed to it: a Dutreil pact for a business, a long lease for farmland, sustainable management for woodland' },
        owner: { type: 'string', enum: ['main', 'partner', 'both'], description: "For a couple: whose it is, when the marriage contract would say otherwise (inherited, or owned before the wedding)" },
      }),
      debts: listOf('What is left to pay', {
        label: { type: 'string', description: 'What it is called' },
        amount: { type: 'number', description: 'Left to pay today' },
        owner: { type: 'string', enum: ['main', 'partner', 'both'], description: 'For a couple: whose debt' },
        insured: { type: 'boolean', description: 'An insurance repays all of it on the death' },
        assetId: { type: 'string', description: 'Id or name of what it paid for' },
      }),
      contracts: listOf('Life insurance and pensions, paid straight to the people they name', {
        label: { type: 'string', description: 'What it is called' },
        kind: { type: 'string', enum: [...ESTATE_CONTRACT_KINDS], description: 'pension: PER insurance in France; pension_account: PER held as a securities account in France' },
        value: { type: 'number', description: 'Value today' },
        holder: { type: 'string', enum: ['main', 'partner'], description: 'For a couple: who holds it' },
        contributions: { type: 'number', description: 'Everything paid in' },
        lateContributions: { type: 'number', description: 'France: part of it paid in after the age where the rules change (70)' },
        split: { type: 'boolean', description: 'France: the clause gives the spouse the use of the money, and the children the rest' },
        beneficiaries: {
          type: 'array', description: 'Who receives it; empty: the spouse, otherwise the children',
          items: { type: 'object', description: 'One person', properties: { personId: PERSON, share: { type: 'number', description: 'From 0 to 1; they add up to 1' } }, required: ['personId', 'share'] },
        },
      }),
      gifts: listOf('Gifts the person who dies made already', {
        personId: { type: 'string', description: 'Id or name of who received it' },
        date: { type: 'string', description: 'YYYY-MM-DD' },
        amount: { type: 'number', description: 'Amount or value given' },
        familyCash: { type: 'boolean', description: 'France: family gift of money, declared as exempt' },
        extra: { type: 'boolean', description: 'France: given on top of their share, not as an advance' },
      }),
      legacies: listOf('What the will leaves to someone: a thing, a sum, or a part of the estate, only one of them', {
        personId: PERSON,
        assetId: { type: 'string', description: 'Id or name of something owned' },
        amount: { type: 'number', description: 'A sum of money' },
        share: { type: 'number', description: 'A part of the estate, from 0 to 1' },
      }),
      aims: {
        type: 'object', description: 'What they are ready to do to pay less, in their own answers: compare_estate_savings builds a plan from effort and giving',
        properties: {
          effort: { type: 'string', enum: [...ESTATE_EFFORTS], description: 'alone: an evening, almost free; professional: one or two meetings, some fees; structure: a company or another marriage contract, months and thousands to pay' },
          giving: { type: 'string', enum: [...ESTATE_GIVINGS], description: 'What they accept to give now: nothing, a property whose use they keep, or money and property for good' },
          keep: { type: 'number', description: 'Savings they keep aside whatever happens; a plan needs it with giving for_good' },
          first: { type: 'string', enum: [...ESTATE_PRIORITIES], description: 'For a couple: the least tax on both deaths (by default), or what the partner is left' },
        },
      },
    },
  },
  execute: async ({ who, newRelative, remove, ...edits }, context) => {
    const opened = await openFor(newRelative ? undefined : who, context);
    if (isFailure(opened)) return opened;
    const { open } = opened;
    if (newRelative && !RELATIVE_TIES.some(tie => tie === newRelative.tie)) return { success: false, error: 'invalid_choice', message: open.t('estate:errors.invalid_choice'), supported: [...RELATIVE_TIES] };
    const seen = newRelative ? seenBy(estateService.draft(open.place, { ...newRelative, name: newRelative.name ?? '' }), 'main', open) : opened.seen;
    const { item, side } = seen;
    if (remove && !newRelative) {
      await estateService.remove(item.id, open.place.jurisdiction);
      return { success: true, removed: whoOf(item.id, 'main') };
    }
    const edited = editEstate(item, side, edits);
    if (!edited.success) return refused(edited.error, edited.at, seen);
    const saved = await estateService.save({ ...item, file: edited.file });
    if (!saved.success) return refused(saved.error, saved.at, seen);
    const cases: EstateCase[] = newRelative ? [...open.cases, saved.saved] : open.cases.map(one => (one.id === item.id ? saved.saved : one));
    const after = { ...open, cases };
    return { success: true, who: whoOf(item.id, side), estimate: estimateInWords(seenBy(saved.saved, side, after), after) };
  },
};
