// Woo 24: the store's Z closures against WCPOS 2.0.4 (API/V2/Closures_Controller.php, Services/Closure_Store.php), ADR-093.
import { ConnectorUnauthorizedError, countNoteOf, minorUnitDigits, noResponse, type ClosureReads, type Correction, type StoreClosure, type SyncContext } from '@tallyui/core';
import { wooDecimal, wooSignedMinor } from './commands/register-transport';
import { noteProStores, sawProStores, storeCurrency, wooStores, type CurrencyMismatch, type WooStores } from './row-store';
import { withholdMixedTotals, wooRead } from './running-totals';
import { throwIfUnauthorized } from './unauthorized';

type Row = Record<string, unknown>;

// Closure_Store::tenders (v2.0.4 Services/Closure_Store.php:537-551).
const TENDER_KEY = /^[a-zA-Z0-9_-]{1,191}$/;
// Closure_Store ROW times are `YYYY-MM-DD HH:MM:SS` in UTC (Closure_Store.php:37-76).
const STORE_TIME = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/;

const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);
const unexpected = () => new Error('WooCommerce closures: unexpected body');

function request(context: SyncContext, path: string, body?: Record<string, unknown>): Promise<Response> {
  const init: RequestInit = body
    ? { method: 'POST', headers: { 'Content-Type': 'application/json', ...context.headers }, body: JSON.stringify(body), signal: context.signal }
    : { method: 'GET', headers: context.headers, signal: context.signal };
  return (context.fetch ?? globalThis.fetch)(`${context.baseUrl}/${path}`, init).catch(noResponse);
}

const errorCode = (response: Response): Promise<string | undefined> =>
  response.json().then((body) => (typeof body?.code === 'string' ? body.code : undefined), () => undefined);

function amount(value: unknown, currency: string, field: string): number {
  const minor = wooSignedMinor(value, currency);
  if (minor === undefined) throw new Error(`WooCommerce closures: bad amount ${field}`);
  return minor;
}

function tenders(value: unknown, currency: string, field: string): Record<string, number> {
  // PHP encodes an empty tender map as `[]`.
  if (Array.isArray(value) && value.length === 0) return {};
  if (!isRow(value)) throw new Error(`WooCommerce closures: bad amount ${field}`);
  return Object.fromEntries(Object.entries(value).map(([tender, text]) => [tender, amount(text, currency, `${field}.${tender}`)]));
}

// WCPOS v2 closure-stats.tsx:29-30 prefers counted to expected; Receipt_Data_Builder.php:189-190 treats a non-array float as empty.
function openingFloat(breakdowns: unknown, currency: string): StoreClosure['openingFloat'] {
  if (!isRow(breakdowns) || !isRow(breakdowns.opening_float)) return undefined;
  const float = breakdowns.opening_float;
  const counted = wooSignedMinor(float.counted, currency);
  const expected = wooSignedMinor(float.expected, currency);
  if (counted === undefined && expected === undefined) return undefined;
  return { ...(counted !== undefined ? { counted } : {}), ...(expected !== undefined ? { expected } : {}) };
}

const storeTime = (value: string) => value.replace(STORE_TIME, '$1T$2Z');

// Correction rows: Closure_Store::corrections_for (v2.0.4 Closure_Store.php:402-416). `money` false leaves every figure out.
function toCorrection(row: unknown, currency: string, money: boolean): Correction {
  if (!isRow(row) || typeof row.id !== 'number' || !isRow(row.actor) || !isRow(row.figures)) throw unexpected();
  const figures: Correction['figures'] = {};
  for (const key of ['expected_delta', 'counted', 'variance'] as const)
    if (money && row.figures[key] != null) figures[key] = tenders(row.figures[key], currency, key);
  for (const key of ['cash_delta', 'sales_delta', 'refunds_delta'] as const)
    if (money && row.figures[key] != null) figures[key] = amount(row.figures[key], currency, key);
  const approver = isRow(row.approver) ? { id: String(row.approver.id), name: String(row.approver.name) } : null;
  return {
    id: row.id, type: row.type as Correction['type'], created_at: row.created_at as string,
    actor: { id: String(row.actor.id), name: String(row.actor.name) }, approver, reason: row.reason as string, figures,
  };
}

