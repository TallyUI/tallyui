import { captureStates } from '../pos-order/capture-state';
import { sentPayments } from '../pos-order/pay-back';
import { countsAsZTransaction, excludedSale, tillPayments } from '../pos-order/till-payments';
import type { PosOrder } from '../pos-order/types';
import { taxLinesByRate } from '../tax/exact';
import { storedCharges, taxedLinesFor } from '../tax/taxed-lines';
import { escapeKey } from './closure-payment-methods';
import { soldByClosure, soldOn } from './expected';
import type { Closure, RegisterSession } from './schemas';

type Tax = { ratePpm: number; code?: string; net_minor: number; tax_minor: number };
type Rate = { rate_ppm: number; code?: string; net_minor: number; tax_minor: number };
type Row = {
  order_id: string; payment_id: string; session_id: string; closure_number: number; closed_at: string;
  method: string; method_id?: string; state: 'captured' | 'failed'; amount_minor: number; hold_released?: boolean;
};
type Line = Row & { sale_count?: number; tax_rates?: Rate[] };

// RxDB reads stored fields by dot path, so the key carries no '[', ']', '\\' or '.'; never integer-like, so row order is insertion order.
// One pass escapes '%' with the rest, so the key stays injective; it never throws (a lone surrogate is kept as is).
export const taxRateKey = (code: string | undefined, ratePpm: number) => `${ratePpm}:${escapeKey(code ?? '')}`;

export function addSaleTax(taxRates: Map<string, Tax>, order: PosOrder, sign = 1) {
  const taxedLines = taxedLinesFor(order.lines, storedCharges([...(order.fees ?? []), ...(order.shipping ?? [])]), order.pricesIncludeTax, order.taxRounding);
  for (const { ratePpm, code, netMinor, amountMinor } of taxLinesByRate(taxedLines, order.taxMinor, undefined, order.taxRounding)) {
    const key = taxRateKey(code, ratePpm);
    const existing = taxRates.get(key);
    taxRates.set(key, {
      ratePpm, code,
      net_minor: (existing?.net_minor ?? 0) + sign * netMinor,
      tax_minor: (existing?.tax_minor ?? 0) + sign * amountMinor,
    });
  }
}

function leftOut(closure: Closure) {
  const part = closure.breakdowns?.left_out as { order_ids: string[]; payment_ids: string[] } | undefined;
  return Array.isArray(part?.order_ids) && Array.isArray(part.payment_ids)
    && part.order_ids.every(id => typeof id === 'string') && part.payment_ids.every(id => typeof id === 'string') ? part : undefined;
}

/** What the report recorded for a payment it counted on a sale of another session; undefined when it lists none. */
function visitingAmount(closure: Closure | undefined, paymentId: string): number | undefined {
  const rows = closure?.breakdowns?.payments_of_other_sales;
  const amount = Array.isArray(rows) ? rows.find((row) => row?.payment_id === paymentId)?.amount_minor : undefined;
  return Number.isSafeInteger(amount) ? amount : undefined;
}

function sortedRates(rates: Map<string, Tax>): Rate[] {
  return [...rates.values()].sort((a, b) => a.ratePpm - b.ratePpm || ((a.code ?? '') < (b.code ?? '') ? -1 : (a.code ?? '') > (b.code ?? '') ? 1 : 0))
    .map(({ ratePpm, code, net_minor, tax_minor }) => ({ rate_ppm: ratePpm, ...(code ? { code } : {}), net_minor, tax_minor }));
}

