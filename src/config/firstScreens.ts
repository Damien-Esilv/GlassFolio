/**
 * What is downloaded before the first screen of each build (TGLA-446). The build gathers it in a few files
 * (vite.config.ts), scripts/check-startup-weight.mjs limits its weight, and startupModules.test.ts what may be in it.
 */
import { APP_TEXTS, SITE_TEXTS, type TextGroup } from './textGroups.ts';

export interface FirstScreen {
    /** Always there, whatever the page */
    readonly shell: readonly string[];
    readonly page: string;
    readonly texts: readonly TextGroup[];
}

export const FIRST_SCREENS: Readonly<Record<'app' | 'showcase', FirstScreen>> = {
    app: { shell: ['src/main.tsx', 'src/App.tsx'], page: 'src/pages/Dashboard.tsx', texts: APP_TEXTS },
    showcase: { shell: ['src/main.tsx', 'src/ShowcaseApp.tsx', 'src/components/landing/PublicPageShell.tsx'], page: 'src/pages/Landing.tsx', texts: SITE_TEXTS },
};
