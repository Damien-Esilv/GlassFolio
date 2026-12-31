import { appStorage } from '../storage/appStorage';
import { CONNECTIONS_STORAGE_KEY } from '../storage/storageKeys';

/** Whether the user connected a source, without loading what talks to the sources (TGLA-443). */
export const hasConnections = (): boolean => (appStorage.getItem(CONNECTIONS_STORAGE_KEY) ?? '[]') !== '[]';
