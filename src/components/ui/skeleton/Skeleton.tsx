import React from 'react';
import { useTranslation } from 'react-i18next';

/**
 * Skeleton primitives (TGLA-347). A page renders its real structure at once (title, tabs, card titles) and only
 * the figures, charts and lists that wait for data stand in as surface steps of their exact size, so nothing
 * moves when the data arrives. They are hidden from assistive technologies: the container that holds them says
 * it is busy instead (see SkeletonRegion).
 */
const base = 'block bg-subtle rounded-md animate-skeleton motion-reduce:animate-none';

interface BlockProps {
  className?: string;
}

/** A plain block, sized by its classes (e.g. h-10 w-32). */
export const SkeletonBlock: React.FC<BlockProps> = ({ className = '' }) => (
  <span aria-hidden="true" data-skeleton="" className={`${base} ${className}`} />
);

/** Lines of text: the last one shorter, as a paragraph ends. */
export const SkeletonText: React.FC<BlockProps & { lines?: number }> = ({ lines = 2, className = '' }) => (
  <span aria-hidden="true" className={`flex flex-col gap-2 ${className}`}>
    {Array.from({ length: lines }, (_, index) => (
      <span key={index} data-skeleton="" className={`${base} h-3 ${index === lines - 1 && lines > 1 ? 'w-2/3' : 'w-full'}`} />
    ))}
  </span>
);

const FIGURE_SIZES = {
  sm: 'h-5 w-24',
  md: 'h-7 w-36',
  lg: 'h-10 w-56',
} as const;

/** A figure (an amount, a percentage) at the height of its text. */
export const SkeletonFigure: React.FC<BlockProps & { size?: keyof typeof FIGURE_SIZES }> = ({ size = 'md', className = '' }) => (
  <SkeletonBlock className={`${FIGURE_SIZES[size]} ${className}`} />
);

/** A chart area: the plot as one surface, with the axis row under it. */
export const SkeletonChart: React.FC<BlockProps & { height?: string }> = ({ height = 'h-[300px]', className = '' }) => (
  <span aria-hidden="true" className={`flex flex-col gap-3 ${height} ${className}`}>
    <span data-skeleton="" className={`${base} flex-1 rounded-lg`} />
    <span className="flex justify-between">
      {Array.from({ length: 5 }, (_, index) => (
        <span key={index} data-skeleton="" className={`${base} h-3 w-12`} />
      ))}
    </span>
  </span>
);

/** Rows of a list or table. */
export const SkeletonRows: React.FC<BlockProps & { rows?: number }> = ({ rows = 5, className = '' }) => (
  <span aria-hidden="true" className={`flex flex-col divide-y divide-border ${className}`}>
    {Array.from({ length: rows }, (_, index) => (
      <span key={index} className="flex items-center gap-4 py-3">
        <span data-skeleton="" className={`${base} h-8 w-8 rounded-lg shrink-0`} />
        <span className="flex-1 flex flex-col gap-2">
          <span data-skeleton="" className={`${base} h-3 w-1/3`} />
          <span data-skeleton="" className={`${base} h-3 w-1/5`} />
        </span>
        <span data-skeleton="" className={`${base} h-4 w-20`} />
      </span>
    ))}
  </span>
);

/**
 * Wraps the part of a page that waits for data: busy for assistive technologies, with one hidden word for
 * screen readers (the visible page has no spinner).
 */
export const SkeletonRegion: React.FC<{ children: React.ReactNode; className?: string; label?: string }> = ({ children, className = '', label }) => {
  const { t } = useTranslation();
  return (
    <div aria-busy="true" data-testid="skeleton-region" className={className}>
      <span className="sr-only">{label ?? t('common:labels.loading')}</span>
      {children}
    </div>
  );
};

/** A card that already shows its title while its body waits. */
export const SkeletonCard: React.FC<{ title?: React.ReactNode; children: React.ReactNode; className?: string }> = ({ title, children, className = '' }) => (
  <div className={`rounded-2xl bg-card p-6 border border-border ${className}`}>
    {title && <h3 className="text-secondary text-sm font-medium mb-4">{title}</h3>}
    {children}
  </div>
);

