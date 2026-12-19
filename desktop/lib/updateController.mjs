import {
  FETCH_TIMEOUT_MS,
  GITHUB_REPO_URL,
  LATEST_DOWNLOAD_BASE_URL,
  MAX_MANIFEST_BYTES,
  RELEASES_PAGE_URL,
  UPDATE_MANIFEST_NAME,
  UPDATE_SIGNATURE_NAME,
} from './constants.mjs';
import { applyMacUpdate, canSwapBundle, resolveBundlePath, stageMacUpdate } from './macUpdater.mjs';
import { findManifestFile, ManifestError, parseManifest, verifyManifestSignature } from './updateManifest.mjs';
import { isNewerVersion } from './version.mjs';

/**
 * Update state machine of the desktop app.
 *
 * Detection is the same everywhere: the signed manifest of the latest GitHub release. Installing depends on the platform:
 * - `standard`   Windows and Linux AppImage: electron-updater downloads and installs the new version;
 * - `mac-guided` macOS without Apple signing: our own download, checksum, swap and relaunch (macUpdater.mjs);
 * - `manual`     anything else (deb package, app in a read-only folder): opens the release page;
 * - `disabled`   development runs and builds without an update key.
 *
 * With `downloadInBackground`, a new version found by a check is downloaded and verified right away, without a click:
 * the state then becomes `ready` and the round "Update" button only restarts the app. If that download fails it stays
 * silent and the button falls back to the full install (download, then restart).
 *
 * The renderer only ever sees the plain state object below and asks for a check or an install.
 */

export const UPDATE_STATUS = Object.freeze({
  idle: 'idle',
  checking: 'checking',
  upToDate: 'upToDate',
  available: 'available',
  downloading: 'downloading',
  ready: 'ready',
  restarting: 'restarting',
  error: 'error',
});

const initialState = (strategy) => ({ status: UPDATE_STATUS.idle, strategy, version: null, progress: null, errorCode: null, checkedAt: null });

export function pickStrategy({ platform, isPackaged, hasPublicKey, execPath, appImage, canSwap = canSwapBundle }) {
  if (!isPackaged || !hasPublicKey) return 'disabled';
  if (platform === 'win32') return 'standard';
  if (platform === 'linux') return appImage ? 'standard' : 'manual';
  if (platform === 'darwin') {
    const bundle = resolveBundlePath(execPath);
    return bundle && canSwap(bundle) ? 'mac-guided' : 'manual';
  }
  return 'disabled';
}

const manifestPlatform = (platform) => ({ darwin: 'mac', win32: 'win', linux: 'linux' })[platform] ?? null;
const manifestKind = (platform) => ({ darwin: 'zip', win32: 'exe', linux: 'appimage' })[platform] ?? null;

