/**
 * What the demo account shows where nothing is stored (TGLA-443). Its data is only downloaded for that account, by the
 * sign-in (authService): it is there before the first screen, and never for a real account.
 */
import { orReload } from './storage/chunkReload';

type DemoData = typeof import('./mockData.all');

let data: DemoData | null = null;

export async function loadDemoData(): Promise<void> {
    data ??= await orReload(await import('./mockData.all'));
}

/** Null until the demo account is opened. */
export const demoData = (): DemoData | null => data;
