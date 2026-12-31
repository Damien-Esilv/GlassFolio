/**
 * AI / MCP tools of the release announcements (Epic E44 — TGLA-328), read-only:
 *   - get_release_notes: what changed in each version, from the changelog shipped with the app.
 *   - check_for_update: whether a newer version exists and how this installation gets it.
 */
import { AIToolDefinition } from '../types';
import i18n from 'i18next';
import { CHANGELOG } from '../../../constants/changelog';
import { APP_VERSION } from '../../../config/appVersion';
import { getDesktopUpdateState } from '../../desktop/desktopService';
import { SELF_HOSTED_UPDATE_COMMAND, checkSelfHostedUpdate, getUpdateChannel, type UpdateChannel } from '../../updates/updateCheckService';

interface ReleaseNote {
    version: string;
    date: string;
    title: string;
    highlights: Array<{ kind: 'new' | 'improved'; text: string }>;
}

export const getReleaseNotesTool: AIToolDefinition<{ limit?: number }, { releases: ReleaseNote[]; changelogUrl: string }> = {
    name: 'get_release_notes',
    texts: ['changelog'],
    description:
        'What changed in GlassFolio, newest version first: version, date, title and each highlight (new or improved), in the language of the interface. Read-only.',
    requiresConfirmation: false,
    parameters: {
        type: 'object',
        properties: {
            limit: { type: 'number', description: 'Number of versions, newest first. Default 3.' },
        },
    },
    execute: async (params, context) => {
        const limit = Math.min(CHANGELOG.length, Math.max(1, Math.round(Number(params?.limit) || 3)));
        const t = i18n.getFixedT(context?.language ?? (i18n.language?.startsWith('fr') ? 'fr' : 'en'), 'changelog');
        return {
            releases: CHANGELOG.slice(0, limit).map(entry => ({
                version: entry.version,
                date: entry.date,
                title: t(`entries.${entry.id}.title`),
                highlights: entry.highlights.map(highlight => ({ kind: highlight.kind, text: t(`entries.${entry.id}.highlights.${highlight.key}`) })),
            })),
            changelogUrl: '/changelog',
        };
    },
};

interface UpdateCheckResult {
    channel: UpdateChannel;
    currentVersion: string;
    updateAvailable: boolean;
    latestVersion?: string;
    releaseUrl?: string;
    howToUpdate: string;
}

export const checkForUpdateTool: AIToolDefinition<Record<string, never>, UpdateCheckResult> = {
    name: 'check_for_update',
    description:
        'Whether a newer GlassFolio version exists for this installation and how to get it. Hosted app: always up to date (new versions are live at the next page load). Desktop app: the new version downloads in the background, then the round "Restart to update" button in the header installs it. Docker: compares with the latest GitHub release; the update is the command `docker compose pull && docker compose up -d` next to the compose file. Read-only.',
    requiresConfirmation: false,
    parameters: { type: 'object', properties: {} },
    execute: async () => {
        const channel = getUpdateChannel();
        if (channel === 'cloud') {
            return { channel, currentVersion: APP_VERSION, updateAvailable: false, howToUpdate: 'Nothing to do: the hosted app runs the latest version after a page reload.' };
        }
        if (channel === 'desktop') {
            const state = await getDesktopUpdateState();
            const ready = state?.status === 'ready';
            const available = (ready || state?.status === 'available') && Boolean(state?.version);
            return {
                channel,
                currentVersion: APP_VERSION,
                updateAvailable: available,
                ...(available && state?.version ? { latestVersion: state.version } : {}),
                howToUpdate: ready
                    ? 'Already downloaded and verified: click the round "Restart to update" button at the top right.'
                    : available
                      ? 'It is downloading in the background; the round button at the top right installs it (it reads "Restart to update" once ready).'
                      : 'The app checks GitHub at launch and every few hours and downloads a new version in the background.',
            };
        }
        const release = await checkSelfHostedUpdate({ force: true });
        return {
            channel,
            currentVersion: APP_VERSION,
            updateAvailable: release !== null,
            ...(release ? { latestVersion: release.version, releaseUrl: release.url } : {}),
            howToUpdate: `Run \`${SELF_HOSTED_UPDATE_COMMAND}\` next to the compose file; the data stays in its volume.`,
        };
    },
};