// Closure rows: Closure_Store ROW and INTEGERS (v2.0.4 Closure_Store.php:37-79). visible() (Closures_Controller.php:109-121)
// removes the figures a blind cashier may not see, so an absent or null key leaves its field absent, never 0.
// With a `mismatch` no figure is the till's money, so every one is left out the same way.
function toClosure(row: unknown, currency: string, mismatch: CurrencyMismatch | undefined): StoreClosure {
  if (!isRow(row) || typeof row.id !== 'string' || typeof row.register_id !== 'string' || typeof row.session_id !== 'string'
    || typeof row.number !== 'number' || typeof row.opened_at_gmt !== 'string' || typeof row.closed_at_gmt !== 'string') throw unexpected();
  const closure: StoreClosure = {
    id: row.id, number: row.number, registerId: row.register_id, sessionId: row.session_id,
    reason: typeof row.reason === 'string' ? row.reason : 'end_of_day',
    openedAt: storeTime(row.opened_at_gmt), closedAt: storeTime(row.closed_at_gmt),
    printCount: typeof row.print_count === 'number' ? row.print_count : 0,
    unsyncedCount: typeof row.unsynced_count === 'number' ? row.unsynced_count : 0,
  };
  const map = (key: string) => (mismatch || row[key] == null ? undefined : tenders(row[key], currency, key));
  const total = (key: string) => (mismatch || row[key] == null ? undefined : amount(row[key], currency, key));
  // Closure_Store.php:819-820 supplies the name; blind rows have no breakdowns (Closures_Controller.php:120).
  const closerName = isRow(row.breakdowns) && isRow(row.breakdowns.labels) ? row.breakdowns.labels.closed_by_name : undefined;
  const optional: Partial<StoreClosure> = {
    storeId: typeof row.store_id === 'number' ? String(row.store_id) : undefined,
    businessDay: typeof row.business_day === 'string' ? row.business_day : undefined,
    closedBy: typeof row.closed_by === 'number' && Number.isInteger(row.closed_by) && row.closed_by > 0
      ? { id: String(row.closed_by), ...(typeof closerName === 'string' && closerName !== '' ? { name: closerName } : {}) } : undefined,
    openingFloat: mismatch ? undefined : openingFloat(row.breakdowns, currency),
    countNote: isRow(row.breakdowns) ? countNoteOf(row.breakdowns.variance_note) : undefined,
    printedAt: typeof row.printed_at_gmt === 'string' ? storeTime(row.printed_at_gmt) : undefined,
    lastPrintedAt: typeof row.last_printed_at_gmt === 'string' ? storeTime(row.last_printed_at_gmt) : undefined,
    expected: map('expected'), tillExpected: map('till_expected'), counted: map('counted'), variance: map('variance'),
    periodSalesTotalMinor: total('period_sales_total'), periodRefundsTotalMinor: total('period_refunds_total'),
    perpetualSalesTotalMinor: total('perpetual_sales_total'), perpetualRefundsTotalMinor: total('perpetual_refunds_total'),
    unsyncedTotalMinor: total('unsynced_total'),
    correctionsCount: typeof row.corrections_count === 'number' ? row.corrections_count : undefined,
    corrections: Array.isArray(row.corrections) ? row.corrections.map((correction) => toCorrection(correction, currency, !mismatch)) : undefined,
    currencyMismatch: mismatch,
  };
  for (const [key, value] of Object.entries(optional)) if (value !== undefined) Object.assign(closure, { [key]: value });
  return closure;
}

/**
 * Why a report's figures are not the till's money; undefined when they are. The currency the store wrote into the report
 * (Closure_Store.php:757, v2.0.11) decides. A blind user's row and an old one have none: then only a list with one
 * currency and the report's own store tell it.
 */
