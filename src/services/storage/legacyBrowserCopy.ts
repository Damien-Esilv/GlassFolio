/**
 * The other vault a browser may still hold in local mode (Epic E33): when it differs from the local server's vault it
 * is never merged, and the user is told. These actions let them keep a copy of it, then remove it.
 */
import { getLocalVaultProvider } from './storageFactory';
import { saveText } from '../files/saveBlob';

/** Downloads the browser copy as it is stored, still encrypted. False when there is nothing to download. */
export function downloadLegacyBrowserCopy(): boolean {
    const content = getLocalVaultProvider()?.exportBrowserCopy() ?? null;
    if (content === null) return false;
    const day = new Date().toISOString().slice(0, 10);
    saveText(content, 'application/json', `glassfolio-browser-vault-copy-${day}.json`);
    return true;
}

/** Removes the browser copy for good; the server vault is untouched. Returns how many entries were removed. */
export function discardLegacyBrowserCopy(): number {
    return getLocalVaultProvider()?.discardBrowserCopy() ?? 0;
}