/** The page area of a route still being fetched (lazy chunk): a title line and three cards. */
export const PageSkeleton: React.FC = () => (
  <SkeletonRegion className="space-y-6">
    <div className="space-y-2">
      <SkeletonBlock className="h-7 w-56" />
      <SkeletonBlock className="h-4 w-80 max-w-full" />
    </div>
    <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
      {Array.from({ length: 3 }, (_, index) => (
        <SkeletonCard key={index}>
          <SkeletonBlock className="h-4 w-24 mb-4" />
          <SkeletonFigure />
        </SkeletonCard>
      ))}
    </div>
    <SkeletonCard>
      <SkeletonChart height="h-[260px]" />
    </SkeletonCard>
  </SkeletonRegion>
);

export default SkeletonBlock;

/**
 * The app shell while sign-in and vault state load (TGLA-347): the sidebar and header in place, the page area
 * as a skeleton, so opening the app never shows a full-screen spinner.
 */
export const AppShellSkeleton: React.FC = () => (
  <div className="min-h-screen flex bg-canvas" data-testid="app-shell-skeleton">
    <aside aria-hidden="true" className="hidden md:flex w-64 shrink-0 flex-col bg-card border-r border-subtle">
      <div className="h-16 flex items-center gap-3 px-4 border-b border-subtle">
        <SkeletonBlock className="h-8 w-8 rounded-lg" />
        <SkeletonBlock className="h-4 w-24" />
      </div>
      <div className="p-3 space-y-2">
        {Array.from({ length: 9 }, (_, index) => <SkeletonBlock key={index} className="h-9 w-full rounded-lg" />)}
      </div>
    </aside>
    <div className="flex-1 min-w-0 flex flex-col">
      <div aria-hidden="true" className="h-16 border-b border-subtle bg-card flex items-center justify-end gap-3 px-6">
        <SkeletonBlock className="h-8 w-28 rounded-lg" />
        <SkeletonBlock className="h-8 w-8 rounded-full" />
      </div>
      <main className="flex-1 p-4 md:p-8">
        <PageSkeleton />
      </main>
    </div>
  </div>
);

/**
 * Table rows while a table's data loads (TGLA-347). The first cell keeps one hidden word for screen readers;
 * the row height matches a real row (py-3 cells).
 */
export const SkeletonTableRows: React.FC<{ columns: number; rows?: number; label?: string }> = ({ columns, rows = 6, label }) => {
  const { t } = useTranslation();
  return (
    <>
      {Array.from({ length: rows }, (_, row) => (
        <tr key={row} aria-busy="true" data-testid="skeleton-row">
          {Array.from({ length: columns }, (_, column) => (
            <td key={column} className="px-4 py-3">
              {row === 0 && column === 0 && <span className="sr-only">{label ?? t('common:labels.loading')}</span>}
              <SkeletonBlock className={`h-4 ${column === 0 ? 'w-28' : 'w-16 ml-auto'}`} />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
};

/**
 * A public page while its code loads (public site): the header and a hero in place, each block shimmering,
 * instead of a full-screen loader.
 */
export const PublicPageSkeleton: React.FC = () => (
  <div className="min-h-screen bg-canvas" data-testid="public-page-skeleton">
    <div className="h-16 border-b border-subtle">
      <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-6">
        <SkeletonBlock className="h-8 w-36" />
        <div className="hidden md:flex items-center gap-6">
          {Array.from({ length: 4 }, (_, index) => <SkeletonBlock key={index} className="h-4 w-20" />)}
        </div>
        <SkeletonBlock className="h-9 w-28 rounded-lg" />
      </div>
    </div>
    <SkeletonRegion className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-12 lg:pt-20">
      <div className="grid lg:grid-cols-[1.05fr_1fr] gap-12 lg:gap-16 items-center">
        <div className="space-y-5">
          <SkeletonBlock className="h-7 w-64 rounded-full" />
          <SkeletonBlock className="h-12 w-full" />
          <SkeletonBlock className="h-12 w-4/5" />
          <SkeletonText lines={3} className="pt-2 max-w-xl" />
          <SkeletonBlock className="h-14 w-full max-w-md rounded-xl mt-4" />
        </div>
        <SkeletonCard>
          <SkeletonBlock className="h-4 w-28 mb-4" />
          <SkeletonFigure size="lg" />
          <SkeletonRows rows={5} className="mt-8" />
        </SkeletonCard>
      </div>
    </SkeletonRegion>
  </div>
);
