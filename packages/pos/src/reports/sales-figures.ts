import { businessDayOf } from '../register/session-store';
import type { DatePreset } from './presets';
import { refundRowAmount } from './refund-rows';
import type { DayRange, ReportLine, ReportOrder, ReportRefund, StoreDay } from './types';

const DAY_MS = 86_400_000;

export interface Margin {
  costedNetMinor: number;
  costMinor: number;
  profitMinor: number;
  marginPct: number | null;
  missingLines: number;
  missingQuantity: number;
}
export interface SalesTotals {
  grossMinor: number; netMinor: number; taxMinor: number; discountMinor: number;
  refundsMinor: number; embeddedRefundsMinor: number;
  /**
   * The period's dated rows whose amounts could not be counted, plus `SalesFiguresInput.unreadableRefunds` on the report
   * period (never on `comparison`). In no figure; absent when nothing is uncounted.
   */
  uncountedRefunds?: number;
  unscopedRefunds?: number;
  unreadableRefundOrders?: number;
  /**
   * Σ cash roundings in gross; gross = net + tax + rounding (front desk, 22 Nov, Q3).
   * A till order carries it from `cashRoundings`; a store-sourced order only when its connector sets `StoreOrder.cashRoundingMinor` (#1527).
   * A Woo store keeps its rounding as a plain fee line, so that order's rounding stays inside net (#1282, a documented limit).
   */
  roundingMinor: number;
  orderCount: number; averageMinor: number; items: number;
  /** v2 ordersSummary: the middle order total, the mean of the two middles for an even count (rounded half up to the minor unit); 0 with no orders. */
  medianMinor?: number;
  /** v2 ordersSummary: the largest order total; null with no orders. */
  largestMinor?: number | null;
  margin: Margin;
  /** Which refund figure `grossAfterRefundsMinor` subtracts: `refundsMinor` or `embeddedRefundsMinor`. A report never subtracts both. */
  refundBasis: 'dated' | 'embedded';
  /**
   * `grossMinor` less the basis figure; negative when refunds exceed gross. Gross refunds come off gross only, never
   * off `netMinor` or any row.
   */
  grossAfterRefundsMinor: number;
}
export interface PaymentRow { method: string; label: string; amountMinor: number; orders: number }
export interface GroupRow { key: string; name: string; quantity: number; netMinor: number; margin: Margin }
/** A Where sold view. Only `channel` is built; `store` and `register` (WCPOS v2 `cards/aggregate.ts:228-263`) arrive later as optional keys. */
export type WhereSoldView = 'channel' | 'store' | 'register';
/** One Where sold row. Channel keys: `'store'` | `'online'`. `amountMinor` is gross incl. tax, refunds not subtracted; `share` is of the period's gross, 0 when that is 0. */
export interface WhereSoldRow { key: string; amountMinor: number; orders: number; share: number }
/** One Cashiers row (WCPOS v2 "Cashiers"). `key` is `ReportOrder.cashierId`, or `''` for orders that record none. `amountMinor` is gross incl. tax, refunds not subtracted; `share` is of the period's gross, 0 when that is 0. */
export interface CashierRow { key: string; amountMinor: number; orders: number; share: number }
export interface TaxRow { key: string; ratePpm: number; code?: string; label: string; taxMinor: number; netMinor: number | null }
export interface DayPoint { day: StoreDay; grossMinor: number; orderCount: number; refundsMinor: number }
/** One wall-clock hour of the store day, 0–23. */
export interface HourPoint { hour: number; grossMinor: number; orderCount: number; refundsMinor: number }
export interface SalesFiguresInput {
  orders: readonly ReportOrder[];
  /**
   * Dated refunds, for every period the report shows. Pass `undefined` (not `[]`) when the store has no dated refunds
   * (no `listRefunds`, or the store does not support it), so the report uses its orders' embedded refunds.
   * `useStoreRefundsInRange().refunds` is already in that shape; pass it only once the read is `complete`.
   * A row whose amount cannot be counted is in no figure and adds one to its period's `totals.uncountedRefunds`.
   */
  refunds?: readonly ReportRefund[];
  /**
   * Refund rows that could not be read or, being bad, could not be placed (`useStoreRefundsInRange().unreadable`). The
   * count does not say which day a row is from, so it is added to `totals.uncountedRefunds` of the report period only,
   * never to `comparison` and never to a figure. The hook's `unscoped` has its own field, `unscopedRefunds`.
   * The hook's `orphans` and `otherCurrency` have no fields.
   * Anything but a safe integer above zero is ignored.
   */
  unreadableRefunds?: number;
  /**
   * Length of `useStoreRefundsInRange().unscoped`, added to the report period only, never to `comparison`
   * and never to a figure. Anything but a safe integer above zero is ignored.
   */
  unscopedRefunds?: number;
  /**
   * Length of `useStoreRefundsInRange().unreadableOrders`, added to the report period only, never to `comparison`
   * and never to a figure. Anything but a safe integer above zero is ignored.
   */
  unreadableRefundOrders?: number;
  range: DayRange;
  compare?: DayRange;
  /**
   * `'hour'` adds `hourly` for a range of one day: 24 points by the store zone's wall-clock hour. On a clock-change
   * day the repeated hour's orders share one point and the skipped hour stays at zero. Default `'day'`.
   * `comparison.hourly` requires both the report range and the comparison range to be one day.
   */
  bucket?: 'day' | 'hour';
  /** IANA zone of the store, or 'device'. */
  timezone: string;
}
type EmbeddedRefundRow = { id: string; orderId: string; orderReference?: string; amountMinor: number };
export interface SalesFigures {
  range: DayRange;
  totals: SalesTotals;
  payments: { rows: PaymentRow[]; takenMinor: number };
  products: GroupRow[];
  categories: GroupRow[];
  /** Each order's gross by where it was sold (WCPOS v2 "Where sold"). Only `channel` is built now. */
  whereSold: { channel: WhereSoldRow[] } & Partial<Record<Exclude<WhereSoldView, 'channel'>, WhereSoldRow[]>>;
  /** Each order's gross by the cashier it records. */
  cashiers: CashierRow[];
  /** Lines grouped by their first brand, like `categories` (net excl. tax, refunds not subtracted). A line without a brand is left out: there is no "No brand" row. */
  brands: GroupRow[];
  taxes: TaxRow[];
  refunds: {
    count: number; amountMinor: number; orders: number;
    /** The period's dated refunds, in the order given. Always set by salesFigures; optional so hosts that build figures themselves keep compiling. */
    rows?: readonly ReportRefund[];
    /**
     * The refunds recorded on the period's orders, in order. Set by `salesFigures` only when `totals.refundBasis` is `'embedded'`.
     * It is what was refunded on these sales, on any day, never what was refunded in the period. A refund the store still holds as pending counts too.
     */
    embedded?: { count: number; orders: number; rows: readonly EmbeddedRefundRow[] };
  };
  series: DayPoint[];
  hourly?: HourPoint[];
  comparison?: { range: DayRange; totals: SalesTotals; series: DayPoint[]; hourly?: HourPoint[] };
}

