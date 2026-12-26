import { noResponse, type RegisterInfo, type SyncContext } from '@tallyui/core';
import { wooMinorFromDecimal } from './commands/transport';
import { isDefaultStore, wooStores } from './row-store';
import { throwIfUnauthorized } from './unauthorized';

/** The store currency (`stores[0].currency`), upper-cased. */
export async function wooStoreCurrency(context: SyncContext): Promise<string> {
  return (await wooStores(context)).currency;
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

/**
 * WCPOS 2.0's registers (`GET registers`); `[]` below 2.0 (no route). Each register is read against its own store: the
 * float and the counters only when that store's currency is the till's, else absent with `currencyMismatch` (#3335).
 */
export async function wooListRegisters(context: SyncContext): Promise<RegisterInfo[]> {
  const init = { method: 'GET', headers: context.headers, signal: context.signal };
  const response = await (context.fetch ?? globalThis.fetch)(`${context.baseUrl}/registers`, init).catch(noResponse);
  throwIfUnauthorized(response, 'registers');
  if (response.status === 404) return [];
  if (!response.ok) throw new Error(`WooCommerce registers: HTTP ${response.status}`);

  // Only once the route answered, so a store without it never needs `stores`.
  const stores = await wooStores(context);
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new Error('WooCommerce registers: expected an array');
  // Every register, whatever its store: multi-store selection (AUDIT 213) is out of scope.
  const registers: RegisterInfo[] = [];
  for (const row of rows) {
    if (typeof row?.id !== 'string' || row.id === '' || typeof row.name !== 'string' || row.name === '') {
      console.warn('WooCommerce registers: skipping a register without an id or name');
      continue;
    }
    const { store, mismatch } = await stores.of(row.store_id);
    const float = !mismatch && typeof row.default_float === 'string' ? wooMinorFromDecimal(row.default_float, stores.currency) : undefined;
    const counters = mismatch ? undefined : wooRegisterCounters(row, stores.currency);
    // WCPOS sets the close time per store; core reads it per register.
    const closeTime = store?.expected_close_time;
    registers.push({
      id: row.id,
      name: row.name,
      ...(isDefaultStore(row.store_id) ? {} : { storeId: String(row.store_id) }),
      ...(float !== undefined ? { defaultFloatMinor: float } : {}),
      ...(typeof closeTime === 'string' && /^\d{2}:\d{2}$/.test(closeTime) ? { expectedCloseTime: closeTime } : {}),
      ...(counters ? { counters } : {}),
      ...(mismatch ? { currencyMismatch: mismatch } : {}),
    });
  }
  return registers;
}
