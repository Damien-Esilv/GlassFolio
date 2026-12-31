import { useEffect, useRef, useState } from 'react';
import { useData } from '../context/DataContext';
import { portfolioService } from '../services/portfolioService';
import type { ChartPriceMode, DashboardSummary } from '../types/domain';
import type { DateFormatPattern } from '../utils/date';
import { keepUnchanged } from '../utils/keepUnchanged';

interface SummaryQuery {
    range: string;
    currency: string;
    locale: string;
    dateFormat: DateFormatPattern;
    chartMode: ChartPriceMode;
}

interface SummaryAnswer {
    /** Null until it is worked out for the first time */
    summary: DashboardSummary | null;
    /** The period `summary` is about: the one chosen, once its figures are there */
    range: string;
    /** Rank of the question it answers; 0 before the first answer */
    question: number;
}

/**
 * The portfolio over a period: its total, what it cost and its curve. Asked for again when what is stored or a price
 * changed. The figures of a period chosen earlier never replace those of a later one, whichever comes last.
 */
export function usePortfolioSummary({ range, currency, locale, dateFormat, chartMode }: SummaryQuery): Omit<SummaryAnswer, 'question'> & { isLoading: boolean } {
    const { positions, revision } = useData();
    const questions = useRef(0);
    const [{ question: answered, ...shown }, setAnswer] = useState<SummaryAnswer>({ summary: null, range, question: 0 });

    useEffect(() => {
        const question = ++questions.current;
        const settle = (next: (last: SummaryAnswer) => SummaryAnswer): void => setAnswer(last => (last.question > question ? last : next(last)));
        const ask = async (): Promise<void> => {
            try {
                const summary = await portfolioService.getDashboardSummary(range, currency, locale, dateFormat, { chartMode });
                // Equal figures worked out again must not cut the animation of the chart
                settle(last => ({ summary: keepUnchanged(last.summary, summary), range, question }));
            } catch (error) {
                console.error(error);
                settle(last => ({ ...last, question }));
            }
        };
        void ask();
    }, [revision, positions, range, currency, locale, dateFormat, chartMode]);

    return { ...shown, isLoading: answered === 0 };
}
