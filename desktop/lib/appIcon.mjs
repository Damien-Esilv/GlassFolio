/** The icon the page may ask for (logo in the theme colour): a small PNG data URL, never a path or an address. */
export const MAX_ICON_DATA_URL_LENGTH = 400_000;

export const isIconDataUrl = (value) =>
  typeof value === 'string' && value.length <= MAX_ICON_DATA_URL_LENGTH && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