export function inRange(at: string, range: DayRange, timezone: string): boolean {
  const day = businessDayOf(at, timezone);
  return range.from <= day && day <= range.to;
}

export function daysOf(range: DayRange): StoreDay[] {
  const [year, month, day] = range.from.split('-').map(Number);
  const days: StoreDay[] = [];
  for (let at = Date.UTC(year, month - 1, day); ; at += 86_400_000) {
    const next = new Date(at).toISOString().slice(0, 10);
    if (next > range.to) return days;
    days.push(next);
  }
}

/**
 * The range a report is compared with, period to date. Port of WCPOS v2 `useReportsPeriod`
 * (`screens/main/reports/context.tsx`). A week or month preset is a week or a month; any other
 * range is a day (one day), a week (up to seven) or a month (longer). A day goes back one day
 * (`previous`) or seven (`week`), and a week seven, so Monday to today meets the same weekdays of
 * the week before. A month starts a month earlier, a 31st clamped to a shorter month's last day:
 * a whole calendar month meets the whole month before, and any other range keeps its day count,
 * so 1–10 Nov meets 1–10 Oct.
 */
export function comparisonRange(range: DayRange, mode: 'previous' | 'week', preset?: DatePreset): DayRange {
  const iso = (at: number): StoreDay => new Date(at).toISOString().slice(0, 10);
  const [year, month, day] = range.from.split('-').map(Number);
  const from = Date.UTC(year, month - 1, day);
  const [toYear, toMonth, toDay] = range.to.split('-').map(Number);
  const to = Date.UTC(toYear, toMonth - 1, toDay);
  const days = daysOf(range).length;
  const period = preset?.endsWith('Month') ? 'month' : preset?.endsWith('Week') ? 'week' : days === 1 ? 'day' : days <= 7 ? 'week' : 'month';
  if (period !== 'month') {
    const shift = (period === 'day' && mode === 'previous' ? 1 : 7) * DAY_MS;
    return { from: iso(from - shift), to: iso(to - shift) };
  }
  const start = Date.UTC(year, month - 2, Math.min(day, new Date(Date.UTC(year, month - 1, 0)).getUTCDate()));
  const wholeMonth = day === 1 && to === Date.UTC(year, month, 0);
  return { from: iso(start), to: iso(wholeMonth ? Date.UTC(year, month - 1, 0) : start + (days - 1) * DAY_MS) };
}

