/**
 * Preparing the return of a year (Epic E58 — TGLA-385), for the in-app assistant and MCP clients. They read and fill the
 * same return as the page « Prepare my return », in the words of the page, and compute nothing of their own. Everything
 * that changes something waits for the user's approval, and nothing is ever filed.
 */
import i18n from 'i18next';
import type { FiscalProfile } from '../../../types/types.backend';
import type { AIExecutionContext, AIToolDefinition, AIToolParameterProperty } from '../types';
import { accountManagementService, type ManagementResult } from '../../accountManagementService';
import { CONFIRMED_STEPS, declarationService, type ConfirmedStep, type PreparedDeclaration } from '../../tax/declaration/declarationService';
import type { DeclarationField } from '../../tax/declaration/declaration';
import { groupLevers } from '../../tax/engine/levers';
import type { CalcStep } from '../../tax/engine/report';
import { reportText, type ReportText, type ReportTranslate } from '../../tax/export/reportText';
import {
  CHILD_PARENTS,
  consistentYear,
  DEPENDANT_CARES,
  emptyHouseholdYear,
  hasPartner,
  HOUSEHOLD_STATUSES,
  isPaidFor,
  isPartnerId,
  PARTNER_ID,
  partnerIdOf,
  RETURN_CLAIMS,
  SCHOOLING_LEVELS,
  SELF_ID,
  withPartner,
  type ChildParents,
  type DependantCare,
  type DependantYear,
  type HouseholdMember,
  type HouseholdStatus,
  type HouseholdYear,
  type HouseholdYearView,
  type ReturnClaim,
  type SchoolingLevel,
  type UnionStatus,
} from '../../tax/household/household';
import { householdService } from '../../tax/household/householdService';
import { personName } from '../../tax/household/personName';
import { getJurisdiction, type JurisdictionId } from '../../tax/jurisdictions';
import type { ReturnId } from '../../tax/jurisdictions/types';
import { RENTAL_FIELDS, RENTAL_KINDS, type RentalAmounts, type RentalField, type RentalKind } from '../../tax/rental/rentalYear';
import { rentalYearService } from '../../tax/rental/rentalYearService';
import { taxOptimizationService } from '../../tax/taxOptimizationService';
import { taxReportService } from '../../tax/taxReportService';
import { windfallService } from '../../tax/windfall/windfallService';
import { declarationPreview } from './declarationPreview';
import { PROFILE_MISSING, TAX_YEAR_HELP, translator, userFiscalProfile, type ToolFailure } from './fiscalTools';
import { windfallInWords } from './windfallWords';

const TAX_YEAR_PARAM = { type: 'string', description: `${TAX_YEAR_HELP}. Defaults to the last complete year, the one to declare.` } as const;
const RETURN_IDS: readonly ReturnId[] = ['own', 'partner', 'before', 'after'];
const RETURN_PARAM: AIToolParameterProperty = {
  type: 'string', enum: [...RETURN_IDS],
  description: "Which return, when the year has two (returns of get_declaration_progress): own and partner for a couple who files apart, before and after the death of a spouse in France. The first one by default",
};
export const NO_PROFILE_HELP = 'Fails with profile_missing when the user has not chosen a tax country: ask which one, then use set_tax_jurisdiction.';
export const APPROVAL_HELP = 'Requires explicit human confirmation. Never guess: ask the user, or read a document they gave.';

export interface TargetYear {
  jurisdiction: JurisdictionId;
  taxYear: string;
  profile: FiscalProfile;
}

/** The year asked for in the user's country, or why there is none. */
export async function targetYear(taxYear: string | undefined): Promise<TargetYear | ToolFailure> {
  const profile = await userFiscalProfile();
  const resolved = taxReportService.resolveProfile(profile);
  if (!resolved || !profile) return PROFILE_MISSING;
  const supportedYears = taxReportService.supportedTaxYears(profile);
  const year = taxYear || taxReportService.defaultTaxYear(profile) || '';
  return supportedYears.includes(year) ? { jurisdiction: resolved.jurisdiction, taxYear: year, profile } : { success: false, error: 'unknown_tax_year', supportedYears };
}

export const isFailure = (value: object): value is ToolFailure => 'success' in value && value.success === false;

/** The return asked for, or which ones the year has. */
async function loadReturn({ taxYear, profile }: TargetYear, returnId: ReturnId | undefined): Promise<PreparedDeclaration | ToolFailure> {
  const prepared = await declarationService.load(taxYear, profile, returnId);
  return returnId && prepared.returnId !== returnId ? { success: false, error: 'unknown_return', supported: prepared.returns.map(({ id }) => id) } : prepared;
}

