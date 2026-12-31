import type { StoreClock, SyncContext } from '@tallyui/core';

import { CAPABILITIES_PATH } from './capabilities';

/** ISO 8601 with a zone, on a day that exists: `Date.parse` alone takes other forms, and rolls 30 February over. */
function isStoreTime(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const day = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.exec(value)?.[1];
  return !!day && !Number.isNaN(Date.parse(value)) && new Date(day).toISOString().startsWith(day);
}

/** The store's own time (`storeTime` of the plugin's info route). `undefined` when it gives none that can be used; it never throws. */
export async function vendureStoreClock(context: SyncContext): Promise<StoreClock | undefined> {
  try {
    const response = await (context.fetch ?? globalThis.fetch)(`${context.baseUrl}${CAPABILITIES_PATH}`, {
      method: 'GET', cache: 'no-store', headers: context.headers, signal: context.signal,
    });
    if (!response.ok) return undefined;
    const at: unknown = (await response.json())?.storeTime;
    return isStoreTime(at) ? { at, refusesAhead: true } : undefined;
  } catch {
    return undefined;
  }
}
