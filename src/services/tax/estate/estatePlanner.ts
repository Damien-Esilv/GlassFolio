/**
 * The plan of someone who said what they are ready to do (Epic E60 — TGLA-438): the ways that fit their answers, one
 * after the other, each worked out on what the former ones left, so that their savings add up. Nobody knows the day of a
 * death: the plan is the one that costs least by the odds of it coming in a year, or once the law has forgotten today's
 * gifts. Pure functions; nothing of a plan is ever saved.
 */
import { round2 } from '../engine/report';
import { ageOn } from '../household/household';
import { ESTATE_EFFORTS, ESTATE_GIVINGS, isInForce, type EstateAims, type EstateEffort, type EstateFile, type EstateSide, type EstateSpec } from './estate';
import { changeOf, compareSavings, dayIn, firstGap, keyOf, longest, NOTICEABLE, outcomeOf, workOut, type Delay, type EstateOutcome, type EstateSaving, type WorkedOut } from './estateSavings';
import { sum } from './family';

/** Why something that could help is not in the plan: `estate:plan.why.<reason>` */
export const LEFT_OUT = ['effort', 'giving', 'pending', 'partner', 'tax', 'family', 'fees', 'keep', 'soon', 'late', 'covered'] as const;
export type LeftOutReason = typeof LEFT_OUT[number];

export interface EstatePlan {
    /** Tax of every death today; then once the plan counts in full, without it and with it */
    today: number;
    without: number;
    then: number;
    /** How long it takes to count in full; at once when absent */
    after?: Delay;
    /** Tax if the death came a year after the plan is done, when it takes longer */
    soon?: number;
    /** Tax once the law has forgotten the gifts, without the plan and with it, when it counts before that and they may well live until then */
    later?: { in: NonNullable<Delay>; without: number; then: number };
    /** Part of the tax that is paid when it is done, and what the deeds cost on top, about */
    cost: number;
    fees: number;
    /** What the partner has after the first death, when it changes */
    partner?: EstateSaving['partner'];
    /** From the easiest to the hardest, each going on from the one before; what is only explained, or depends on what is not known, ends its level */
    steps: readonly EstateSaving[];
    leftOut: ReadonlyArray<{ saving: EstateSaving; why: LeftOutReason }>;
}

type Answers = Required<Pick<EstateAims, 'effort' | 'giving' | 'first'>>;

/** Whose death it is, the day they ask, and what they are ready to do */
interface Asked {
    spec: EstateSpec;
    side: EstateSide;
    day: string;
    answers: Answers;
    /** When the law has forgotten the gifts of that day, and the odds that they live until then */
    late: NonNullable<Delay>;
    odds: number;
}

/** Steps taken one after the other, and what they come to */
interface Path {
    taken: readonly WorkedOut[];
    /** The file they start from, then what each step makes of it */
    files: readonly EstateFile[];
    after?: Delay;
    /** The tax and what the partner has, by the odds of each day */
    balance: EstateOutcome;
    /** What the steps take on top of the tax */
    price: number;
}

const A_YEAR = { count: 1, unit: 'years' } as const;
/** What the effort is worth, about: a meeting with a professional, or a structure with the deeds that create it and its papers every year */
const EFFORT_PRICE: Record<EstateEffort, number> = { alone: 0, professional: 500, structure: 10_000 };
/** How many of the best paths are followed at each step: the best first step does not always start the best plan */
const FOLLOWED = 8;

/** The odds of living until an age, about: a straight line close to the life expectancies of Insee and the ONS, 60 % at 85 and nobody at 100 */
const oddsAt = (age: number): number => Math.min(0.85, Math.max(0, (100 - age) / 25));

const levelOf = ({ effort }: Pick<EstateSaving, 'effort'>): number => ESTATE_EFFORTS.indexOf(effort);
const givingOf = ({ giving }: Pick<EstateSaving, 'giving'>): number => ESTATE_GIVINGS.indexOf(giving);
const gainOf = ({ partner }: EstateSaving): number => (partner ? partner.after - partner.before : 0);
/** What a step takes on top of the tax: the deed, the effort, and what leaves the family */
const priceOf = ({ effort, fees = 0, away = 0 }: EstateSaving): number => EFFORT_PRICE[effort] + fees + away;
const netOf = (saving: EstateSaving): number => (saving.tax?.saving ?? 0) - priceOf(saving);
const withoutFile = ({ file: _file, ...saving }: WorkedOut): EstateSaving => saving;

/** Only decided once the death has happened, with nothing to do before: not for a plan */
const isForLater = ({ afterDeath, tax }: EstateSaving): boolean => Boolean(afterDeath) && !tax;

