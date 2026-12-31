/**
 * What an estate can hold (Epic E60 — TGLA-432): checked when the user saves it, and again when it is read, since a
 * backup is a file anyone can change. Names are cut, amounts rounded.
 */
import { z } from '../../../config/zodRuntime';
import { dayTime, localDay } from '../../portfolio/valuationHistory';
import { round2 } from '../engine/report';
import type { TaxJurisdictionModule } from '../jurisdictions/types';
import { ESTATE_EFFORTS, ESTATE_GIVINGS, ESTATE_PRIORITIES, ESTATE_RELATIONS, ESTATE_UNIONS, PARTNER_CHOICES, type EstateFile } from './estate';

/** `estate:errors.<id>`; the last ones are found by the form itself, or when the vault refuses */
export const ESTATE_ERRORS = ['invalid_amount', 'invalid_date', 'invalid_choice', 'missing_name', 'too_many', 'invalid_shares', 'missing_person', 'missing_asset', 'not_saved'] as const;
export type EstateError = typeof ESTATE_ERRORS[number];
export type CheckedEstate = { success: true; file: EstateFile } | { success: false; error: EstateError; at?: string };

/** All of something is given. Thirds are typed 33.33: a cent of a percent is not a mistake. */
export const addUp = (parts: ReadonlyArray<{ share: number }>): boolean => Math.abs(parts.reduce((sum, { share }) => sum + share, 0) - 1) <= 0.001;

const MAX_LINES = 200;
const MAX_NAME = 80;
const MAX_AMOUNT = 1e12;

const id = z.string().min(1).max(100);
const name = z.string().transform(value => value.trim().slice(0, MAX_NAME));
const amount = z.number().min(0).max(MAX_AMOUNT).transform(round2);
const part = z.number().min(0).max(1);
/** A real day of the calendar */
const day = z.string().refine(value => !Number.isNaN(dayTime(value)));
const pastDay = day.refine(value => value <= localDay());
const side = z.enum(['main', 'partner']);
const owner = z.enum(['main', 'partner', 'both']);
const lines = <T extends z.ZodType>(line: T) => z.array(line).max(MAX_LINES);

const member = z.object({ name: name.optional(), birthDate: pastDay.optional(), disabled: z.boolean().optional() });
const person = z.object({
    id, name, relation: z.enum(ESTATE_RELATIONS), of: owner.optional(), birthDate: pastDay.optional(), disabled: z.boolean().optional(), deceased: z.boolean().optional(),
    parentId: id.optional(), livesElsewhere: z.boolean().optional(), spared: z.boolean().optional(),
});
const debt = z.object({ id, label: name, holder: owner.optional(), owner: owner.optional(), amount, insured: z.boolean().optional(), assetId: id.optional() });
const gift = z.object({ id, from: side.optional(), personId: id, date: pastDay, amount, familyCash: z.boolean().optional(), extra: z.boolean().optional() });
const legacy = z.object({ id, personId: id, assetId: id.optional(), amount: amount.optional(), share: part.optional() });
const wishes = z.object({ partner: z.enum(PARTNER_CHOICES).optional(), legacies: lines(legacy).optional() });

type Country = Pick<TaxJurisdictionModule, 'estate' | 'subdivision'>;

const schemaOf = ({ estate, subdivision }: Country) => z.object({
    jurisdiction: z.string(),
    day: day.optional(),
    region: z.string().refine(value => subdivision?.kind === 'region' && subdivision.options().some(option => option.id === value)).optional(),
    main: member,
    partner: member.optional(),
    union: z.enum(ESTATE_UNIONS),
    regime: z.string().refine(value => (estate.regimes as readonly string[]).includes(value)).optional(),
    people: lines(person),
    assets: lines(z.object({ id, label: name, holder: owner.optional(), owner: owner.optional(), kind: z.enum(estate.assetKinds), value: amount, gain: amount.optional(), committed: z.boolean().optional() })),
    debts: lines(debt),
    contracts: lines(z.object({
        id, kind: z.enum(estate.contractKinds), label: name, value: amount, holder: side.optional(), contributions: amount.optional(), lateContributions: amount.optional(),
        beneficiaries: lines(z.object({ personId: id, share: part })).optional(), split: z.boolean().optional(),
    })),
    gifts: lines(gift),
    wishes: z.object({ main: wishes.optional(), partner: wishes.optional() }),
    unusedBands: z.object({ threshold: part, home: part }).optional(),
    aims: z.object({ effort: z.enum(ESTATE_EFFORTS).optional(), giving: z.enum(ESTATE_GIVINGS).optional(), keep: amount.optional(), first: z.enum(ESTATE_PRIORITIES).optional() }).optional(),
});

const DATES: ReadonlySet<PropertyKey> = new Set(['day', 'birthDate', 'date']);
const AMOUNTS: ReadonlySet<PropertyKey> = new Set(['value', 'gain', 'amount', 'contributions', 'lateContributions', 'share', 'threshold', 'home', 'keep']);

export function checkEstate(country: Country, file: EstateFile): CheckedEstate {
    const checked = schemaOf(country).safeParse(file);
    if (checked.success) return { success: true, file: checked.data as EstateFile };
    const { path, code } = checked.error.issues[0];
    const field = path[path.length - 1];
    const error: EstateError = code === 'too_big' && path.length === 1 ? 'too_many' : DATES.has(field) ? 'invalid_date' : AMOUNTS.has(field) ? 'invalid_amount' : 'invalid_choice';
    const line = Array.isArray(file[path[0] as keyof EstateFile]) && path.length > 1 ? (file[path[0] as 'assets'][path[1] as number]) : undefined;
    return { success: false, error, ...(line ? { at: line.id } : {}) };
}