/** The words of the page for one language: persons, boxes, sentences. */
function wordsOf(prepared: PreparedDeclaration, context?: AIExecutionContext): { t: ReportTranslate; text: ReportText; person: (id: string) => string; label: (field: Pick<DeclarationField, 'labelKey'>) => string; exists: (key: string) => boolean } {
  const { t, language } = translator(context);
  const text = reportText(t, language, prepared.declaration.currency, { wholeAmounts: true });
  const members = householdService.members();
  const person = (id: string): string => personName(id, members, t);
  return { t, text, person, label: ({ labelKey }) => t(labelKey), exists: key => i18n.exists(key, { lng: language }) };
}

/** Everyone the household knows, the user excepted. */
const peopleOf = (): Array<{ id: string; relation: string; name: string; birthDate?: string }> =>
  householdService.members().map(({ id, relation, name, birthDate }) => ({ id, relation, name, ...(birthDate ? { birthDate } : {}) }));

const holderIds = (): string[] => {
  const holders = householdService.holders().map(({ id }) => id);
  return holders.length > 0 ? holders : [SELF_ID];
};

const unknownHolder = (): ToolFailure & { known: string[] } => ({ success: false, error: 'unknown_person', known: holderIds() });

// ---- Reading ----

export const getDeclarationProgressTool: AIToolDefinition<{ taxYear?: string; returnId?: ReturnId; search?: string }, Record<string, unknown> | ToolFailure> = {
  name: 'get_declaration_progress',
  description:
    `Say how far the user is in preparing the tax return of a year: whether they must file, the household and its shares, every amount with its box and where it comes from (manual, document, app, estimate), the documents expected and received, the let properties, the money received once (gifts, estates, winnings) and the transfers nothing explains yet, the points to check, and which steps are confirmed. When the year has two returns, returns lists them and returnId reads one. Call it before any set_ tool of the return: it gives the concepts of the boxes, the ids of the people and those of the let properties. search also lists the boxes still empty whose wording or number matches, to fill one with set_declaration_amount. Read-only: the app never files a return. ${NO_PROFILE_HELP}`,
  parameters: {
    type: 'object',
    properties: {
      taxYear: TAX_YEAR_PARAM,
      returnId: RETURN_PARAM,
      search: { type: 'string', description: 'Words or box number of an empty box to look for, for example "donation" or "7UF"' },
    },
  },
  execute: async ({ taxYear, returnId, search }, context) => {
    const target = await targetYear(taxYear);
    if (isFailure(target)) return target;
    const prepared = await loadReturn(target, returnId);
    if (isFailure(prepared)) return prepared;
    const { declaration, progress } = prepared;
    const { t, text, person, label } = wordsOf(prepared, context);
    const { carriedFrom, dependants, ...facts } = householdService.yearOf(target.jurisdiction, target.taxYear) ?? ({ dependants: [] } as Partial<HouseholdYearView>);
    const used = new Set(declaration.amounts.map(({ concept }) => concept));
    const wanted = search?.trim().toLowerCase();
    const toExplain = await windfallService.unexplained(target.jurisdiction, target.taxYear);
    return {
      success: true,
      jurisdiction: target.jurisdiction,
      taxYear: target.taxYear,
      currency: declaration.currency,
      returnId: prepared.returnId,
      ...(prepared.returns.length > 1 ? { returns: prepared.returns.map(({ id, name, state }) => ({ returnId: id, title: t(`tax:prepare.returns.${id}`, { name: name || person(PARTNER_ID) }), ...(name ? { name } : {}), state })) } : {}),
      state: progress.state,
      confirmed: progress.confirmed,
      ...(progress.completedAt ? { completedAt: progress.completedAt } : {}),
      steps: progress.steps.map(({ id, status }) => ({ step: id, title: t(`tax:prepare.steps.${id}`), status })),
      duty: { status: declaration.duty.status, title: t(`tax:prepare.duty.${declaration.duty.status}.title`), explanation: t(`tax:prepare.duty.${declaration.duty.status}.text`) },
      household: {
        known: facts.status !== undefined,
        shares: declaration.shares,
        people: peopleOf(),
        ...facts,
        dependants: dependants ?? [],
        ...(carriedFrom ? { carriedFromYear: carriedFrom } : {}),
      },
      amounts: declaration.amounts.map(item => ({
        concept: item.concept,
        form: item.formId,
        box: item.boxId,
        label: label(item),
        amount: item.amount,
        source: item.source,
        ...(item.memberId ? { person: person(item.memberId) } : {}),
        ...(item.app !== undefined ? { appSays: item.app } : {}),
        ...(item.statement !== undefined ? { documentsSay: item.statement } : {}),
        ...(item.prefilled !== undefined ? { prefilledReturnSays: item.prefilled } : {}),
        ...(item.documents ? { documents: item.documents } : {}),
        ...(item.derived ? { correctWith: 'set_rental_year' } : {}),
      })),
      ...(wanted ? {
        emptyBoxes: declaration.fields
          .filter(field => !used.has(field.concept) && `${field.boxId} ${label(field)}`.toLowerCase().includes(wanted))
          .map(field => ({ concept: field.concept, form: field.formId, box: field.boxId, label: label(field), ...(field.memberId ? { person: person(field.memberId) } : {}) })),
      } : {}),
      rentals: rentalYearService.ofYear(target.jurisdiction, target.taxYear).map(({ id, name, kind, holderId, amounts }) => ({ id, name, kind, holderId: holderId ?? SELF_ID, amounts })),
      moneyReceivedOnce: windfallService.ofYear(target.jurisdiction, target.taxYear, prepared.scope.members, prepared.scope.period).map(view => windfallInWords(view, t, text)),
      ...(toExplain.length > 0 ? { moneyToExplain: toExplain.map(({ id, date, amount, label: wording }) => ({ operationId: id, date, amount, label: wording })) } : {}),
      documents: declaration.documents.map(({ kind, name, taxYear: about, received }) => ({ kind, title: t(`tax:documents.kinds.${kind}`), ...(name ? { from: name } : {}), ...(about ? { taxYear: about } : {}), received })),
      pointsToCheck: declaration.checks.filter(({ key }) => key !== 'reportAnomalies').map(({ key, tone, params, memberId, step }) => ({
        tone,
        explanation: t(`tax:prepare.checks.${key}`, { ...text.params(params), ...(typeof params?.count === 'number' ? { count: params.count } : {}), ...(memberId ? { name: person(memberId) } : {}) }),
        ...(step ? { settledInStep: step } : {}),
      })),
      reportAnomalies: prepared.report.anomalies.length,
      disclaimer: t('tax:prepare.disclaimer'),
    };
  },
};