export function marginOf(lines: readonly ReportLine[]): Margin {
  const margin: Margin = { costedNetMinor: 0, costMinor: 0, profitMinor: 0, marginPct: null, missingLines: 0, missingQuantity: 0 };
  let costed = false;
  for (const line of lines) {
    if (typeof line.costMinor === 'number' && Number.isFinite(line.costMinor)) {
      costed = true;
      margin.costMinor += line.costMinor;
      margin.costedNetMinor += line.netMinor;
    } else {
      margin.missingLines += 1;
      margin.missingQuantity += Number.isFinite(line.quantity) ? Math.abs(line.quantity) : 0;
    }
  }
  margin.profitMinor = margin.costedNetMinor - margin.costMinor;
  margin.marginPct = costed && margin.costedNetMinor !== 0 ? margin.profitMinor / margin.costedNetMinor : null;
  return margin;
}

/** The median of minor-unit values: 0 for none; an even count rounds the mean of the middle two (`Math.round`). */
export function medianMinor(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (!sorted.length) return 0;
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}

/** Median and largest order total. Port of WCPOS v2 `ordersSummary` (`screens/main/reports/cards/aggregate.ts`). */
function orderSpread(totals: number[]): { medianMinor: number; largestMinor: number | null } {
  const values = [...totals].sort((a, b) => a - b);
  return { medianMinor: medianMinor(values), largestMinor: values.length ? values[values.length - 1] : null };
}

function hourOf(at: string, timezone: string): number {
  const instant = new Date(at.endsWith('Z') ? at : `${at}Z`);
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone === 'device' ? undefined : timezone, hour: '2-digit', hour12: false,
  });
  return Number(format.formatToParts(instant).find((part) => part.type === 'hour')!.value) % 24;
}

