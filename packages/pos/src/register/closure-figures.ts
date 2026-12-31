/**
 * One typed read of a closure's figures (#1261). `writeClosure` (session-store.ts) freezes them in the untyped
 * `Closure.breakdowns`, and a closure adopted from the store may lack any of them, so every reader goes through here.
 *
 * The one rule: a money or count value that is not a finite integer (absent, `null`, a string, NaN) is left out
 * (undefined), never read as 0. A missing group is an empty list. A payment method, tax rate or movement whose money
 * is not a finite integer is dropped from its list, and so is a movement without a string id. A cashier given as a
 * bare string becomes `{ id, name: id }`; a nameless one is named by its id.
 */
import { isTakenAt } from '../order/taken-at';
import type { Closure } from './schemas';

type LateCardRow = {
  orderId: string; paymentId: string; state: 'captured' | 'failed'; holdOpen: boolean;
  closureNumber: number; closedAt?: string; amountMinor: number;
};

type TenderCorrectionRow = {
  orderId: string; sale: string; paymentId: string; amountMinor: number; currency?: string;
  from: { method: string; methodId?: string }; to: { method: string; methodId?: string };
  by: string; byName?: string; approvedBy?: string; approvedByName?: string; at: string;
};

export type ClosureFigures = {
  openingFloat: { expectedMinor?: number; countedMinor?: number; drawerCountMinor?: number; heldMinor?: number; varianceMinor?: number };
  paymentMethods: { id: string; name?: string; salesMinor: number; refundsMinor: number }[];
  taxRates: { key: string; name?: string; netMinor: number; taxMinor: number; grossMinor: number }[];
  movements: { id: string; type: string; amountMinor: number; reason: string; voided: boolean; createdAtGmt?: string; createdBy?: string }[];
  transactionCount?: number;
  itemsSold?: number;
  discountMinor?: number;
  discountCount?: number;
  refundCount?: number;
  cardsToCheck?: { count: number; amountMinor: number; carried: {
    orderId: string; paymentId: string; sessionId: string; closureNumber?: number; closedAt?: string; amountMinor: number;
  }[] };
  lateCardPayments?: {
    lines: (LateCardRow & { saleCount?: number })[]; unknown: LateCardRow[];
    inMinor?: number; outMinor?: number; netMinor?: number; saleCount?: number;
    taxRates: { ratePpm: number; code?: string; netMinor: number; taxMinor: number }[];
  };
  terminalRefundsOwed?: { count: number; amountMinor: number };
  heldCashNotInSales?: { amountMinor: number; orderIds: string[] };
  heldOutSales: { saleId: string; storeOrderId?: string; amountMinor: number; cashMinor: number; currency?: string;
    confirmedBy?: string; confirmedByName?: string; confirmedAt?: string }[];
  discardedParkedSales: { draftId: string; parkedAt?: string; customer?: string; totalMinor?: number; byMethod: Record<string, number>;
    cashGivenBackMinor?: number; cashKeptMinor?: number;
    approvedBy?: string; approvedByName?: string; discardedAt?: string; reason?: string; unreadable: boolean; currency?: string }[];
  takenOutsideSession: { paymentId: string; saleId: string; method: string; amountMinor: number; takenAt: string; counted: boolean; inSales?: true; discarded: boolean; currency?: string }[];
  /** Changes of payment method the store confirmed. */
  tenderCorrections: TenderCorrectionRow[];
  /** Changes of payment method the store had not answered at the close: counted under the old method. */
  tenderCorrectionsUnconfirmed: TenderCorrectionRow[];
  cashiers: { id: string; name: string }[];
  taxRoundingMixed: boolean;
  taxIncludesStorePaid: boolean;
  varianceNote?: string;
};

type Values = Record<string, unknown>;

const integer = (value: unknown) => (typeof value === 'number' && Number.isInteger(value) ? value : undefined);
const text = (value: unknown) => (typeof value === 'string' ? value : undefined);
const record = (value: unknown) =>
  (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Values) : undefined);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const entries = (value: unknown) =>
  Object.entries(record(value) ?? {}).flatMap(([key, entry]) => {
    const values = record(entry);
    return values ? [[key, values] as const] : [];
  });
/** The keys whose value is known, so a missing figure is absent rather than present as `undefined`. */
const known = <T extends Values>(values: T) =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)) as Partial<T>;