/** « Less €0 of charges » helps nobody. */
const saysSomething = ({ params = {} }: CalcStep): boolean => Object.keys(params).length === 0 || Object.values(params).some(value => value !== 0);

export const getBestDeclarationTool: AIToolDefinition<{ taxYear?: string; returnId?: ReturnId }, Record<string, unknown> | ToolFailure> = {
  name: 'get_best_declaration',
  description:
    `Give the cheapest legal way to file the return of a year: every choice the law leaves (flat tax or income tax scale, actual or flat costs, rental scheme, alone or with the parents, one return or two…), what the whole return costs with each option, the option kept and what it saves; then the tax worked out line by line, what is already paid and what is left, and the legal ways to pay less that concern the user. A choice marked advisory depends on someone else: explain it, never decide it. When complete is false the income of the year is unknown: no tax is announced, ask for the income. An estimate, not tax advice. Read-only. ${NO_PROFILE_HELP}`,
  parameters: { type: 'object', properties: { taxYear: TAX_YEAR_PARAM, returnId: RETURN_PARAM } },
  execute: async ({ taxYear, returnId }, context) => {
    const target = await targetYear(taxYear);
    if (isFailure(target)) return target;
    const prepared = await loadReturn(target, returnId);
    if (isFailure(prepared)) return prepared;
    const optimization = await taxOptimizationService.getLevers(target.taxYear, target.profile, prepared.scope);
    const { declaration } = prepared;
    const { t, text, person, exists } = wordsOf(prepared, context);
    const { tax } = declaration;
    return {
      success: true,
      jurisdiction: target.jurisdiction,
      taxYear: target.taxYear,
      currency: declaration.currency,
      returnId: prepared.returnId,
      complete: declaration.complete,
      saving: declaration.saving,
      choices: declaration.choices.map(choice => {
        const base = `tax:prepare.choices.${choice.id.split(':')[0]}`;
        const values = { ...text.params(choice.params), name: person(choice.memberId ?? SELF_ID) };
        return {
          choice: choice.id,
          title: t(`${base}.title`, values),
          explanation: t(`${base}.text`, values),
          options: choice.options.map(({ value, total, claims }) => ({
            option: value,
            label: t(`${base}.options.${value}`, values),
            ...(total !== undefined ? { total } : {}),
            ...(claims ? { childrenCountedOn: claims.map(({ memberId, claim }) => t(`tax:prepare.choices.claimed.${claim}`, { name: person(memberId) })) } : {}),
          })),
          chosen: choice.chosen,
          ...(choice.best !== undefined ? { cheapest: choice.best, saving: choice.saving } : {}),
          ...(choice.advisory ? { advisory: true } : {}),
          ...(choice.settledIn ? { settledInStep: choice.settledIn } : {}),
          ...(exists(`${base}.warning`) ? { warning: t(`${base}.warning`, values) } : {}),
          ...(choice.legalRef ? { legalRef: choice.legalRef } : {}),
          ...(choice.officialUrl ? { officialUrl: choice.officialUrl } : {}),
        };
      }),
      ...(declaration.complete ? {
        tax: {
          calculation: tax.lines.map(({ key, amount, steps }) => ({ label: t(`tax:prepare.tax.${key}`), amount, ...(steps.some(saysSomething) ? { explanation: steps.filter(saysSomething).map(text.step) } : {}) })),
          total: tax.total,
          alreadyPaid: tax.alreadyPaid.map(({ key, amount }) => ({ label: t(`tax:prepare.tax.${key}`), amount })),
          /** To pay when positive, refunded when negative */
          balance: tax.balance,
          marginalRate: tax.marginalRate,
          ...(tax.referenceIncome !== undefined ? { referenceIncome: tax.referenceIncome } : {}),
          ...(tax.paymentsOnAccount !== undefined ? { paymentsOnAccount: tax.paymentsOnAccount } : {}),
        },
      } : {}),
      waysToPayLess: groupLevers(optimization.levers, optimization.holdings).personal.map(lever => {
        const base = `tax:levers.${lever.id}`;
        const values = text.params(lever.params);
        return {
          title: t(`${base}.title`, values),
          explanation: t(`${base}.text`, values),
          ...(exists(`${base}.detail`) ? { forYou: t(`${base}.detail`, values) } : {}),
          how: t(`${base}.how`, values).split('\n').filter(Boolean),
          ...(lever.saving !== undefined ? { saving: lever.saving } : {}),
          ...(lever.legalRef ? { legalRef: lever.legalRef } : {}),
          ...(lever.officialUrl ? { officialUrl: lever.officialUrl } : {}),
        };
      }),
      disclaimer: t('tax:prepare.disclaimer'),
    };
  },
};

