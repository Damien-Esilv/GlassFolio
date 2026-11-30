import React, { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

/** Frames to wait for a lazy page to render the block a link points at (about one second). */
const MAX_FRAMES_FOR_TARGET = 60;

/**
 * Automatically scrolls window to top on route change.
 * Essential for SPA transitions from deep pages or footer links to top-level pages.
 * A link to a block of another page (`/security#sync-secrets`) lands on that block once the page has rendered.
 */
export const ScrollToTop: React.FC = () => {
  const { pathname, hash } = useLocation();

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    const targetId = /^#[A-Za-z][\w-]*$/.test(hash) ? hash.slice(1) : '';
    if (!targetId) return undefined;

    let frame = 0;
    let handle = 0;
    const seek = (): void => {
      const target = document.getElementById(targetId);
      if (target) {
        target.scrollIntoView({ block: 'start' });
        return;
      }
      frame += 1;
      if (frame < MAX_FRAMES_FOR_TARGET) handle = window.requestAnimationFrame(seek);
    };
    seek();
    return () => window.cancelAnimationFrame(handle);
  }, [pathname, hash]);

  return null;
};

export default ScrollToTop;
