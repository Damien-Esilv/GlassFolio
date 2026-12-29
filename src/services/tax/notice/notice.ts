/**
 * The tax notice beside the app's own calculation (TGLA-401): France's avis d'impôt, HMRC's SA302 or P800. What differs,
 * what explains it, and what can still be done. Pure: a country gives its figures and its deadlines, never the reasons,
 * which come from computing the return again without one amount or with another option.
 */
import type { Declaration } from '../declaration/declaration';
import type { TaxDocumentFacts, TaxDocumentKind } from '../documents/taxDocument';

/** In the order they are read: `tax:notice.figures.<figure>`. */
export const NOTICE_FIGURES = ['shares', 'taxableIncome', 'referenceIncome', 'incomeTax', 'capitalGainsTax', 'socialContributions', 'withheld'] as const;
export type NoticeFigure = typeof NOTICE_FIGURES[number];
export type NoticeFigures = Partial<Record<NoticeFigure, number>>;

/** What is asked for the year; the tax already withheld is not part of it */
const DUE: readonly NoticeFigure[] = ['incomeTax', 'capitalGainsTax', 'socialContributions'];
/** Administrations round each step to the unit: a few of them make no error */
const ROUNDING = 5;
const SAME_SHARES = 0.001;

export interface NoticeLine {
    figure: NoticeFigure;
    app: number;
    notice: number;
    /** What the notice has more; negative, less */
    gap: number;
    same: boolean;
}

export type NoticeVerdict = 'none' | 'same' | 'more' | 'less' | 'other';

export interface NoticeComparison {
    lines: NoticeLine[];
    verdict: NoticeVerdict;
    /** Tax the notice asks for on top of the app's */
    gap: number;
}

/** What explains a gap: `tax:notice.reasons.<key>`. */
export interface NoticeReason {
    key: 'shares' | 'choice' | 'leftOut' | 'incomeMore' | 'incomeLess' | 'taxOnly' | 'withheld' | 'estimates';
    params: Record<string, string | number>;
    tone: 'warning' | 'info';
}

/** What to do when the notice is wrong: `tax:notice.remedies.<key>`. */
export interface NoticeRemedy {
    key: string;
    /** Last day for it */
    until?: string;
    url: string;
}

export interface NoticeSpec {
    kinds: ReadonlyArray<{ kind: TaxDocumentKind; figures: readonly NoticeFigure[] }>;
    figuresOf(declaration: Declaration): NoticeFigures;
    remedies(kind: TaxDocumentKind, taxYear: string, today: string): NoticeRemedy[];
}

const cents = (value: number): number => Math.round(value * 100) / 100 + 0;

export function figuresFrom(facts: TaxDocumentFacts | undefined): NoticeFigures {
    return Object.fromEntries(NOTICE_FIGURES.flatMap(figure => (facts?.[figure] === undefined ? [] : [[figure, facts[figure]]])));
}

export function compareNotice(app: NoticeFigures, notice: NoticeFigures): NoticeComparison {
    const lines = NOTICE_FIGURES.flatMap((figure): NoticeLine[] => {
        const [ours, theirs] = [app[figure], notice[figure]];
        if (ours === undefined || theirs === undefined) return [];
        const gap = cents(theirs - ours);
        return [{ figure, app: ours, notice: theirs, gap, same: Math.abs(gap) <= (figure === 'shares' ? SAME_SHARES : ROUNDING) }];
    });
    const due = lines.filter(({ figure, same }) => DUE.includes(figure) && !same);
    const gap = cents(due.reduce((sum, line) => sum + line.gap, 0));
    if (lines.length === 0) return { lines, verdict: 'none', gap };
    if (lines.every(({ same }) => same)) return { lines, verdict: 'same', gap };
    return { lines, verdict: Math.abs(gap) <= ROUNDING ? 'other' : gap > 0 ? 'more' : 'less', gap };
}

/**
 * Why the two differ. An option of the return that gives exactly the tax of the notice, or an amount without which every
 * figure falls into place, names the cause; failing that, the first figure that differs says where to look.
 */
export async function explainNotice({ declaration, app, notice, without }: {
    declaration: Declaration;
    app: NoticeFigures;
    notice: NoticeFigures;
    /** The figures of the return prepared again without one of its amounts */
    without: (concept: string) => Promise<NoticeFigures>;
}): Promise<NoticeReason[]> {
    const { lines, gap, verdict } = compareNotice(app, notice);
    if (verdict === 'none' || verdict === 'same') return [];
    const reasons: NoticeReason[] = [];
    const differs = (figure: NoticeFigure): NoticeLine | undefined => lines.find(line => line.figure === figure && !line.same);

    const shares = differs('shares');
    if (shares) reasons.push({ key: 'shares', params: { sharesBefore: shares.app, sharesAfter: shares.notice }, tone: 'warning' });

    const income = differs('taxableIncome') ?? differs('referenceIncome');
    if (income || Math.abs(gap) > ROUNDING) {
        const option = Math.abs(gap) > ROUNDING ? declaration.choices.filter(({ advisory }) => !advisory).flatMap(choice => {
            const taken = choice.options.find(({ value }) => value === choice.chosen)?.total;
            const found = taken === undefined ? undefined : choice.options.find(({ value, total }) => value !== choice.chosen && total !== undefined && Math.abs(total - taken - gap) <= ROUNDING);
            return found ? [{ choice: choice.id, option: found.value }] : [];
        })[0] : undefined;
        if (option) reasons.push({ key: 'choice', params: option, tone: 'warning' });
        else {
            const rest: NoticeFigures = { ...notice, withheld: undefined };
            const declared = declaration.amounts.filter(({ amount, kind, derived }) => amount > 0 && kind === 'amount' && !derived);
            const tried = await Promise.all(declared.map(async item => ({ item, fits: compareNotice(await without(item.concept), rest).verdict === 'same' })));
            const missing = tried.find(({ fits }) => fits)?.item;
            if (missing) reasons.push({ key: 'leftOut', params: { concept: missing.concept, box: missing.boxId, labelKey: missing.labelKey, amount: missing.amount }, tone: 'warning' });
            else if (income) reasons.push({ key: income.gap > 0 ? 'incomeMore' : 'incomeLess', params: { amount: Math.abs(income.gap) }, tone: 'warning' });
            else if (!shares) reasons.push({ key: 'taxOnly', params: { amount: Math.abs(gap) }, tone: 'warning' });
        }
    }

    const withheld = differs('withheld');
    if (withheld) reasons.push({ key: 'withheld', params: { app: withheld.app, notice: withheld.notice }, tone: 'warning' });
    const estimates = declaration.amounts.filter(({ source, amount }) => source === 'estimate' && amount > 0).length;
    if (estimates > 0) reasons.push({ key: 'estimates', params: { count: estimates }, tone: 'info' });
    return reasons;
}