// ---- The household ----

interface PersonInput {
  id?: string;
  relation?: 'child' | 'other';
  name?: string;
  birthDate?: string;
  care?: DependantCare;
  studying?: boolean;
  disabled?: boolean;
  schooling?: SchoolingLevel;
  supportPaid?: number;
  supportsFamily?: boolean;
  livesWithUs?: boolean;
  familySize?: number;
  childOf?: ChildParents;
  claimedBy?: ReturnClaim;
}

interface HouseholdToolInput {
  taxYear?: string;
  status?: HouseholdStatus;
  unionDate?: string;
  separationDate?: string;
  deathDate?: string;
  lastUnion?: UnionStatus;
  cohabiting?: boolean;
  partnerStatus?: Exclude<HouseholdStatus, UnionStatus>;
  separateReturns?: boolean;
  birthDate?: string;
  studying?: boolean;
  livesAlone?: boolean;
  raisedChildAlone?: boolean;
  disabled?: boolean;
  filing?: 'own' | 'attached';
  parents?: { taxableIncome: number; shares: number; couple?: boolean };
  partner?: { id?: string; someoneNew?: boolean; name?: string; birthDate?: string; disabled?: boolean; studying?: boolean };
  people?: PersonInput[];
  notDependants?: string[];
}

type HouseholdToolResult = { success: true; taxYear: string; shares: number | null; returns: ReturnId[]; people: ReturnType<typeof peopleOf> } | (ToolFailure & { allowed?: DependantCare[] });

/** Only what was given: a fact left out keeps its value, false or an empty text removes it. */
const given = <T extends object>(facts: T): Partial<T> => Object.fromEntries(Object.entries(facts).filter(([, value]) => value !== undefined)) as Partial<T>;
const compact = <T extends object>(facts: T): T => Object.fromEntries(Object.entries(facts).filter(([, value]) => value !== undefined && value !== false && value !== '')) as T;

