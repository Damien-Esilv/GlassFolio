import React from 'react';
import Button from '../Button';

interface PagerProps {
    /** Rank of the page on screen, from 0 */
    page: number;
    pageCount: number;
    /** What is on screen, already translated ("Rows 1–50 of 120") */
    range: string;
    previousLabel: string;
    nextLabel: string;
    onChange: (page: number) => void;
    className?: string;
}

/** Previous and next under a list cut into pages; nothing when it holds on one. */
const Pager: React.FC<PagerProps> = ({ page, pageCount, range, previousLabel, nextLabel, onChange, className = '' }) => {
    if (pageCount <= 1) return null;
    return (
        <div className={`flex flex-wrap items-center justify-between gap-3 text-sm text-secondary ${className}`}>
            <span>{range}</span>
            <div className="flex gap-2">
                <Button size="sm" variant="secondary" disabled={page === 0} onClick={() => onChange(page - 1)}>{previousLabel}</Button>
                <Button size="sm" variant="secondary" disabled={page >= pageCount - 1} onClick={() => onChange(page + 1)}>{nextLabel}</Button>
            </div>
        </div>
    );
};

export default Pager;
