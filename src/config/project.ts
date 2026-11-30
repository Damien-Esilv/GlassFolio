/**
 * project.ts
 *
 * Public project coordinates used by the showcase and the self-hosting guide.
 * Single source of truth for the GitHub repository and the Docker quick start.
 */

import { getAppTarget } from './deployment';

/** Maintainer profile (also cited in the legal notice). */
export const GITHUB_PROFILE_URL = 'https://github.com/Damien-Esilv';

export const GITHUB_REPO_URL = `${GITHUB_PROFILE_URL}/GlassFolio`;

/** README section that documents Docker self-hosting (GitHub heading anchor). */
export const GITHUB_README_DOCKER_URL = `${GITHUB_REPO_URL}#-self-hosting-with-docker`;

export const GITHUB_LICENSE_URL = `${GITHUB_REPO_URL}/blob/main/LICENSE`;

/** Default host port in local / Docker self-hosted mode (`GLASSFOLIO_PORT`). */
export const SELF_HOST_DEFAULT_PORT = '3780';

/** Address the container answers on with the default `docker/docker.env`. */
export const SELF_HOST_DEFAULT_URL = `http://localhost:${SELF_HOST_DEFAULT_PORT}`;

/** Default port of the standalone MCP bridge (`glassfolio-mcp serve` / `GLASSFOLIO_MCP_PORT`). */
export const MCP_BRIDGE_DEFAULT_PORT = '47831';

/** Address the standalone MCP bridge listens on by default. */
export const STANDALONE_BRIDGE_DEFAULT_URL = `http://127.0.0.1:${MCP_BRIDGE_DEFAULT_PORT}`;

/**
 * Self-hosted images published on GitHub Container Registry by each release (TGLA-265,
 * .github/workflows/docker-publish.yml): the app and its French banks worker, each for amd64 and arm64.
 */
export const GHCR_IMAGES = {
  app: 'ghcr.io/damien-esilv/glassfolio',
  woob: 'ghcr.io/damien-esilv/glassfolio-woob',
} as const;

/** Page of a published image on GitHub (versions, digests, platforms). */
export const ghcrPackageUrl = (image: string): string => `${GITHUB_REPO_URL}/pkgs/container/${image.split('/').pop()}`;

/** docker/compose.yaml, attached to every release */
export const DOCKER_COMPOSE_RELEASE_URL = `${GITHUB_REPO_URL}/releases/latest/download/compose.yaml`;

/** Commands, in order, that bring up the self-hosted app from the published images (no clone, no Node.js). */
export const DOCKER_QUICKSTART_COMMANDS: readonly string[] = [
  'mkdir glassfolio && cd glassfolio',
  `curl -fsSLO ${DOCKER_COMPOSE_RELEASE_URL}`,
  'docker compose up -d',
];

/** The same, building both images from the repository (`docker:up` runs the network guard first). */
export const DOCKER_SOURCE_COMMANDS: readonly string[] = [
  `git clone ${GITHUB_REPO_URL}.git`,
  'cd GlassFolio',
  'npm run docker:up',
];

/**
 * Path of a public page inside the current build: the showcase build serves it at the root,
 * the unified build (dev / single deploy) under `/welcome`.
 */
export function buildPublicPagePath(path: string): string {
  return getAppTarget() === 'showcase' ? path : `/welcome${path}`;
}

/** Official sites of the automatic sync providers, linked from the public pages (plain links, never called by the app). */
export const SNAPTRADE_SITE_URL = 'https://snaptrade.com';
export const WOOB_SITE_URL = 'https://woob.tech';