async function fetchBytes(fetchImpl, url, maxBytes) {
  const response = await fetchImpl(url, { redirect: 'follow', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!response.ok) throw new ManifestError('network', `Request failed (${response.status})`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > maxBytes) throw new ManifestError('too_large', 'Response is too large');
  return bytes;
}

/**
 * @param {{
 *   currentVersion: string, platform: string, arch: string, isPackaged: boolean, publicKey: import('node:crypto').KeyObject | null,
 *   execPath: string, appImage?: string, pid: number, workRoot: string, fetchImpl?: typeof fetch,
 *   standardUpdater?: any, quitApp: () => void, openExternal: (url: string) => void, log?: (...args: unknown[]) => void,
 *   deps?: { stageMacUpdate?: Function, applyMacUpdate?: Function, canSwap?: (bundle: string) => boolean }
 * }} options
 */
export function createUpdateController({
  currentVersion,
  platform,
  arch,
  isPackaged,
  publicKey,
  execPath,
  appImage = '',
  pid,
  workRoot,
  fetchImpl = fetch,
  standardUpdater = null,
  quitApp,
  openExternal,
  log = () => {},
  downloadInBackground = false,
  deps = {},
}) {
  const stage = deps.stageMacUpdate ?? stageMacUpdate;
  const apply = deps.applyMacUpdate ?? applyMacUpdate;
  const strategy = pickStrategy({ platform, isPackaged, hasPublicKey: publicKey !== null, execPath, appImage, canSwap: deps.canSwap });

  let state = initialState(strategy);
  let manifest = null;
  let busy = false;
  /** Download of the current version, started in the background or by a click; resolves to an `apply` function. */
  let pending = null;
  let pendingVersion = null;
  let progressHooked = false;
  const listeners = new Set();

  const setState = (patch) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener(state);
  };

  async function loadManifest() {
    const [bytes, signature] = await Promise.all([
      fetchBytes(fetchImpl, `${LATEST_DOWNLOAD_BASE_URL}/${UPDATE_MANIFEST_NAME}`, MAX_MANIFEST_BYTES),
      fetchBytes(fetchImpl, `${LATEST_DOWNLOAD_BASE_URL}/${UPDATE_SIGNATURE_NAME}`, 1024),
    ]);
    if (!verifyManifestSignature(bytes, signature.toString('utf8'), publicKey)) {
      throw new ManifestError('signature', 'Manifest signature is not valid');
    }
    return parseManifest(bytes);
  }

  async function check({ manual = false } = {}) {
    if (strategy === 'disabled' || busy) return state;
    if ([UPDATE_STATUS.downloading, UPDATE_STATUS.ready, UPDATE_STATUS.restarting].includes(state.status)) return state;
    busy = true;
    if (manual) setState({ status: UPDATE_STATUS.checking, errorCode: null });
    try {
      const latest = await loadManifest();
      const expectedFile = findManifestFile(latest, { platform: manifestPlatform(platform), arch, kind: manifestKind(platform) });
      const newer = isNewerVersion(latest.version, currentVersion);
      manifest = latest;
      if (newer && (expectedFile || strategy === 'manual')) {
        setState({ status: UPDATE_STATUS.available, version: latest.version, errorCode: null, checkedAt: new Date().toISOString() });
        if (downloadInBackground && strategy !== 'manual') prepareInBackground();
      } else {
        setState({ status: UPDATE_STATUS.upToDate, version: null, errorCode: null, checkedAt: new Date().toISOString() });
      }
    } catch (error) {
      log('update check failed', error?.code ?? error?.name);
      // A background check that fails (offline, rate limit) stays silent; only a manual check reports it
      if (manual) setState({ status: UPDATE_STATUS.error, errorCode: error?.code ?? 'network' });
      else if (state.status === UPDATE_STATUS.checking) setState({ status: UPDATE_STATUS.idle });
    } finally {
      busy = false;
    }
    return state;
  }

  /** Downloads and verifies the update; returns the function that installs it and restarts. */
  async function downloadStandard(onProgress) {
    if (!standardUpdater) throw new ManifestError('unsupported', 'No updater available');
    if (!progressHooked) {
      standardUpdater.on('download-progress', (info) => onProgress(Math.min(1, Math.max(0, info.percent / 100))));
      progressHooked = true;
    }
    await standardUpdater.checkForUpdates();
    await standardUpdater.downloadUpdate();
    return () => standardUpdater.quitAndInstall(true, true);
  }

  async function downloadMac(onProgress) {
    const file = findManifestFile(manifest, { platform: 'mac', arch, kind: 'zip' });
    if (!file) throw new ManifestError('invalid', 'No update for this Mac');
    const staged = await stage({ manifest, file, workRoot, fetchImpl, onProgress });
    return () => {
      apply({ pid, currentBundlePath: resolveBundlePath(execPath), newBundlePath: staged.newBundlePath, workDir: staged.workDir });
      quitApp();
    };
  }

  /** One download per version, shared by the background start and a click. */
  function download() {
    if (pending && pendingVersion === state.version) return pending;
    pendingVersion = state.version;
    const onProgress = (progress) => setState({ progress });
    pending = (strategy === 'standard' ? downloadStandard(onProgress) : downloadMac(onProgress)).catch((error) => {
      pending = null;
      pendingVersion = null;
      throw error;
    });
    return pending;
  }

  function prepareInBackground() {
    download()
      .then(() => {
        if (state.status === UPDATE_STATUS.available) setState({ status: UPDATE_STATUS.ready, progress: 1 });
      })
      .catch((error) => {
        // Silent: the button still offers the full install
        log('background update download failed', error?.code ?? error?.name);
        if (state.status === UPDATE_STATUS.available) setState({ progress: null });
      });
  }

  async function install() {
    const ready = state.status === UPDATE_STATUS.ready;
    if ((!ready && state.status !== UPDATE_STATUS.available) || !manifest) return state;
    if (strategy === 'manual') {
      openExternal(RELEASES_PAGE_URL);
      return state;
    }
    if (!ready) setState({ status: UPDATE_STATUS.downloading, progress: state.progress ?? 0, errorCode: null });
    try {
      const applyUpdate = await download();
      setState({ status: UPDATE_STATUS.restarting, progress: 1 });
      applyUpdate();
    } catch (error) {
      log('update install failed', error?.code ?? error?.name);
      // Whatever went wrong, the user is never stuck: the release page has the installer
      setState({ status: UPDATE_STATUS.error, errorCode: error?.code ?? 'install', progress: null });
    }
    return state;
  }

  return {
    getState: () => state,
    check,
    install,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    openReleasePage: () => openExternal(RELEASES_PAGE_URL),
    repoUrl: GITHUB_REPO_URL,
  };
}