async function mismatchOf(row: unknown, stores: WooStores): Promise<CurrencyMismatch | undefined> {
  if (!isRow(row)) return undefined; // toClosure refuses it.
  const written = isRow(row.breakdowns) ? storeCurrency(row.breakdowns) : undefined;
  if (written !== undefined) return written === stores.currency ? undefined : 'other';
  return stores.oneCurrency ? (await stores.of(row.store_id)).mismatch : 'unknown';
}

/**
 * The rows of one answer. At a site with Pro stores a register may have moved between them, so its reports are asked for
 * their currency before a running total is given. `printed`: the print is counted, so a 401 only leaves money out.
 */
async function readClosures(context: SyncContext, rows: unknown[], stores: WooStores, printed = false): Promise<StoreClosure[]> {
  const closures = await Promise.all(rows.map(async (row) => {
    const mismatch = mismatchOf(row, stores);
    return toClosure(row, stores.currency, await (printed ? mismatch.catch(() => 'unknown' as const) : mismatch));
  }));
  // Settled for the whole answer first, so a report without a store reads the same wherever it stands in the list.
  if (rows.some((row) => stores.pro((row as Row).store_id))) noteProStores(context.baseUrl);
  if (!sawProStores(context.baseUrl)) return closures;
  const read = wooRead(context);
  await withholdMixedTotals(context, closures, stores.currency, printed ? (path) => read(path).catch(() => undefined) : read);
  return closures;
}

/** A closures read: the parsed body, or `null` for a 404. */
async function read(context: SyncContext, path: string): Promise<unknown> {
  const response = await request(context, path);
  // Reads need view_woocommerce_pos_reports (Closures_Controller.php:79-81).
  throwIfUnauthorized(response, 'closures');
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`WooCommerce closures: HTTP ${response.status}`);
  return response.json().catch(() => { throw unexpected(); });
}

// The route is read before `stores`, so a store without it never needs `stores`; recount passes the stores it holds.
async function getClosure(context: SyncContext, id: string, stores?: WooStores): Promise<StoreClosure | null> {
  const body = await read(context, `closures/${encodeURIComponent(id)}`);
  return body === null ? null : (await readClosures(context, [body], stores ?? await wooStores(context)))[0];
}

