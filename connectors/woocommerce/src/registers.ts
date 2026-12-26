import { noResponse, type RegisterInfo, type SyncContext } from '@tallyui/core';
import { wooMinorFromDecimal } from './commands/transport';
import { throwIfUnauthorized } from './unauthorized';

/** The first store from `GET stores` and its currency, upper-cased. */
async function wooFirstStore(context: SyncContext): Promise<{ currency: string; store: Record<string, unknown> }> {
  const init = { method: 'GET', headers: context.headers, signal: context.signal };
  const storesResponse = await (context.fetch ?? globalThis.fetch)(`${context.baseUrl}/stores`, init).catch(noResponse);
  throwIfUnauthorized(storesResponse, 'stores');
  if (!storesResponse.ok) throw new Error(`WooCommerce stores: HTTP ${storesResponse.status}`);
  const stores = await storesResponse.json();
  if (!Array.isArray(stores) || stores.length === 0) throw new Error('WooCommerce stores: expected a non-empty array');
  // The first store only: a Pro multi-store site whose stores differ in currency is parsed with stores[0]'s digits (#1129 item 5; multi-store selection is AUDIT 213).
  const store = stores[0];
  if (typeof store?.currency !== 'string') throw new Error('WooCommerce stores: expected a currency');
  return { currency: store.currency.toUpperCase(), store };
}

/** The store currency (`stores[0].currency`), upper-cased. */
export async function wooStoreCurrency(context: SyncContext): Promise<string> {
  return (await wooFirstStore(context)).currency;
}

/**
 * The `counters` of a WCPOS register row (`GET registers` and `GET registers/<id>`) in the currency's minor units;
 * undefined unless all three read, so the till never takes a part of them.
 */
export function wooRegisterCounters(row: unknown, currency: string): RegisterInfo['counters'] {
  const counters = (row as { counters?: Record<string, unknown> | null } | null | undefined)?.counters;
  const lastClosureNumber = counters?.last_closure_number;
  const [sales, refunds] = [counters?.perpetual_sales_total, counters?.perpetual_refunds_total]
    .map((total) => typeof total === 'string' ? wooMinorFromDecimal(total, currency) : undefined);
  if (typeof lastClosureNumber !== 'number' || !Number.isSafeInteger(lastClosureNumber) || lastClosureNumber < 0
    || sales === undefined || refunds === undefined) return undefined;
  return { lastClosureNumber, perpetualSalesTotalMinor: sales, perpetualRefundsTotalMinor: refunds };
}

/** WCPOS 2.0's registers (`GET registers`), with the float in the store currency's minor units; `[]` below 2.0 (no route). */
export async function wooListRegisters(context: SyncContext): Promise<RegisterInfo[]> {
  const init = { method: 'GET', headers: context.headers, signal: context.signal };
  const response = await (context.fetch ?? globalThis.fetch)(`${context.baseUrl}/registers`, init).catch(noResponse);
  throwIfUnauthorized(response, 'registers');
  if (response.status === 404) return [];
  if (!response.ok) throw new Error(`WooCommerce registers: HTTP ${response.status}`);

  // Only once the route answered, so a store without it never needs `stores`.
  const { currency, store } = await wooFirstStore(context);
  // WCPOS sets the close time per store; core reads it per register.
  const closeTime = typeof store.expected_close_time === 'string' && /^\d{2}:\d{2}$/.test(store.expected_close_time)
    ? store.expected_close_time : undefined;
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new Error('WooCommerce registers: expected an array');
  // Every register, whatever its store_id: multi-store selection (AUDIT 213) is out of scope.
  const registers: RegisterInfo[] = [];
  for (const row of rows) {
    if (typeof row?.id !== 'string' || row.id === '' || typeof row.name !== 'string' || row.name === '') {
      console.warn('WooCommerce registers: skipping a register without an id or name');
      continue;
    }
    const float = typeof row.default_float === 'string' ? wooMinorFromDecimal(row.default_float, currency) : undefined;
    const counters = wooRegisterCounters(row, currency);
    registers.push({
      id: row.id,
      name: row.name,
      ...(float !== undefined ? { defaultFloatMinor: float } : {}),
      ...(closeTime !== undefined ? { expectedCloseTime: closeTime } : {}),
      ...(counters ? { counters } : {}),
    });
  }
  return registers;
}
