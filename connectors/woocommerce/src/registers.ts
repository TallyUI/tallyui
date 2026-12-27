import { ConnectorUnauthorizedError, type RegisterInfo, type SyncContext } from '@tallyui/core';
import { wooMinorFromDecimal } from './commands/transport';
import { isDefaultStore, noteProStores, storeCurrency, wooGet, wooStores } from './row-store';
import { throwIfUnauthorized } from './unauthorized';

/** The store currency (`stores[0].currency`), upper-cased. */
export async function wooStoreCurrency(context: SyncContext): Promise<string> {
  return (await wooStores(context)).currency;
}

/**
 * The `counters` of a WCPOS register row (`GET registers` and `GET registers/<id>`) in the currency's minor units;
 * undefined unless all three read, so the till never takes a part of them. Without a currency, the number alone.
 */
export function wooRegisterCounters(row: unknown, currency?: string): RegisterInfo['counters'] {
  const counters = (row as { counters?: Record<string, unknown> | null } | null | undefined)?.counters;
  const lastClosureNumber = counters?.last_closure_number;
  if (typeof lastClosureNumber !== 'number' || !Number.isSafeInteger(lastClosureNumber) || lastClosureNumber < 0) return undefined;
  if (currency === undefined) return { lastClosureNumber };
  const [sales, refunds] = [counters?.perpetual_sales_total, counters?.perpetual_refunds_total]
    .map((total) => typeof total === 'string' ? wooMinorFromDecimal(total, currency) : undefined);
  if (sales === undefined || refunds === undefined) return undefined;
  return { lastClosureNumber, perpetualSalesTotalMinor: sales, perpetualRefundsTotalMinor: refunds };
}

// A page of closing reports, and the most pages one read asks for: a register with more reports than that gives no totals.
const REPORTS_PER_PAGE = 100, REPORT_PAGES = 10;

/**
 * A register row's counters with both totals, only when every closing report of the register, 1 to its last number, is
 * there and in the till's currency; else undefined (#3335). A register that moved between stores adds up two currencies in
 * one total, and the store cuts the list to the user's own stores without saying so, so a missing number is a no.
 * `read` gives the body of a 200, or undefined.
 */
export async function wooReportedCounters(row: unknown, registerId: string, currency: string,
  read: (path: string) => Promise<unknown>): Promise<RegisterInfo['counters']> {
  const counters = wooRegisterCounters(row, currency);
  if (!counters || counters.lastClosureNumber > REPORTS_PER_PAGE * REPORT_PAGES) return undefined;
  const last = counters.lastClosureNumber, seen = new Set<number>();
  for (let page = 1; last > 0 && page <= REPORT_PAGES; page++) {
    const reports = await read(`closures?register_id=${encodeURIComponent(registerId)}&_fields=number,breakdowns.currency&per_page=${REPORTS_PER_PAGE}&page=${page}`);
    if (!Array.isArray(reports)) return undefined;
    for (const report of reports) {
      const number = report?.number;
      if (!Number.isInteger(number) || number < 1 || number > last || storeCurrency(report.breakdowns) !== currency.toUpperCase()) return undefined;
      seen.add(number);
    }
    if (reports.length < REPORTS_PER_PAGE) break;
  }
  return seen.size === last ? counters : undefined;
}

/** `registerTotals`: the counters of one register with both totals, or undefined when they may not be taken. */
export async function wooRegisterTotals(context: SyncContext, registerId: string): Promise<RegisterInfo['counters']> {
  const read = async (path: string): Promise<unknown> => {
    const response = await wooGet(context, path);
    if (response.status === 401) throwIfUnauthorized(response, path);
    return response.status === 200 ? response.json() : undefined;
  };
  try {
    const row = await read(`registers/${encodeURIComponent(registerId)}`) as { store_id?: unknown } | null | undefined;
    if (!row) return undefined;
    const stores = await wooStores(context);
    if (stores.pro(row.store_id)) noteProStores(context.baseUrl);
    if ((await stores.of(row.store_id)).mismatch) return undefined;
    return await wooReportedCounters(row, registerId, stores.currency, read);
  } catch (error) {
    if (error instanceof ConnectorUnauthorizedError && error.status === 401) throw error;
    return undefined;
  }
}

/**
 * WCPOS 2.0's registers (`GET registers`); `[]` below 2.0 (no route). Each register is read against its own store: the
 * float only when that store's currency is the till's. The closure number is always there, except when the store works in
 * another currency; the running totals only at a site without Pro stores (#3335, `registerTotals` reads the others).
 */
export async function wooListRegisters(context: SyncContext): Promise<RegisterInfo[]> {
  const response = await wooGet(context, 'registers');
  throwIfUnauthorized(response, 'registers');
  if (response.status === 404) return [];
  if (!response.ok) throw new Error(`WooCommerce registers: HTTP ${response.status}`);

  // Only once the route answered, so a store without it never needs `stores`.
  const stores = await wooStores(context);
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new Error('WooCommerce registers: expected an array');
  // Settled for the whole answer first, so a register without a store reads the same wherever it stands in the list.
  const pro = rows.some((row) => stores.pro(row?.store_id));
  if (pro) noteProStores(context.baseUrl);
  // Every register, whatever its store: multi-store selection (AUDIT 213) is out of scope.
  const registers: RegisterInfo[] = [];
  for (const row of rows) {
    if (typeof row?.id !== 'string' || row.id === '' || typeof row.name !== 'string' || row.name === '') {
      console.warn('WooCommerce registers: skipping a register without an id or name');
      continue;
    }
    const { store, mismatch } = await stores.of(row.store_id);
    const float = !mismatch && typeof row.default_float === 'string' ? wooMinorFromDecimal(row.default_float, stores.currency) : undefined;
    const counters = mismatch === 'other' ? undefined : wooRegisterCounters(row, mismatch || pro ? undefined : stores.currency);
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