export const setHouseholdTool: AIToolDefinition<HouseholdToolInput, HouseholdToolResult> = {
  name: 'set_household',
  description:
    `Fill the user's household for a tax year: their own situation (birth date, studies, living alone, disability, attached to their parents' return or not), the partner, whether married, in a civil partnership or living together unmarried (cohabiting), a separation or a death within the year, the children and the other people they support. The shares, the student exemption and the choices of the return follow from it. Only the facts given change; false, or an empty text, removes one. people adds someone, or changes the person whose id is given (ids come from get_declaration_progress); notDependants takes people out of this year's return without forgetting them. care: full (in the user's charge), shared (shared custody), attached (adult child on the user's return), attached_family (with a partner or children of their own), supported (adult who files alone and receives support), other_parent (child living with their other parent). Two unmarried people, a separation or a death mean two returns, or one each: returns says which ones the app prepares. A new partner after another one is added with partner.someoneNew: never rename the former one. parents, optional, lets the app compare filing alone with being on the parents' return. ${APPROVAL_HELP} ${NO_PROFILE_HELP}`,
  requiresConfirmation: true,
  preview: declarationPreview,
  parameters: {
    type: 'object',
    properties: {
      taxYear: TAX_YEAR_PARAM,
      status: { type: 'string', enum: [...HOUSEHOLD_STATUSES], description: "Legal status at the end of the year. Living together unmarried is not one: keep the user's own status and set cohabiting" },
      unionDate: { type: 'string', description: 'Date of the marriage or civil partnership when it took place in the year, YYYY-MM-DD' },
      separationDate: { type: 'string', description: 'Date of the separation or divorce when it took place in the year, YYYY-MM-DD; with status divorced' },
      deathDate: { type: 'string', description: 'Date the partner died when it was in the year, YYYY-MM-DD; with status widowed' },
      lastUnion: { type: 'string', enum: ['married', 'civil_partnership'], description: 'The union that death ended' },
      cohabiting: { type: 'boolean', description: 'Lives as a couple without a marriage or a civil partnership' },
      partnerStatus: { type: 'string', enum: ['single', 'divorced', 'widowed'], description: 'With cohabiting: legal status of the partner' },
      separateReturns: { type: 'boolean', description: 'Year of the union: two returns instead of one (France)' },
      birthDate: { type: 'string', description: "The user's birth date, YYYY-MM-DD" },
      studying: { type: 'boolean', description: 'The user was a student on 1 January or 31 December of the year' },
      livesAlone: { type: 'boolean', description: 'No partner at home on 1 January of the year' },
      raisedChildAlone: { type: 'boolean', description: 'Raised a child alone for at least five years (France, box L)' },
      disabled: { type: 'boolean', description: 'The user holds a disability card, or an equivalent pension' },
      filing: { type: 'string', enum: ['own', 'attached'], description: "own: files a return; attached: on their parents' return" },
      parents: {
        type: 'object',
        description: "What the user knows of their parents' return",
        properties: {
          taxableIncome: { type: 'number', description: "The parents' taxable income" },
          shares: { type: 'number', description: "The parents' number of shares, without the user" },
          couple: { type: 'boolean', description: 'The parents file together' },
        },
        required: ['taxableIncome', 'shares'],
      },
      partner: {
        type: 'object',
        description: 'The spouse, civil partner or person the user lives with; only when the year has one',
        properties: {
          id: { type: 'string', description: 'Id of a partner already known, to take them for this year' },
          someoneNew: { type: 'boolean', description: 'true: a different person from the partner of earlier years' },
          name: { type: 'string', description: 'First name' },
          birthDate: { type: 'string', description: 'YYYY-MM-DD' },
          disabled: { type: 'boolean', description: 'Holds a disability card, or an equivalent pension' },
          studying: { type: 'boolean', description: 'A student on 1 January or 31 December of the year' },
        },
      },
      people: {
        type: 'array',
        description: 'Children and other people to add, or to change when an id is given',
        items: {
          type: 'object',
          description: 'One person',
          properties: {
            id: { type: 'string', description: 'Id of someone already known; leave out to add someone' },
            relation: { type: 'string', enum: ['child', 'other'], description: 'child, or another person living with the user' },
            name: { type: 'string', description: 'First name' },
            birthDate: { type: 'string', description: 'YYYY-MM-DD' },
            care: { type: 'string', enum: [...DEPENDANT_CARES], description: 'How they count in the return' },
            studying: { type: 'boolean', description: 'A student that year' },
            disabled: { type: 'boolean', description: 'Holds a disability card' },
            schooling: { type: 'string', enum: [...SCHOOLING_LEVELS], description: 'Level on 31 December (France, tax reduction)' },
            supportPaid: { type: 'number', description: "Support paid over the year to an adult who files alone, or to a child's other parent" },
            supportsFamily: { type: 'boolean', description: 'That adult is married or has children, and the user alone supports them' },
            livesWithUs: { type: 'boolean', description: "That adult lives in the user's home" },
            familySize: { type: 'number', description: 'Attached with a family: number of people, themselves included' },
            childOf: { type: 'string', enum: [...CHILD_PARENTS], description: "Whose child, when the couple files two returns: both, self (the user's, by default) or partner" },
            claimedBy: { type: 'string', enum: [...RETURN_CLAIMS], description: 'Which of the two returns counts the child: self, partner, or shared between both' },
          },
        },
      },
      notDependants: { type: 'array', description: 'Ids of the people no longer on the return this year', items: { type: 'string', description: 'Person id' } },
    },
  },
  execute: async ({ taxYear, partner, people = [], notDependants = [], parents, ...facts }) => {
    const target = await targetYear(taxYear);
    if (isFailure(target)) return target;
    const { household: spec } = getJurisdiction(target.jurisdiction);
    const { carriedFrom: _carriedFrom, ...current } = (householdService.yearOf(target.jurisdiction, target.taxYear) ?? emptyHouseholdYear()) as HouseholdYearView;
    let members = householdService.members();
    const isSomeone = (id: string): boolean => members.some(member => member.id === id);
    if ([...people.flatMap(({ id }) => id ?? []), ...notDependants].some(id => isPartnerId(id) || !isSomeone(id))) return { success: false, error: 'unknown_person' };
    if (partner?.id !== undefined && !(isPartnerId(partner.id) && isSomeone(partner.id))) return { success: false, error: 'unknown_person' };

    const { filing, ...answers } = facts;
    let year: HouseholdYear = consistentYear({ ...current, ...given({ ...answers, filing }) });
    if (partner && !hasPartner(year)) return { success: false, error: 'partner_without_couple' };
    if (hasPartner(year)) {
      const wanted = partner?.id ?? (partner?.someoneNew && members.some(({ id }) => isPartnerId(id)) ? householdService.newPartnerId() : partnerIdOf(year));
      if (wanted !== partnerIdOf(year)) year = withPartner(year, wanted);
      const known = members.find(({ id }) => id === wanted) ?? { id: wanted, relation: 'partner' as const, name: '' };
      const next = { ...known, ...given({ name: partner?.name, birthDate: partner?.birthDate }) };
      members = [next, ...members.filter(({ id }) => id !== wanted)];
      year = { ...year, ...given({ partnerDisabled: partner?.disabled, partnerStudying: partner?.studying }) };
    }

    let dependants = year.dependants.filter(({ memberId }) => !notDependants.includes(memberId));
    for (const { id, relation, name, birthDate: born, ...situation } of people) {
      const known = members.find(member => member.id === id);
      const member: HouseholdMember = { ...(known ?? { id: householdService.newMemberId(), relation: relation ?? 'child', name: '' }), ...given({ relation, name, birthDate: born }) };
      members = known ? members.map(item => (item.id === member.id ? member : item)) : [...members, member];
      const before = dependants.find(({ memberId }) => memberId === member.id);
      const cared = { ...before, ...given(situation) };
      const allowed = spec.cares(member, { studying: Boolean(cared.studying), disabled: Boolean(cared.disabled) }, target.taxYear);
      if (situation.care && !allowed.includes(situation.care)) return { success: false, error: 'care_not_allowed', allowed };
      const care = cared.care && allowed.includes(cared.care) ? cared.care : allowed[0];
      if (!care) return { success: false, error: 'care_not_allowed', allowed };
      const { supportPaid, supportsFamily, livesWithUs, familySize, ...rest } = cared;
      const next = compact<DependantYear>({ ...rest, memberId: member.id, care, ...(isPaidFor(care) ? { supportPaid } : {}), ...(care === 'supported' ? { supportsFamily, livesWithUs } : {}), ...(care === 'attached_family' ? { familySize } : {}) });
      dependants = before ? dependants.map(item => (item.memberId === member.id ? next : item)) : [...dependants, next];
    }

    if (year.filing === 'attached' && !(spec.questions.includes('filing') && spec.attachable(members, year, target.taxYear))) {
      if (filing === 'attached') return { success: false, error: 'attachment_not_allowed' };
      year = { ...year, filing: 'own' };
    }
    const saved = await householdService.save(target.jurisdiction, target.taxYear, {
      members: members.map(member => ({ ...compact(member), name: member.name })),
      year: {
        ...compact(year),
        dependants,
        ...(parents ? { parents: { taxableIncome: Number(parents.taxableIncome), shares: Number(parents.shares), couple: Boolean(parents.couple) } } : {}),
      },
    });
    if (!saved.success) return { success: false, error: saved.error };
    const now = householdService.yearOf(target.jurisdiction, target.taxYear);
    const everyone = householdService.members();
    return {
      success: true,
      taxYear: target.taxYear,
      shares: now ? spec.shares(everyone, now) : null,
      returns: now ? spec.returns(everyone, now, target.taxYear).map(({ id }) => id) : [],
      people: peopleOf(),
    };
  },
};