function periodFigures(input: SalesFiguresInput, range: DayRange) {
  const orders = input.orders.filter((order) => inRange(order.at, range, input.timezone));
  const refunds = (input.refunds ?? []).filter((refund) => inRange(refund.at, range, input.timezone));
  const lines = orders.flatMap((order) => order.lines);
  const totals: SalesTotals = {
    grossMinor: 0, netMinor: 0, taxMinor: 0, discountMinor: 0, refundsMinor: 0, embeddedRefundsMinor: 0, roundingMinor: 0,
    orderCount: orders.length, averageMinor: 0,
    items: lines.reduce((sum, line) => sum + (Number.isFinite(line.quantity) ? line.quantity : 0), 0),
    margin: marginOf(lines),
    refundBasis: input.refunds !== undefined ? 'dated' : 'embedded', grossAfterRefundsMinor: 0,
  };
  const series: DayPoint[] = daysOf(range).map((day) => ({ day, grossMinor: 0, orderCount: 0, refundsMinor: 0 }));
  const byDay = new Map(series.map((point) => [point.day, point]));
  const hourly = input.bucket === 'hour' && range.from === range.to
    ? Array.from({ length: 24 }, (_, hour) => ({ hour, grossMinor: 0, orderCount: 0, refundsMinor: 0 })) : undefined;
  for (const order of orders) {
    totals.grossMinor += order.totalMinor;
    totals.taxMinor += order.taxMinor;
    totals.roundingMinor += order.roundingMinor ?? 0;
    totals.discountMinor += order.discountMinor;
    totals.embeddedRefundsMinor += order.refunds.reduce((sum, refund) => sum + Math.abs(refund.amountMinor), 0);
    const point = byDay.get(businessDayOf(order.at, input.timezone))!;
    point.grossMinor += order.totalMinor;
    point.orderCount += 1;
    if (hourly) {
      const hour = hourly[hourOf(order.at, input.timezone)];
      hour.grossMinor += order.totalMinor;
      hour.orderCount += 1;
    }
  }
  let refundCount = 0;
  const refundedOrders = new Set<string>();
  for (const refund of refunds) {
    const amount = refundRowAmount(refund);
    if (amount === undefined) {
      totals.uncountedRefunds = (totals.uncountedRefunds ?? 0) + 1;
      continue;
    }
    if (refund.kind === undefined) {
      refundCount += 1;
      refundedOrders.add(refund.orderId);
    }
    totals.refundsMinor += amount;
    byDay.get(businessDayOf(refund.at, input.timezone))!.refundsMinor += amount;
    if (hourly) hourly[hourOf(refund.at, input.timezone)].refundsMinor += amount;
  }
  totals.netMinor = totals.grossMinor - totals.taxMinor - totals.roundingMinor;
  totals.grossAfterRefundsMinor =
    totals.grossMinor - (totals.refundBasis === 'dated' ? totals.refundsMinor : totals.embeddedRefundsMinor);
  totals.averageMinor = orders.length ? Math.round(totals.grossMinor / orders.length) : 0;
  Object.assign(totals, orderSpread(orders.map((order) => order.totalMinor)));
  return { orders, refunds: { count: refundCount, orders: refundedOrders.size, amountMinor: totals.refundsMinor, rows: refunds }, totals, series, hourly };
}

