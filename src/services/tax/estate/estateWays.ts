/**
 * The directory of what the law allows (Epic E60 — TGLA-437): each country writes its own list, with the effort each
 * solution takes, what it means giving, and the law behind it.
 */
import { legalSource } from '../registry/loadRegistry';
import type { RegistryEntry } from '../registry/schema';
import type { EstateWay } from './estate';

/** Writes one solution of a country; `source`: where its registry says the rule is. */
export const wayIn = (entry: RegistryEntry) =>
    (id: string, topic: EstateWay['topic'], effort: EstateWay['effort'], giving: EstateWay['giving'], source: string, more: Pick<EstateWay, 'params' | 'period' | 'afterDeath' | 'kinds'> = {}): EstateWay =>
        ({ id, topic, effort, giving, ...more, ...legalSource(entry, source) });
