/**
 * The parameters of a change as the user reads them before approving it (Epic E58 — TGLA-385, E60 — TGLA-436). Every
 * parameter received is shown, a word the tool does not know as it came: nothing is approved without being seen.
 */
import i18n from 'i18next';
import type { AIParameterSummary } from '../types';

const MAX_TEXT_LENGTH = 160;
/** An empty text, or an empty list, takes something away: it is shown as such */
const NOTHING = '—';

export interface PreviewWords {
  /** What a parameter is called; `around`: what was given with it. An empty name leaves the value alone. */
  label: (key: string, parent?: string, around?: Readonly<Record<string, unknown>>) => string;
  /** What a value says; undefined: it is shown as it came */
  value: (key: string, value: unknown, parent?: string) => string | undefined;
}

const cut = (text: string): string => (text.length > MAX_TEXT_LENGTH ? `${text.slice(0, MAX_TEXT_LENGTH)}…` : text);
/** A question needs no colon */
const opening = (name: string): string => (name ? `${name}${name.endsWith('?') ? '' : ':'} ` : '');
const isGiven = (value: unknown): boolean => value !== undefined && value !== null;

export function previewText(params: Record<string, unknown>, { label, value }: PreviewWords, lng: string): AIParameterSummary[] {
  const describe = (key: string, content: unknown, parent?: string): string => {
    if (content === '') return NOTHING;
    const said = value(key, content, parent);
    if (said) return cut(said);
    if (Array.isArray(content)) return content.map(item => describe(key, item, parent)).join(', ') || NOTHING;
    if (typeof content === 'object' && content !== null) {
      const around = content as Record<string, unknown>;
      return Object.entries(around).filter(([, part]) => isGiven(part)).map(([name, part]) => `${opening(label(name, key, around))}${describe(name, part, key)}`).join(' · ') || NOTHING;
    }
    if (typeof content === 'boolean') return String(i18n.t(`ai:actionCard.${content ? 'yes' : 'no'}`, { lng }));
    return cut(String(content));
  };
  return Object.entries(params).filter(([, content]) => isGiven(content)).map(([key, content]) => ({
    label: label(key, undefined, params),
    values: Array.isArray(content) && content.length > 0 ? content.map(item => describe(key, item)) : [describe(key, content)],
  }));
}