/** What the partner is left is decided once. */
const decisionOf = (saving: EstateSaving): string => saving.decides ?? keyOf(saving);

/** Protecting the partner is worth a deed; it is worth more tax only when they said so. */
const isProtection = (saving: EstateSaving, { first }: Answers): boolean => gainOf(saving) > 0 && (first === 'partner' || (saving.tax?.saving ?? 0) >= 0);

/** Why this one is not for them, whatever it saves; nothing when it may be. */
function whyNot(saving: EstateSaving, { effort, giving, first }: Answers, day: string): LeftOutReason | null {
    if (levelOf(saving) > ESTATE_EFFORTS.indexOf(effort)) return 'effort';
    if (givingOf(saving) > ESTATE_GIVINGS.indexOf(giving)) return 'giving';
    if (!isInForce(saving, day)) return 'pending';
    return first === 'partner' && gainOf(saving) < 0 ? 'partner' : null;
}

/** Why it is not worth doing, even alone; nothing when it is. */
function whyNotAlone(saving: EstateSaving, answers: Answers): LeftOutReason | null {
    if (!saving.tax || isProtection(saving, answers)) return null;
    if (saving.tax.saving < 0) return 'tax';
    if (netOf(saving) > 0) return null;
    return saving.away ? 'family' : 'fees';
}

/** What a file comes to by then, with what the steps that led to it cost when they are taken */
function outcomeIn({ spec, side, day }: Asked, when: Delay, file: EstateFile, taken: readonly WorkedOut[]): EstateOutcome {
    const { tax, partner } = outcomeOf(spec, file, side, dayIn(day, when));
    return { tax: tax + sum(taken.map(({ cost = 0 }) => cost)), partner };
}

/** What could come after these steps; what has been decided is not decided twice */
function leftAfter({ spec, side, day, answers }: Asked, { taken, files, after }: Path): WorkedOut[] {
    const decided = new Set(taken.map(decisionOf));
    return workOut(spec, files[files.length - 1], side, day, { wait: after })
        .filter(saving => whyNot(saving, answers, day) === null && !decided.has(decisionOf(saving)));
}

/** The steps that leave the least to pay by the odds of both days, or the most to the partner: the best paths are followed side by side. */
function bestPath(asked: Asked, file: EstateFile): Path {
    const { answers, late, odds } = asked;
    const balanceOf = (of: EstateFile, taken: readonly WorkedOut[]): EstateOutcome => {
        const [soon, then] = [A_YEAR, late].map(when => outcomeIn(asked, when, of, taken));
        const byOdds = (key: keyof EstateOutcome): number => soon[key] * (1 - odds) + then[key] * odds;
        return { tax: byOdds('tax'), partner: byOdds('partner') };
    };
    const follow = (path: Path, step: WorkedOut, next: EstateFile): Path => {
        const taken = [...path.taken, step];
        const balance = balanceOf(next, taken);
        const isFree = isProtection({ ...step, ...changeOf(path.balance, balance) }, answers);
        return { taken, files: [...path.files, next], after: longest(path.after, step.after), balance, price: path.price + (isFree ? 0 : priceOf(step)) };
    };
    /** As good either way, the easiest come first: they can stop on the way */
    const rank = ({ taken, balance: { tax, partner }, price }: Path): number[] => {
        const stepsBack = taken.filter((step, index) => index > 0 && levelOf(step) < levelOf(taken[index - 1])).length;
        return [...(answers.first === 'partner' ? [-partner, tax + price] : [tax + price, -partner]), stepsBack];
    };
    const compare = (one: Path, other: Path): number => firstGap(rank(one), rank(other));

    let best: Path = { taken: [], files: [file], balance: balanceOf(file, []), price: 0 };
    let front = [best];
    while (front.length > 0) {
        const met = new Set<string>();
        front = front.flatMap(path => leftAfter(asked, path).flatMap(step => (step.file && !step.upTo ? [follow(path, step, step.file)] : [])).filter(next => compare(next, path) < 0))
            .sort(compare)
            .filter(({ taken }) => {
                const steps = taken.map(keyOf).sort().join();
                return !met.has(steps) && Boolean(met.add(steps));
            })
            .slice(0, FOLLOWED);
        if (front.length > 0 && compare(front[0], best) < 0) [best] = front;
    }
    return best;
}