export function salesFigures(input: SalesFiguresInput): SalesFigures {
  const { orders, refunds, totals, series, hourly } = periodFigures(input, input.range);
  const unreadable = input.unreadableRefunds ?? 0;
  if (Number.isSafeInteger(unreadable) && unreadable > 0) totals.uncountedRefunds = (totals.uncountedRefunds ?? 0) + unreadable;
  const unscoped = input.unscopedRefunds ?? 0;
  if (Number.isSafeInteger(unscoped) && unscoped > 0) totals.unscopedRefunds = unscoped;
  const unreadableOrders = input.unreadableRefundOrders ?? 0;
  if (Number.isSafeInteger(unreadableOrders) && unreadableOrders > 0) totals.unreadableRefundOrders = unreadableOrders;
  const payments = new Map<string, PaymentRow>();
  const products = new Map<string, { name: string; lines: ReportLine[] }>();
  const categories = new Map<string, { name: string; lines: ReportLine[] }>();
  const brands = new Map<string, { name: string; lines: ReportLine[] }>();
  const taxes = new Map<string, TaxRow>();
  const cashiers = new Map<string, { amountMinor: number; orders: number }>();
  const channels = new Map([
    ['store', { amountMinor: 0, orders: 0 }],
    ['online', { amountMinor: 0, orders: 0 }],
  ]);
  for (const order of orders) {
    const channel = channels.get(order.inStore ? 'store' : 'online')!;
    channel.amountMinor += order.totalMinor;
    channel.orders += 1;
    const cashierKey = order.cashierId ?? '';
    const cashier = cashiers.get(cashierKey) ?? { amountMinor: 0, orders: 0 };
    cashier.amountMinor += order.totalMinor;
    cashier.orders += 1;
    cashiers.set(cashierKey, cashier);
    const contributions = [...order.payments];
    const remainder = order.totalMinor - (order.paidEarlierMinor ?? 0) - order.payments.reduce((sum, payment) => sum + payment.amountMinor, 0);
    if (remainder > 0) contributions.push({ method: order.needsPayment ? 'unpaid' : 'unknown', amountMinor: remainder });
    const methods = new Set<string>();
    for (const payment of contributions) {
      const row = payments.get(payment.method) ?? { method: payment.method, label: '', amountMinor: 0, orders: 0 };
      row.amountMinor += payment.amountMinor;
      if (!row.label && payment.label) row.label = payment.label;
      if (!methods.has(payment.method)) row.orders += 1;
      methods.add(payment.method);
      payments.set(payment.method, row);
    }
    for (const line of order.lines) {
      const product = products.get(line.key) ?? { name: line.name, lines: [] };
      product.lines.push(line);
      products.set(line.key, product);
      const key = line.category?.id ?? '';
      const category = categories.get(key) ?? { name: line.category?.name ?? '', lines: [] };
      category.lines.push(line);
      categories.set(key, category);
      if (line.brand) {
        const brand = brands.get(line.brand.id) ?? { name: line.brand.name, lines: [] };
        brand.lines.push(line);
        brands.set(line.brand.id, brand);
      }
    }
    for (const tax of order.taxes) {
      const key = JSON.stringify([tax.ratePpm, tax.code ?? tax.label]);
      const row = taxes.get(key) ?? { ...tax, key, taxMinor: 0, netMinor: 0 };
      row.taxMinor += tax.taxMinor;
      row.netMinor = row.netMinor === null || tax.netMinor === null ? null : row.netMinor + tax.netMinor;
      taxes.set(key, row);
    }
  }
  const groups = [products, categories, brands].map((group) => Array.from(group, ([key, { name, lines }]): GroupRow => ({
    key, name, quantity: lines.reduce((sum, line) => sum + (Number.isFinite(line.quantity) ? line.quantity : 0), 0),
    netMinor: lines.reduce((sum, line) => sum + line.netMinor, 0), margin: marginOf(lines),
  })).sort((a, b) => b.netMinor - a.netMinor || b.quantity - a.quantity || a.name.localeCompare(b.name)));
  const rows = [...payments.values()].sort((a, b) => b.amountMinor - a.amountMinor || a.method.localeCompare(b.method));
  const result: SalesFigures = {
    range: input.range, totals,
    payments: { rows, takenMinor: rows.reduce((sum, row) => sum + (row.method === 'unpaid' ? 0 : row.amountMinor), 0) },
    products: groups[0], categories: groups[1], brands: groups[2], taxes: [...taxes.values()].sort((a, b) => b.taxMinor - a.taxMinor),
    whereSold: { channel: [...channels].filter(([, row]) => row.orders > 0)
      .map(([key, row]) => ({ key, ...row, share: totals.grossMinor !== 0 ? row.amountMinor / totals.grossMinor : 0 }))
      .sort((first, second) => second.amountMinor - first.amountMinor) },
    cashiers: [...cashiers]
      .map(([key, row]) => ({ key, ...row, share: totals.grossMinor !== 0 ? row.amountMinor / totals.grossMinor : 0 }))
      .sort((first, second) => second.amountMinor - first.amountMinor || (first.key < second.key ? -1 : first.key > second.key ? 1 : 0)),
    refunds,
    series,
  };
  if (totals.refundBasis === 'embedded') {
    const refunded = orders.filter((order) => order.refunds.length > 0);
    const rows = refunded.flatMap((order) => order.refunds.map(({ id, amountMinor }) => ({
      id, orderId: order.id, ...(order.reference !== undefined && { orderReference: order.reference }), amountMinor: Math.abs(amountMinor),
    })));
    result.refunds.embedded = { count: rows.length, orders: refunded.length, rows };
  }
  if (hourly) result.hourly = hourly;
  if (input.compare) {
    const comparison = periodFigures(input, input.compare);
    result.comparison = { range: input.compare, totals: comparison.totals, series: comparison.series };
    if (hourly && comparison.hourly) result.comparison.hourly = comparison.hourly;
  }
  return result;
}