export const wooClosures: ClosureReads = {
  async list(context, query = {}) {
    // per_page defaults to 50 and anything above 100 is a 400 (list_args :381, Closure_Store.php:23).
    const perPage = Math.min(query.perPage ?? 50, 100);
    const params = new URLSearchParams();
    if (query.registerId !== undefined) params.set('register_id', query.registerId);
    if (query.after !== undefined) params.set('after', query.after);
    if (query.before !== undefined) params.set('before', query.before);
    if (query.page !== undefined) params.set('page', String(query.page));
    params.set('per_page', String(perPage));
    // Below 2.0 the store has no closures route (404).
    const body = await read(context, `closures?${params}`);
    if (body === null) return { items: [], hasMore: false };
    if (!Array.isArray(body)) throw unexpected();
    const stores = await wooStores(context);
    // The list sends no paging header (Closures_Controller.php:209), so a full page means there may be more.
    return { items: await readClosures(context, body, stores), hasMore: body.length === perPage };
  },

  async get(context, id) {
    // Only GET closures/{id} carries `corrections` (Closures_Controller.php:173-175).
    return getClosure(context, id);
  },

  async last(context, registerId) {
    // Needs register_id; with no closure the store answers 200 with `null` (Closures_Controller.php:187-207).
    const body = await read(context, `closures/last?${new URLSearchParams({ register_id: registerId })}`);
    return body === null ? null : (await readClosures(context, [body], await wooStores(context)))[0];
  },

  async recount(context, id, input) {
    const { correctionId, counted, reason, approval } = input;
    // The store needs `cash` and unsigned decimals under tender keys (Closure_Store::tenders, :537-551).
    if (!Object.hasOwn(counted, 'cash')
      || !Object.entries(counted).every(([tender, minor]) => TENDER_KEY.test(tender) && Number.isInteger(minor) && minor >= 0)) {
      throw new Error('WooCommerce closure recount: invalid counted');
    }
    // `counted` is in the till's currency, so nothing is posted to a report in another currency, or in one that cannot be told.
    const report = await read(context, `closures/${encodeURIComponent(id)}`).catch((error: unknown) => {
      // This user may count but not read reports (Closures_Controller.php:79-81).
      // With Pro the store takes a count only for this user's own stores (Closures_Controller.php:163, 2.0.11), the ones `stores` lists.
      if (error instanceof ConnectorUnauthorizedError && error.status === 403) return undefined;
      throw error;
    });
    if (report === null) return { refused: 'not_found' };
    const stores = await wooStores(context);
    const mismatch = report !== undefined ? toClosure(report, stores.currency, await mismatchOf(report, stores)).currencyMismatch : stores.oneCurrency ? undefined : 'unknown';
    if (mismatch) {
      throw new Error(`WooCommerce closure recount: the report's currency ${mismatch === 'other' ? "is not the till's" : 'cannot be told'}`);
    }
    const digits = minorUnitDigits(stores.currency);
    const response = await request(context, `closures/${encodeURIComponent(id)}/recount`, {
      id: correctionId,
      counted: Object.fromEntries(Object.entries(counted).map(([tender, minor]) => [tender, wooDecimal(minor, digits)])),
      reason,
      ...(approval ? { approval: { username: approval.username, password: approval.password } } : {}),
    });
    if (response.status === 200 || response.status === 201) {
      // The POST answers with the fiscal record, not the closure (Closure_Store.php:1010-1048), so read the closure back.
      // A retry with the same correctionId is safe: the fiscal table is UNIQUE(type, source_id) (Fiscal_Record_Store.php:89).
      try {
        const closure = await getClosure(context, id, stores);
        return closure ? { closure } : { refused: 'not_found' };
      } catch (error) {
        // The recount stands; this user may not read closures (Closures_Controller.php:79-81).
        if (error instanceof ConnectorUnauthorizedError && error.status === 403) return {};
        throw error;
      }
    }
    const code = await errorCode(response);
    // Refusals: permissions_check (:72-76, :92), the approval check in dispatch (:137-146),
    // lockout (Closures_Controller.php:144-147) and the body check (:178-181).
    if (response.status === 403 && code === 'rest_forbidden' && !approval) return { refused: 'approval_required' };
    if (response.status === 403 && code === 'wcpos_recount_approval_invalid') return { refused: 'approval_invalid' };
    if (response.status === 403 && code === 'wcpos_recount_approval_forbidden') return { refused: 'approval_forbidden' };
    if (response.status === 429 && code === 'wcpos_approval_locked') return { refused: 'approval_locked' };
    if (response.status === 400 && code === 'rest_invalid_param') return { refused: 'invalid' };
    if (response.status === 404) return { refused: 'not_found' };
    throwIfUnauthorized(response, 'closure recount');
    throw new Error(`WooCommerce closure recount: HTTP ${response.status}${code ? ` ${code}` : ''}`);
  },

  async markPrinted(context, id) {
    // Unlike the reads, `stores` comes first: the store counts every print (Closure_Store.php:1063), so a failed `stores` read must send no print.
    const stores = await wooStores(context);
    // Answers with the closure row after recording the print (Closures_Controller.php:156-165).
    const response = await request(context, `closures/${encodeURIComponent(id)}/print`, {});
    if (response.status === 200) {
      const row: unknown = await response.json().catch(() => { throw unexpected(); });
      return (await readClosures(context, [row], stores, true))[0];
    }
    const code = await errorCode(response);
    // A print needs manage_woocommerce_pos_cash and view_woocommerce_pos_reports (Closures_Controller.php:77-86).
    if (response.status === 403 && code === 'rest_forbidden') return { refused: 'forbidden' };
    if (response.status === 404) return { refused: 'not_found' };
    if (response.status === 401) throwIfUnauthorized(response, 'closure print');
    throw new Error(`WooCommerce closure print: HTTP ${response.status}`);
  },
};