const tenderCorrections = (value: unknown): TenderCorrectionRow[] => list(value).flatMap((item) => {
  const entry = record(item);
  const [orderId, sale, paymentId, by, at] = [text(entry?.order_id), text(entry?.sale), text(entry?.payment_id), text(entry?.by), entry?.at];
  const [from, to, amountMinor] = [text(entry?.from_method), text(entry?.to_method), integer(entry?.amount_minor)];
  if (!entry || !orderId || !sale || !paymentId || !from || !to || !by || amountMinor === undefined || !isTakenAt(at)) return [];
  return [{ orderId, sale, paymentId, amountMinor, by, at,
    from: { method: from, ...known({ methodId: text(entry.from_method_id) }) }, to: { method: to, ...known({ methodId: text(entry.to_method_id) }) },
    ...known({ currency: text(entry.currency), byName: text(entry.by_name), approvedBy: text(entry.approved_by), approvedByName: text(entry.approved_by_name) }) }];
});

export function closureFigures(closure: Pick<Closure, 'breakdowns'>): ClosureFigures {
  const b: Values = closure.breakdowns ?? {}; // A stored row can lack them (#3292 item 10).
  const discountMinor = integer(b.discount_minor);
  const discountCount = integer(b.discount_count);
  const float = record(b.opening_float) ?? {};
  const cards = record(b.cards_to_check);
  const count = integer(cards?.count);
  const amountMinor = integer(cards?.amount_minor);
  const carried = list(cards?.carried).flatMap(value => {
    const row = record(value);
    const [orderId, paymentId, sessionId] = [text(row?.order_id), text(row?.payment_id), text(row?.session_id)];
    const amountMinor = integer(row?.amount_minor);
    if (!row || orderId === undefined || paymentId === undefined || sessionId === undefined || amountMinor === undefined) return [];
    return [{ orderId, paymentId, sessionId, amountMinor, ...known({ closureNumber: integer(row.closure_number), closedAt: text(row.closed_at) }) }];
  });
  const late = record(b.late_card_payments);
  const cardRows = (rows: unknown, line: boolean) => list(rows).flatMap(value => {
    const row = record(value);
    const [orderId, paymentId] = [text(row?.order_id), text(row?.payment_id)];
    const [closureNumber, amountMinor] = [integer(row?.closure_number), integer(row?.amount_minor)];
    const state = row?.state;
    if (!row || !orderId || !paymentId || (state !== 'captured' && state !== 'failed')
      || closureNumber === undefined || amountMinor === undefined) return [];
    const card: LateCardRow = { orderId, paymentId, state, closureNumber, amountMinor,
      holdOpen: state === 'failed' && row.hold_released === false, ...known({ closedAt: text(row.closed_at) }) };
    return [{ ...card, ...(line && (row.sale_count === 1 || row.sale_count === -1) && { saleCount: row.sale_count }) }];
  });
  const lines = cardRows(late?.lines, true);
  const unknown = cardRows(late?.unknown, false);
  const owed = record(b.terminal_refunds_owed);
  const [owedCount, owedMinor] = [integer(owed?.count), integer(owed?.amount_minor)];
  const held = record(b.held_cash_not_in_sales);
  const heldMinor = integer(held?.amount_minor);
  const paymentMethods = entries(b.payment_methods).flatMap(([id, entry]) => {
    const salesMinor = integer(entry.sales_minor);
    const refundsMinor = integer(entry.refunds_minor);
    if (salesMinor === undefined || refundsMinor === undefined) return [];
    return [{ id, ...known({ name: text(entry.name) }), salesMinor, refundsMinor }];
  });
  const taxRates = entries(b.tax_rates).flatMap(([key, entry]) => {
    const [netMinor, taxMinor, grossMinor] = [integer(entry.net_minor), integer(entry.tax_minor), integer(entry.gross_minor)];
    if (netMinor === undefined || taxMinor === undefined || grossMinor === undefined) return [];
    return [{ key, ...known({ name: text(entry.name) }), netMinor, taxMinor, grossMinor }];
  });
  const movements = list(b.movements).flatMap((value) => {
    const m = record(value);
    const id = text(m?.id);
    const amountMinor = integer(m?.amountMinor);
    if (!m || id === undefined || amountMinor === undefined) return [];
    return [{
      id, type: text(m.type) ?? '', amountMinor, reason: text(m.reason) ?? '', voided: !!m.voided_by,
      ...known({ createdAtGmt: text(m.created_at_gmt), createdBy: text(m.created_by) }),
    }];
  });
  const cashiers = list(b.cashiers).flatMap((value) => {
    if (typeof value === 'string') return [{ id: value, name: value }];
    const c = record(value) ?? {};
    const id = text(c.id) ?? (Number.isFinite(c.id) ? String(c.id) : undefined);
    return id === undefined ? [] : [{ id, name: text(c.name) || id }];
  });
  return {
    openingFloat: known({
      expectedMinor: integer(float.expected_minor), countedMinor: integer(float.counted_minor),
      varianceMinor: integer(float.variance_minor),
      drawerCountMinor: integer(float.drawer_count_minor), heldMinor: integer(float.held_minor),
    }),
    paymentMethods, taxRates, movements,
    heldOutSales: list(b.held_out_sales).flatMap((value) => {
      const entry = record(value);
      const saleId = text(entry?.sale_id);
      const amountMinor = integer(entry?.amount_minor);
      const cashMinor = integer(entry?.cash_minor);
      if (!entry || !saleId || amountMinor === undefined || cashMinor === undefined) return [];
      return [{ saleId, amountMinor, cashMinor, ...known({
        storeOrderId: text(entry.store_order_id), currency: text(entry.currency), confirmedBy: text(entry.confirmed_by),
        confirmedByName: text(entry.confirmed_by_name), confirmedAt: text(entry.confirmed_at),
      }) }];
    }),
    discardedParkedSales: list(b.discarded_parked_sales).flatMap((value) => {
      const entry = record(value);
      const draftId = text(entry?.draft_id);
      if (!entry || !draftId) return [];
      const byMethod = Object.fromEntries(Object.entries(record(entry.by_method) ?? {}).flatMap(([method, raw]) => {
        const minor = integer(raw);
        return minor === undefined ? [] : [[method, minor] as const];
      }));
      return [{ draftId, byMethod, unreadable: entry.unreadable === true, ...known({
        parkedAt: text(entry.parked_at), customer: text(entry.customer), totalMinor: integer(entry.total_minor),
        cashGivenBackMinor: integer(entry.cash_given_back_minor), cashKeptMinor: integer(entry.cash_kept_minor),
        approvedBy: text(entry.approved_by), approvedByName: text(entry.approved_by_name), discardedAt: text(entry.discarded_at),
        reason: text(entry.reason), currency: text(entry.currency),
      }) }];
    }),
    takenOutsideSession: list(b.taken_outside_session).flatMap((value) => {
      const entry = record(value);
      const [paymentId, saleId, method, takenAt] = [text(entry?.payment_id), text(entry?.sale_id), text(entry?.method), entry?.taken_at];
      const amountMinor = integer(entry?.amount_minor);
      if (!entry || !paymentId || !saleId || !method || !isTakenAt(takenAt) || amountMinor === undefined) return [];
      return [{ paymentId, saleId, method, amountMinor, takenAt, counted: entry.counted === true, discarded: entry.discarded === true,
        ...(entry.in_sales === true ? { inSales: true as const } : {}), ...known({ currency: text(entry.currency) }) }];
    }),
    tenderCorrections: tenderCorrections(b.tender_corrections),
    tenderCorrectionsUnconfirmed: tenderCorrections(b.tender_corrections_unconfirmed),
    ...(count !== undefined && count > 0 && amountMinor !== undefined ? { cardsToCheck: { count, amountMinor, carried } } : {}),
    ...(late && (lines.length || unknown.length) ? { lateCardPayments: {
      lines, unknown, ...known({ inMinor: integer(late.in_minor), outMinor: integer(late.out_minor),
        netMinor: integer(late.net_minor), saleCount: integer(late.sale_count) }),
      taxRates: list(late.tax_rates).flatMap(value => {
        const rate = record(value);
        const [ratePpm, netMinor, taxMinor] = [integer(rate?.rate_ppm), integer(rate?.net_minor), integer(rate?.tax_minor)];
        if (ratePpm === undefined || netMinor === undefined || taxMinor === undefined) return [];
        return [{ ratePpm, netMinor, taxMinor, ...known({ code: text(rate?.code) }) }];
      }),
    } } : {}),
    ...(owedCount !== undefined && owedCount > 0 && owedMinor !== undefined ? { terminalRefundsOwed: { count: owedCount, amountMinor: owedMinor } } : {}),
    ...(heldMinor !== undefined && heldMinor > 0 ? { heldCashNotInSales: {
      amountMinor: heldMinor, orderIds: list(held?.order_ids).filter((id) => typeof id === 'string'),
    } } : {}),
    ...known({ transactionCount: integer(b.transaction_count), refundCount: integer(b.refund_count) }),
    ...known({ itemsSold: integer(b.items_sold) }),
    ...(discountMinor !== undefined && discountCount !== undefined ? { discountMinor, discountCount } : {}),
    cashiers,
    taxRoundingMixed: b.tax_rounding_mixed === true,
    taxIncludesStorePaid: b.tax_includes_store_paid === true,
    ...known({ varianceNote: text(b.variance_note) }),
  };
}