export const setAccountHolderTool: AIToolDefinition<{ accountId: string; holderId: string }, ManagementResult | (ToolFailure & { known: string[] })> = {
  name: 'set_account_holder',
  description:
    `Say who an account belongs to: self (the user), partner, joint (both partners), or the id of someone of the household from get_declaration_progress. The return only counts the accounts of the people on it, and half of a joint account when the partners file apart. ${APPROVAL_HELP} Use list_institutions to find the account id, and set_household first when the person is not known yet.`,
  requiresConfirmation: true,
  preview: declarationPreview,
  parameters: {
    type: 'object',
    properties: {
      accountId: { type: 'string', description: 'Account id from list_institutions' },
      holderId: { type: 'string', description: 'self, partner, joint, or the id of a person of the household' },
    },
    required: ['accountId', 'holderId'],
  },
  execute: async ({ accountId, holderId }) => (holderIds().includes(holderId) ? accountManagementService.setAccountDetails(accountId, { holderId }) : unknownHolder()),
};

// ---- Rents, amounts, choices ----

const RENTAL_FIELD_HELP: Record<RentalField, string> = {
  rents: 'Rents received over the year, charges paid by the tenant left out',
  management: 'Fees of the letting agent',
  insurance: 'Insurance of the property and unpaid rent insurance',
  repairs: 'Repairs, upkeep and improvement works',
  energyWorks: 'Part of the works that improves the energy rating',
  propertyTax: 'Property tax, without the waste collection charged to the tenant',
  condominium: 'Provisions paid to the building manager',
  otherCosts: 'Other deductible costs',
  loanInterest: 'Loan interest of the year',
  loanInsurance: 'Loan insurance of the year',
  earlierLosses: 'Losses of earlier years still to use',
  propertyPrice: 'Price of the property without the land, for its depreciation',
};

