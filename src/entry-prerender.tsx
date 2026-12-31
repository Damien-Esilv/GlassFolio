/**
 * Server entry of the prerender (TGLA-193), bundled by `vite build --ssr` and only used by
 * scripts/prerender.mjs at build time: it never reaches the browser.
 */
import React from 'react';
import { prerenderToNodeStream } from 'react-dom/static';
import { StaticRouter } from 'react-router-dom';
import i18n, { loadTexts, switchLanguage } from './i18n';
import { PrerenderedMotion, ShowcaseRoutes } from './ShowcaseApp';
import { preloadPublicPage } from './publicPages';
import { PUBLIC_LANGUAGES, PUBLIC_ROUTES, alternateUrls, canonicalUrl, languageBasename, localizedPath, type PublicLanguage, type PublicSeoKey } from './config/publicRoutes';
import { CHANGELOG } from './constants/changelog';

export { PUBLIC_LANGUAGES, PUBLIC_ROUTES, alternateUrls, canonicalUrl, localizedPath };

export const latestReleaseDate = (): string => CHANGELOG[0].date;

export const seoTexts = async (key: PublicSeoKey | 'notFound', language: PublicLanguage = 'en'): Promise<{ title: string; description: string }> => {
  await loadTexts(['seo'], language);
  return {
    title: i18n.t(`seo:${key}.title`, { lng: language }),
    description: i18n.t(`seo:${key}.description`, { lng: language }),
  };
};

export const renderPublicPage = async (path: string, language: PublicLanguage = 'en'): Promise<string> => {
  await switchLanguage(language);
  await preloadPublicPage(path);
  const { prelude } = await prerenderToNodeStream(
    // Same boundaries as main.tsx and ShowcaseApp, or hydration fails and the page renders twice
    <React.StrictMode>
      <React.Suspense fallback={null}>
        <PrerenderedMotion>
          <React.Fragment key="hydration">
            <StaticRouter location={localizedPath(path, language)} basename={languageBasename(language)}>
              <ShowcaseRoutes />
            </StaticRouter>
          </React.Fragment>
        </PrerenderedMotion>
      </React.Suspense>
    </React.StrictMode>,
    // React outlines big boundaries behind an inline script, which script-src 'self' blocks
    { progressiveChunkSize: Number.POSITIVE_INFINITY },
  );
  const chunks: Buffer[] = [];
  for await (const chunk of prelude) chunks.push(Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks).toString('utf-8');
};
