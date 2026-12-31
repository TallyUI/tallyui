import type { StoreClock, SyncContext } from '@tallyui/core';

/**
 * The store's own time: the `Date` header of `GET <base>/status`. `undefined` when the store can't be read or a browser
 * may not read the header; it never throws.
 */
export async function wooStoreClock(context: SyncContext): Promise<StoreClock | undefined> {
  try {
    const response = await (context.fetch ?? globalThis.fetch)(`${context.baseUrl}/status`, {
      method: 'GET', headers: context.headers, signal: context.signal,
    });
    const at = response.ok ? Date.parse(response.headers.get('Date') ?? '') : NaN;
    return Number.isNaN(at) ? undefined : { at: new Date(at).toISOString() };
  } catch {
    return undefined;
  }
}