export const setRentalYearTool: AIToolDefinition<
  { taxYear?: string; id?: string; name?: string; kind?: RentalKind; holderId?: string; propertyId?: string; amounts?: Partial<Record<RentalField, number>> },
  { success: true; id: string; name: string; taxYear: string; amounts: RentalAmounts } | (ToolFailure & { known?: string[] })
> = {
  name: 'set_rental_year',
  description:
    `Record what a let property brought in and cost over a tax year, for the user's share: from the letting agent's yearly statement, the loan's interest certificate, bank operations (list_cashflow_transactions) or the user's own figures. The app then works out the boxes and compares the schemes. With an id from get_declaration_progress only the facts and figures given change; without one a property is added, with its name and kind. kind in France: unfurnished, longTerm (furnished, lived in all year), touristClassified, touristUnclassified; in the United Kingdom: let, lodger (a room in the user's home). ${APPROVAL_HELP} ${NO_PROFILE_HELP}`,
  requiresConfirmation: true,
  preview: declarationPreview,
  parameters: {
    type: 'object',
    properties: {
      taxYear: TAX_YEAR_PARAM,
      id: { type: 'string', description: 'Id of a property already recorded for the year; leave out to add one' },
      name: { type: 'string', description: 'Name of the property' },
      kind: { type: 'string', enum: [...RENTAL_KINDS], description: 'How it is let' },
      holderId: { type: 'string', description: 'Who owns it: self by default, partner, joint, or the id of a person of the household' },
      propertyId: { type: 'string', description: 'Id of the property in the portfolio, from list_instruments, optional' },
      amounts: {
        type: 'object',
        description: "Yearly figures in the country's currency, for the user's share",
        properties: Object.fromEntries(RENTAL_FIELDS.map(field => [field, { type: 'number', description: RENTAL_FIELD_HELP[field] }])),
      },
    },
  },
  execute: async ({ taxYear, id, name, kind, holderId, propertyId, amounts = {} }) => {
    const target = await targetYear(taxYear);
    if (isFailure(target)) return target;
    const current = id ? rentalYearService.ofYear(target.jurisdiction, target.taxYear).find(rental => rental.id === id) : undefined;
    if (id && !current) return { success: false, error: 'not_found' };
    if (holderId !== undefined && !holderIds().includes(holderId)) return unknownHolder();
    const holder = holderId ?? current?.holderId;
    const { holderId: _holderId, ...kept } = current ?? { amounts: {}, name: '', kind: undefined };
    const changed = Object.keys(amounts) as RentalField[];
    const origins = { ...current?.origins, ...Object.fromEntries(changed.map(field => [field, 'manual' as const])) };
    const saved = await rentalYearService.save({
      ...kept,
      jurisdiction: target.jurisdiction,
      taxYear: target.taxYear,
      name: name ?? kept.name,
      kind: (kind ?? kept.kind) as RentalKind,
      amounts: { ...kept.amounts, ...Object.fromEntries(changed.map(field => [field, Number(amounts[field])])) },
      origins,
      ...(propertyId ? { instrumentId: propertyId } : {}),
      ...(holder && holder !== SELF_ID ? { holderId: holder } : {}),
    });
    if (!saved.success) return { success: false, error: saved.error, ...(saved.error === 'invalid_kind' ? { supported: [...getJurisdiction(target.jurisdiction).rentalKinds] } : {}) };
    return { success: true, id: saved.rental.id, name: saved.rental.name, taxYear: target.taxYear, amounts: saved.rental.amounts };
  },
};

export const setDeclarationAmountTool: AIToolDefinition<
  { taxYear?: string; returnId?: ReturnId; concept: string; amount?: number; useAppFigure?: boolean },
  { success: true; taxYear: string; concept: string; box: string; label: string; amount: number; source?: string } | ToolFailure