/** What to do when `side` dies on `day`; null until they have said how far they would go, and what they keep before giving any money. */
export function planEstate(spec: EstateSpec, file: EstateFile, side: EstateSide, day: string): EstatePlan | null {
    const { effort, giving, keep, first = 'tax' } = file.aims ?? {};
    if (!effort || !giving || (giving === 'for_good' && keep === undefined)) return null;
    const { birthDate } = file[side] ?? {};
    const answers: Answers = { effort, giving, first: file.partner ? first : 'tax' };
    const late = { count: spec.questionParams(day).giftYears, unit: 'years' } as const;
    const asked: Asked = { spec, side, day, answers, late, odds: birthDate ? oddsAt(ageOn(birthDate, dayIn(day, late))) : 0.5 };

    const best = bestPath(asked, file);
    const { taken, files, after } = best;
    const at = (index: number, when: Delay): EstateOutcome => outcomeIn(asked, when, files[index], taken.slice(0, index));
    const outcomes = files.map((_, index) => at(index, after));
    const [start, end] = [outcomes[0], outcomes[taken.length]];
    const taxIn = after ? { taxIn: after } : {};
    let reached = start;
    /** Told from the easiest, whatever the order they were worked out in: each goes on from what the one before leaves */
    const inOrder = taken.map((step, index) => ({ step, from: outcomes[index], to: outcomes[index + 1] })).sort((one, other) => levelOf(one.step) - levelOf(other.step)).map(({ step, from, to }) => {
        const before = reached;
        reached = { tax: round2(before.tax + to.tax - from.tax), partner: round2(before.partner + to.partner - from.partner) };
        return { ...withoutFile(step), ...changeOf(before, reached), ...taxIn };
    });
    const left = leftAfter(asked, best);
    const fitting = compareSavings(spec, file, side, day).filter(saving => !isForLater(saving));
    const steps = [
        ...inOrder,
        ...left.filter(step => step.upTo && whyNotAlone(step, answers) === null)
            .map(step => ({ ...withoutFile(step), ...changeOf(end, { ...end, tax: end.tax - (step.tax?.saving ?? 0) }), ...taxIn })),
        // What is only explained is about what they have today: the steps may have used it since. What they keep is what the steps leave
        ...fitting.filter(saving => !saving.tax && whyNot(saving, answers, day) === null).flatMap(saving => (saving.whileKept ? left.filter(other => keyOf(other) === keyOf(saving)) : [saving])),
    ].sort((one, other) => levelOf(one) - levelOf(other));

    const decided = new Set(taken.map(decisionOf));
    /** Why the plan does without something that would help alone: after the others, it would only help on one of both days, or no longer */
    const whySince = (saving: EstateSaving): LeftOutReason => {
        if (saving.whileKept) return 'tax';
        const step = left.find(other => keyOf(other) === keyOf(saving));
        if (!step?.file) return 'covered';
        const { file: next } = step;
        const helpsIn = (when: Delay): boolean => at(taken.length, when).tax - outcomeIn(asked, when, next, [...taken, step]).tax - priceOf(step) >= NOTICEABLE;
        if (helpsIn(A_YEAR)) return 'soon';
        return helpsIn(late) ? 'late' : 'covered';
    };
    const chosen = new Set(steps.map(keyOf));
    const kept = compareSavings(spec, { ...file, aims: { ...file.aims, keep: 0 } }, side, day).filter(saving => !isForLater(saving) && !fitting.some(other => keyOf(other) === keyOf(saving)));
    const leftOut = [...fitting, ...kept].filter(saving => !chosen.has(keyOf(saving))).flatMap((saving): EstatePlan['leftOut'] => {
        const why = whyNot(saving, answers, day) ?? whyNotAlone(saving, answers) ?? (kept.includes(saving) ? 'keep' : decided.has(decisionOf(saving)) ? null : whySince(saving));
        return why ? [{ saving, why }] : [];
    }).sort((one, other) => (other.saving.tax?.saving ?? 0) - (one.saving.tax?.saving ?? 0));

    const { partner } = changeOf(start, end);
    const later = { in: late, without: at(0, late).tax, then: at(taken.length, late).tax };
    return {
        today: at(0, undefined).tax, without: start.tax, then: end.tax, cost: sum(taken.map(({ cost = 0 }) => cost)), fees: sum(taken.map(({ fees = 0 }) => fees)),
        ...(after ? { after } : {}), ...(longest(A_YEAR, after) === A_YEAR ? {} : { soon: at(taken.length, A_YEAR).tax }),
        ...(asked.odds > 0 && longest(after, late) !== after && Math.abs(later.then - end.tax) >= NOTICEABLE ? { later } : {}), ...(partner ? { partner } : {}),
        steps, leftOut,
    };
}
