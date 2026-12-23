/**
 * Saves a file the app built (CSV, JSON, PDF) through the browser's download. In the desktop app the same download
 * opens Electron's "Save as" dialog, so one helper serves both.
 *
 * The object URL is revoked after a short pause: revoking it right after `click()` can cancel the download in
 * Safari and in Electron, which read the URL asynchronously.
 */
const REVOKE_DELAY_MS = 30_000;

export function saveBlob(blob: Blob, fileName: string): void {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.rel = 'noopener';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
}

/** Text content (CSV, JSON) saved as a file. */
export function saveText(content: string, mimeType: string, fileName: string): void {
    saveBlob(new Blob([content], { type: mimeType }), fileName);
}
