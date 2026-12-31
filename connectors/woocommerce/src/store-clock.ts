import type { StoreClock, SyncContext } from '@tallyui/core';

/**
 * The store's own time: the `Date` header of `GET <base>/status`. `undefined` when the store can't be read or a browser
 * may not read the header; it never throws.
 */
export async function wooStoreClock(context: SyncContext): Promise<StoreClock | undefined> {
  try {
    // A CDN or page cache may ignore no-store but keeps another address apart; WordPress ignores the unknown query.
    const response = await (context.fetch ?? globalThis.fetch)(`${context.baseUrl}/status?_=${Date.now()}`, {
      method: 'GET', cache: 'no-store', headers: context.headers, signal: context.signal,
    });
    const at = response.ok ? Date.parse(response.headers.get('Date') ?? '') : NaN;
    return Number.isNaN(at) ? undefined : { at: new Date(at).toISOString() };
  } catch {
    return undefined;
  }
}
