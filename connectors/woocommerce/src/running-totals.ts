// Which closing reports of a register are in the till's currency, and so whether a running total adds up one currency (#3335).
import type { StoreClosure, SyncContext } from '@tallyui/core';
import { siteOf, storeCurrency, wooGet } from './row-store';
import { throwIfUnauthorized } from './unauthorized';

/** Gives the body of a 200, or undefined. */
export type WooRead = (path: string) => Promise<unknown>;

/** Any other answer than a 200, no answer and a body that is not JSON give undefined; a 401 throws. */
export const wooRead = (context: SyncContext): WooRead => async (path) => {
  const response = await wooGet(context, path).catch(() => undefined);
  if (response?.status === 401) throwIfUnauthorized(response, path);
  return response?.status === 200 ? response.json().catch(() => undefined) : undefined;
};

// A page of closing reports, and the most pages one read asks for: a register with more unproven reports than that gives no totals.
export const REPORTS_PER_PAGE = 100, REPORT_PAGES = 10;

/** One page of a register's reports, newest first, with the currency the store wrote into each; undefined when it cannot be read or a row has no number. */
export async function wooReportPage(registerId: string, page: number, read: WooRead): Promise<{ number: number; currency?: string }[] | undefined> {
  const rows = await read(`closures?register_id=${encodeURIComponent(registerId)}&_fields=number,breakdowns.currency&per_page=${REPORTS_PER_PAGE}&page=${page}`);
  if (!Array.isArray(rows)) return undefined;
  const reports = rows.map((row) => ({ number: row?.number, currency: storeCurrency(row?.breakdowns) }));
  return reports.every(({ number }) => Number.isInteger(number) && number >= 1) ? reports : undefined;
}

/** `ok`: reports 1 to `ok` are all in the till's currency. `other`: the lowest report known to be in another one. A written report never changes, so both stay true. */
type Proven = { ok: number; other: number };
// By site, register and till currency. Only what is proven is kept: a gap or a failed read is asked again.
const proven = new Map<string, Proven>();
function provenOf(baseUrl: string, registerId: string, currency: string): Proven {
  const key = JSON.stringify([siteOf(baseUrl), registerId, currency]);
  const known = proven.get(key) ?? { ok: 0, other: Infinity };
  proven.set(key, known);
  return known;
}

/** Reads the register's reports, newest first, until `known` settles each of `numbers`, or no page can. Gives why a report that is still open is. */
async function prove(known: Proven, numbers: number[], registerId: string, currency: string, read: WooRead): Promise<(number: number) => 'unknown' | 'too_many' | 'missing_report'> {
  const own = new Set<number>(), unnamed = new Set<number>(), start = known.ok;
  // Every report from `lowest` up is in the pages read, and `below` is why the ones under it are not.
  let lowest = Infinity, below: 'unknown' | 'too_many' = 'unknown';
  for (let page = 1; numbers.some((number) => number > known.ok && number < known.other); page++) {
    if (page > REPORT_PAGES) { below = 'too_many'; break; }
    const reports = await wooReportPage(registerId, page, read);
    if (!reports) break;
    for (const report of reports) {
      lowest = Math.min(lowest, report.number);
      if (report.currency === currency) own.add(report.number);
      else if (report.currency !== undefined) known.other = Math.min(known.other, report.number);
      else unnamed.add(report.number);
    }
    while (own.has(known.ok + 1)) known.ok++;
    if (reports.length < REPORTS_PER_PAGE) lowest = 0; // The list ended.
    if (reports.length < REPORTS_PER_PAGE || reports[reports.length - 1].number <= start) break;
  }
  // The first report, from the asked one down, that was not read in the till's currency. It is above `known.ok`: the next one up is never in `own`.
  return (asked) => {
    let number = asked;
    while (own.has(number) && !unnamed.has(number)) number--;
    if (number < lowest) return below;
    return number === asked || unnamed.has(number) ? 'unknown' : 'missing_report';
  };
}

/**
 * Takes the running totals out of each report whose total does not add up reports in the till's currency alone, and says
 * why. Report N's total covers reports 1 to N of its register, so a register that moved between stores adds up two currencies.
 */
export async function withholdMixedTotals(context: SyncContext, closures: StoreClosure[], currency: string, read: WooRead): Promise<void> {
  const carrying = closures.filter((closure) => !closure.currencyMismatch
    && (closure.perpetualSalesTotalMinor !== undefined || closure.perpetualRefundsTotalMinor !== undefined));
  await Promise.all([...new Set(carrying.map(({ registerId }) => registerId))].map(async (registerId) => {
    const own = carrying.filter((closure) => closure.registerId === registerId);
    const known = provenOf(context.baseUrl, registerId, currency);
    const open = await prove(known, own.map(({ number }) => number), registerId, currency, read);
    for (const closure of own) {
      if (closure.number <= known.ok && closure.number < known.other) continue;
      delete closure.perpetualSalesTotalMinor;
      delete closure.perpetualRefundsTotalMinor;
      closure.runningTotalsMismatch = closure.number >= known.other ? 'other' : open(closure.number);
    }
  }));
}
