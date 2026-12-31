import React from 'react';
import { AppErrorBoundary } from './AppErrorBoundary';
import { PageSkeleton } from './skeleton/Skeleton';

interface LazyAreaProps {
  /** What the area shows, a page or a tab: another one starts afresh, after a failure too */
  id: string;
  /** Its outline while it is downloaded */
  fallback?: React.ReactNode;
  /** Where the message of a failure goes, for an area that is not in the flow of the page */
  frame?: (message: React.ReactNode) => React.ReactNode;
  children: React.ReactNode;
}

/** An area whose content is a `lazyPage`: it lays out its outline at once, and a failed download leaves the rest of the app usable. */
export const LazyArea: React.FC<LazyAreaProps> = ({ id, fallback = <PageSkeleton />, frame, children }) => (
  <AppErrorBoundary key={id} inPage frame={frame}>
    <React.Suspense fallback={fallback}>{children}</React.Suspense>
  </AppErrorBoundary>
);

export default LazyArea;
