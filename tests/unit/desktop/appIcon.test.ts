import { describe, expect, it } from 'vitest';
import { MAX_ICON_DATA_URL_LENGTH, isIconDataUrl } from '../../../desktop/lib/appIcon.mjs';

describe('desktop app icon (TGLA-369)', () => {
  it('accepts a small PNG data URL only', () => {
    expect(isIconDataUrl('data:image/png;base64,iVBORw0KGgo=')).toBe(true);
    expect(isIconDataUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBe(false);
    expect(isIconDataUrl('/etc/passwd')).toBe(false);
    expect(isIconDataUrl('https://example.com/icon.png')).toBe(false);
    expect(isIconDataUrl('data:image/png;base64,<script>')).toBe(false);
    expect(isIconDataUrl(null)).toBe(false);
    expect(isIconDataUrl(`data:image/png;base64,${'A'.repeat(MAX_ICON_DATA_URL_LENGTH)}`)).toBe(false);
  });
});