> = {
  name: 'set_declaration_amount',
  description:
    `Type the amount of one box of the return, by its concept from get_declaration_progress (amounts, or emptyBoxes with search). A typed amount wins over the documents and over what the app worked out; useAppFigure true removes it. Prefer the tool that fixes the source when there is one: set_earned_income for salaries and pensions, set_rental_year for rents. ${APPROVAL_HELP} ${NO_PROFILE_HELP}`,
  requiresConfirmation: true,
  preview: declarationPreview,
  parameters: {
    type: 'object',
    properties: {
      taxYear: TAX_YEAR_PARAM,
      returnId: RETURN_PARAM,
      concept: { type: 'string', description: 'Concept of the box, from get_declaration_progress' },
      amount: { type: 'number', description: "Amount for the year in the country's currency, 0 or more" },
      useAppFigure: { type: 'boolean', description: 'true: forget the typed amount and go back to the documents and the app' },
    },
    required: ['concept'],
  },
  execute: async ({ taxYear, returnId, concept, amount, useAppFigure }, context) => {
    const target = await targetYear(taxYear);
    if (isFailure(target)) return target;
    const before = await loadReturn(target, returnId);
    if (isFailure(before)) return before;
    const field = before.declaration.fields.find(item => item.concept === concept);
    const shown = before.declaration.amounts.find(item => item.concept === concept);
    if (shown?.derived) return { success: false, error: 'computed_from_rentals' };
    if (!field) return { success: false, error: 'unknown_box' };
    if (!useAppFigure && amount === undefined) return { success: false, error: 'invalid_amount' };
    if (!(await declarationService.setAmount(target.jurisdiction, target.taxYear, concept, useAppFigure ? null : Number(amount), before.returnId))) return { success: false, error: 'invalid_amount' };
    const after = await declarationService.load(target.taxYear, target.profile, before.returnId);
    const now = after.declaration.amounts.find(item => item.concept === concept);
    return { success: true, taxYear: target.taxYear, concept, box: field.boxId, label: wordsOf(after, context).label(field), amount: now?.amount ?? 0, ...(now ? { source: now.source } : {}) };
  },
};

const CHEAPEST = 'cheapest';

export const confirmDeclarationItemTool: AIToolDefinition<
  { taxYear?: string; returnId?: ReturnId; step?: string; confirmed?: boolean; choice?: string; option?: string },
  { success: true; taxYear: string; state: string; confirmed: number; toCheck: number } | ToolFailure
> = {
  name: 'confirm_declaration_item',
  description:
    `Record a decision of the user on their return: either a step they checked (step, with confirmed false to open it again), or the option they take for a choice (choice and option from get_best_declaration; option "${CHEAPEST}" goes back to the cheapest). A confirmed step opens again by itself when its figures change. Confirm a step only when the user says they have checked it. Some options bind for several years or cannot be changed later: give the warning of the choice first. ${APPROVAL_HELP} ${NO_PROFILE_HELP}`,
  requiresConfirmation: true,
  preview: declarationPreview,
  parameters: {
    type: 'object',
    properties: {
      taxYear: TAX_YEAR_PARAM,
      returnId: RETURN_PARAM,
      step: { type: 'string', enum: [...CONFIRMED_STEPS], description: 'Step the user checked' },
      confirmed: { type: 'boolean', description: 'false opens the step again; true by default' },
      choice: { type: 'string', description: 'Choice from get_best_declaration' },
      option: { type: 'string', description: `Option of that choice, or ${CHEAPEST}` },
    },
  },
  execute: async ({ taxYear, returnId, step, confirmed = true, choice, option }) => {
    const target = await targetYear(taxYear);
    if (isFailure(target)) return target;
    if (!step && !choice) return { success: false, error: 'nothing_to_confirm' };
    if (step && !(CONFIRMED_STEPS as readonly string[]).includes(step)) return { success: false, error: 'unknown_step', supported: [...CONFIRMED_STEPS] };
    const prepared = await loadReturn(target, returnId);
    if (isFailure(prepared)) return prepared;
    if (choice) {
      const { choices } = prepared.declaration;
      const found = choices.find(({ id }) => id === choice);
      if (!found) return { success: false, error: 'unknown_choice', supported: choices.map(({ id }) => id) };
      if (found.settledIn) return { success: false, error: `settled_in_${found.settledIn}` };
      const options = [...found.options.map(({ value }) => value), CHEAPEST];
      if (!option || !options.includes(option)) return { success: false, error: 'unknown_option', supported: options };
      await declarationService.choose(target.taxYear, target.profile, choice, option === CHEAPEST ? null : option, prepared.returnId);
    }
    const { progress } = step
      ? await declarationService.confirm(target.taxYear, target.profile, step as ConfirmedStep, confirmed, prepared.returnId)
      : await declarationService.load(target.taxYear, target.profile, prepared.returnId);
    return { success: true, taxYear: target.taxYear, state: progress.state, confirmed: progress.confirmed, toCheck: progress.toCheck };
  },
};