export function lateCardPayments(orders: readonly PosOrder[], closures: readonly Closure[],
  session: Pick<RegisterSession, 'id' | 'register_id'>, currency?: string) {
  const closed = new Map(closures.map(c => [c.id, c]));
  const amounts = new Map<string, number>(), sales = new Map<string, number>(), listed = new Set<string>();
  const sold = soldByClosure(closures);
  // Every Z in the database contributes to the recorded figures, even after a change of register.
  for (const closure of closures) {
    const late = closure.breakdowns?.late_card_payments as { lines?: Line[]; unknown?: Row[] } | undefined;
    if (Array.isArray(late?.unknown)) for (const row of late.unknown) {
      if (typeof row?.payment_id === 'string') listed.add(row.payment_id);
    }
    if (Array.isArray(late?.lines)) for (const line of late.lines) {
      if (typeof line?.payment_id !== 'string' || typeof line.order_id !== 'string' || !Number.isSafeInteger(line.amount_minor)) continue;
      amounts.set(line.payment_id, (amounts.get(line.payment_id) ?? 0) + line.amount_minor);
      if (line.sale_count === 1 || line.sale_count === -1) sales.set(line.order_id, (sales.get(line.order_id) ?? 0) + line.sale_count);
    }
  }

  const lines: Line[] = [], unknown: Row[] = [];
  const totals = new Map<string, Tax>();
  let in_minor = 0, out_minor = 0, sale_count = 0;
  for (const order of orders) {
    if (order.syncStatus !== 'applied' || excludedSale(order) || (currency && order.currency.toUpperCase() !== currency.toUpperCase())) continue;
    const states = captureStates(order);
    const payments = sentPayments(tillPayments(order.payments)).filter(p => p.orderPayAttemptId === undefined && states.has(p.id));
    const sale = order.sessionId && closed.get(order.sessionId);
    const origins = new Map<string, Closure>();
    for (const payment of payments) {
      // The report that sold it (`soldOn`), else the sale's session.
      const id = soldOn(payment, sold) ?? payment.sessionId ?? order.sessionId;
      const origin = id && closed.get(id);
      if (origin && origin.id !== session.id && origin.register_id === session.register_id) origins.set(payment.id, origin);
    }
    let last: string | undefined, saleDiff = 0, unknownSale: Closure | undefined;
    if (sale && sale.register_id === session.register_id && sale.id !== session.id && sale.order_ids.includes(order.id)
      && !payments.some(p => states.get(p.id)?.state === 'uncertain')) {
      const times = new Map<string, string>();
      for (const { paymentId, at } of order.paymentOutcomes ?? []) {
        if (at > (times.get(paymentId) ?? '')) times.set(paymentId, at);
      }
      let newest = '';
      for (const payment of payments) {
        if (origins.size && !origins.has(payment.id)) continue;
        const time = times.get(payment.id) ?? '';
        if (time >= newest) { last = payment.id; newest = time; }
      }
      const omitted = leftOut(sale);
      if (!omitted) unknownSale = sale;
      else saleDiff = Number(countsAsZTransaction(order)) - Number(!omitted.order_ids.includes(order.id)) - (sales.get(order.id) ?? 0);
    }

    for (const payment of payments) {
      const { id, amountMinor, method, methodId } = payment;
      const state = states.get(id)!;
      const origin = origins.get(id);
      const source = origin ?? (id === last && sale);
      if (!source || state.state === 'uncertain') continue;
      const held = origin?.breakdowns?.held_payments, visited = visitingAmount(origin, id);
      let recorded: number | undefined, missing = id === last ? unknownSale : undefined;
      if (visited !== undefined) recorded = visited;
      else if (Array.isArray(held) && held.some(row => row?.clientPaymentId === id)) recorded = amountMinor;
      // Its row there is the record: a sale completed again has a new id, which `order_ids` does not hold.
      else if (origin && soldOn(payment, sold) === origin.id) recorded = amountMinor;
      else if (origin && (origin.order_ids.includes(order.id) || (order.saleId && origin.order_ids.includes(order.saleId)))) {
        const omitted = leftOut(origin);
        if (!omitted) missing = origin;
        // Sent without a session, it can be in an earlier Z's sales total although the Z of the sale's last session left it out.
        else recorded = omitted.payment_ids.includes(id) && !sold.has(id) ? 0 : amountMinor;
      }
      const now = state.state === 'captured' ? amountMinor : 0;
      const amount_minor = recorded === undefined ? 0 : now - recorded - (amounts.get(id) ?? 0);
      const change = id === last ? saleDiff : 0;
      const row = {
        order_id: order.id, payment_id: id, method, ...(methodId !== undefined ? { method_id: methodId } : {}),
        state: state.state, ...(state.state === 'failed' ? { hold_released: state.holdReleased } : {}),
      };
      if (missing && !listed.has(id)) unknown.push({ ...row, session_id: missing.id, closure_number: missing.number,
        closed_at: missing.closed_at, amount_minor: origin ? amountMinor : 0 });
      if (!amount_minor && !change) continue;
      const line: Line = { ...row, session_id: source.id, closure_number: source.number, closed_at: source.closed_at, amount_minor };
      if (change) {
        const rates = new Map<string, Tax>();
        addSaleTax(rates, order, change);
        line.sale_count = change;
        line.tax_rates = sortedRates(rates);
        for (const [key, rate] of rates) {
          const prior = totals.get(key);
          totals.set(key, { ...rate, net_minor: (prior?.net_minor ?? 0) + rate.net_minor, tax_minor: (prior?.tax_minor ?? 0) + rate.tax_minor });
        }
        sale_count += change;
      }
      lines.push(line);
      if (amount_minor > 0) in_minor += amount_minor;
      else out_minor -= amount_minor;
    }
  }
  if (!lines.length && !unknown.length) return;
  lines.sort((a, b) => a.closed_at.localeCompare(b.closed_at) || a.order_id.localeCompare(b.order_id) || a.payment_id.localeCompare(b.payment_id));
  return { lines, ...(unknown.length ? { unknown } : {}), in_minor, out_minor, net_minor: in_minor - out_minor, sale_count, tax_rates: sortedRates(totals) };
}
