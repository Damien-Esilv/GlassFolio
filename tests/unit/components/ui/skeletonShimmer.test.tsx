/** Loading placeholders shimmer (a lighter band sweeping across), on the app and the public site (TGLA-347). */
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import '../../../../src/i18n';
import { PublicPageSkeleton } from '../../../../src/components/ui/skeleton/Skeleton';

const css = fs.readFileSync(path.resolve(__dirname, '../../../../src/index.css'), 'utf-8');
const rule = (selector: string): string => {
    const start = css.indexOf(`${selector} {`);
    return start < 0 ? '' : css.slice(start, css.indexOf('}', start));
};

describe('skeleton shimmer', () => {
    it('sweeps a lighter band across each block instead of fading it', () => {
        expect(rule('.animate-skeleton')).toContain('linear-gradient');
        expect(rule('.animate-skeleton')).toContain('skeletonShimmer');
        expect(css).toMatch(/@keyframes skeletonShimmer \{[\s\S]*?background-position/);
        expect(rule('.dark .animate-skeleton')).toContain('--skeleton-shine');
    });

    it('stops with the other loading animations when visual feedback is off', () => {
        expect(css).toMatch(/html\[data-motion-feedback='off'\][^{]*\.animate-skeleton/);
    });

    it('lays out a public page while its code loads, every block shimmering', () => {
        const { container } = render(<PublicPageSkeleton />);
        expect(screen.getByTestId('public-page-skeleton')).toBeInTheDocument();
        const blocks = container.querySelectorAll('[data-skeleton]');
        expect(blocks.length).toBeGreaterThan(8);
        blocks.forEach(block => expect(block).toHaveClass('animate-skeleton'));
        expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    });

    it('is the fallback of the public pages', () => {
        const showcase = fs.readFileSync(path.resolve(__dirname, '../../../../src/ShowcaseApp.tsx'), 'utf-8');
        expect(showcase).toContain('<React.Suspense fallback={<PublicPageSkeleton />}>');
    });
});
