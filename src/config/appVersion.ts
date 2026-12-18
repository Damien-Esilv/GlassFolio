/**
 * Version of this build (Epic E44 — TGLA-324). Kept equal to package.json by a test, so a release that bumps one
 * without the other fails CI. Docker and the desktop app compare it to the latest GitHub release.
 */
export const APP_VERSION = '1.1.0';

/** Latest published release of the repository: public, no token needed, 60 calls an hour per address. */
export const GITHUB_LATEST_RELEASE_API = 'https://api.github.com/repos/Damien-Esilv/GlassFolio/releases/latest';

/** A self-hosted installation asks GitHub at most this often; the answer is cached on the device in between. */
export const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
