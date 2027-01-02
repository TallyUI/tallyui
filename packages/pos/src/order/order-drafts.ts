import { combineLatest, distinctUntilChanged, map, startWith, type Observable } from 'rxjs';
import type { RxCollection, RxDocument, RxJsonSchema } from 'rxdb';
import { DEFAULT_TAX_ROUNDING } from '../tax/exact';
import type { TaxContext } from '../tax/types';
import { customerRefusal } from '../pos-order/command';
import { tillPayments } from '../pos-order/till-payments';
import { finishedCopies, isLeft, lastWriteRuns, lateTaken, lateTakenKey, mountedSales, mountedSalesChanged } from '../sale/mounted-sales';
import { capturedMinor, countsTowardPaid, isInMotion, legCaptureMode } from '../tender/payment-legs';
import { couponPricingBasis, createOrderBuilder, DisplayFiguresError, isLiveLeg, type OrderBuilder, type OrderBuilderOptions } from './order-builder';
import { addressPersonName, saleAddresses } from './sale-addresses';
import { isTakenAt } from './taken-at';
import type { CashRounding, CashRoundingPart, LineItem, Order, Payment } from './types';

/** Apps create their drafts collection with this schema. */
export const orderDraftSchema: RxJsonSchema<{
  id: string; data: string; customerName?: string; itemCount?: number; total?: number; parkedAt?: string;
}> = {
  version: 0,
  primaryKey: 'id',
  type: 'object',
  properties: {
    id: { type: 'string', maxLength: 100 },
    data: { type: 'string' },
    customerName: { type: 'string' },
    itemCount: { type: 'integer', minimum: 0, maximum: 2147483647, multipleOf: 1 },
    total: { type: 'number' },
    parkedAt: { type: 'string' },
  },
  required: ['id', 'data'],
};

export interface ParkedOrderSummary {
  id: string;
  customerName?: string;
  /** The draft's billing first and last name, read from its data (v2 tab-who.ts); absent when the draft has none. */
  billingName?: string;
  itemCount: number;
  totalMinor: number;
  parkedAt: string;
  source: 'local' | 'server';
  /** Read from the draft's data (open-sale tabs, u19): the captured money, the balance still due and the first line's name. */
  paidMinor?: number;
  balanceDueMinor?: number;
  firstItem?: string;
  /** When the sale was opened: the saved order's `createdAt` (ISO), read from the draft's data (v2 ages a cart from `date_created_gmt`). Absent when the data cannot be read or has no non-empty string `createdAt`. */
  openedAt?: string;
  /** The saved order's line items as name and quantity, in cart order (v2 cartContents' lines); `[]` for a draft with no lines. Absent when the data cannot be read or `lineItems` is not an array. */
  lines?: { name: string; quantity: number }[];
  /** T10: the `cashierRef` of the cashier who last parked it, read from the draft's data; absent on a draft written without one (before T10, OrderManager, a reopened order), which every cashier sees. */
  parkedBy?: string;
  /** U3 (b): set on a demoted live draft: the session it was taken in and when it was last saved; the UI labels it an unfinished sale. */
  unfinished?: UnfinishedRecord;
}

/** A draft's saved order; throws on data that is not JSON. */
export const savedDraft = (data: unknown) => JSON.parse(String(data)) as Partial<Order>;

/** Desk ruling A3 (4 Dec 2026): a parked sale holding a payment in motion (a held or authorized card leg) cannot be discarded. */
export const PARKED_PAYMENT_IN_MOTION = 'This parked sale has a payment in progress. Resume it and finish or void the payment before you discard it.';
export const PARKED_PAYMENT_ENTERED = 'This parked sale has a payment that was entered but never completed. Resume it and say whether the payment was taken, or ask a manager to discard it.';
export const PARKED_SALE_SAVING = 'This parked sale is still being saved, so nothing was changed. Wait a minute, then resume it: if it was saved as an order, the till says so and removes it from the list. If this message keeps coming back, restart the app.';
export const PARKED_SALE_SAVING_CASH = 'This sale is being saved, so it was not discarded. If its cash was given back, refund the order once the sale is saved. If the save fails, cancel that payment on the sale instead.';

/** A payment entered on the sale but never completed. It is not a payment and counts toward nothing. */
export interface EnteredPayment {
  paymentId: string;
  registerId?: string;
  method: 'cash' | 'external';
  methodId?: string;
  amountMinor: number;
  reference?: string;
  at: string;
}

/** What new store settings took off the sale while it had no products. */
export interface DiscountsRemoved { discount: boolean; coupons: readonly string[] }

export type ParkedCashAnswer = { answer: 'given_back' | 'kept'; amountMinor: number };
/** U6: who approved a discard of a parked sale that holds money, and on which open session it happened. */
export interface ParkedDiscardApproval { sessionId: string; approvedBy: string; approvedByName?: string; reason?: string; cash?: ParkedCashAnswer }
/** U6: the record stamped on a discarded parked draft, a top-level `discarded` key of its `data` JSON (as T10's `parkedBy`). */
export type ParkedDiscardRecord = Omit<ParkedDiscardApproval, 'cash'> & { at: string; cash?: { givenBackMinor: number; keptMinor: number } };
export const PARKED_DISCARD_NEEDS_APPROVAL = 'This parked sale holds a payment. Discarding it needs a manager approval, and it stays on the register report.';
export const PARKED_SALE_DISCARDED = 'That parked sale was discarded';
/** #3202, #3203: a resume's refusal of a draft whose figures do not add up under today's settings, or that holds till money (`isLiveLeg`) and would open at another total or tax; the draft stays parked, unchanged. */
export const PARKED_SALE_SETTINGS_CHANGED = "The figures of this parked sale are not the same under the store's settings today, so it was not opened. It is still parked. It can be resumed once the settings are as they were when it was parked, or a manager can discard it.";
export const PARKED_SALE_SETTINGS_CHANGED_DISCARD = "The figures of this parked sale are not the same under the store's settings today, so it was not opened. It is still parked. It can be resumed once the settings are as they were when it was parked, or it can be discarded.";
/** The same refusal for a draft that holds a payment in motion, which nobody can discard: its own figures cannot be rebuilt, or the caller has no settle-only sale. */
export const PARKED_PENDING_SETTINGS_CHANGED = "The figures of this parked sale are not the same under the store's settings today, so it was not opened. It is still parked. It can be resumed once the settings are as they were when it was parked.";

/** U3 (b): the autosave record on a live sale's draft, a top-level `live` key of its `data` JSON (as T10's `parkedBy`). */
export interface LiveRecord { sessionId: string; registerId?: string; at: string }
export type RestartLegs = { recheck: readonly string[]; unknown: readonly string[] };
/** U3 (b): a live draft demoted to a parked sale (an unfinished sale from an earlier session), a top-level `unfinished` key. */
export interface UnfinishedRecord { sessionId: string; at: string }
export function liveRecord(data: unknown): LiveRecord | undefined {
  try {
    const { live } = savedDraft(data) as { live?: LiveRecord };
    if (live && typeof live === 'object' && [live.sessionId, live.at, ...('registerId' in live ? [live.registerId] : [])].every(value => typeof value === 'string' && value.length > 0)) return live;
  } catch { return undefined; }
}
/** #3606: the mark on a parked sale's copy while a till without a session has it open, a top-level `open` key; never beside `live`. */
export function openRecord(data: unknown): { at: string } | undefined {
  try {
    const { open } = savedDraft(data) as { open?: { at: string } };
    if (open && typeof open === 'object' && typeof open.at === 'string' && open.at) return open;
  } catch { return undefined; }
}
/** The stored copy of a sale in a cart, not a sale somebody parked: a live draft or an open parked copy. */
export const isCartCopy = (data: unknown) => !!(liveRecord(data) ?? openRecord(data));

/**
 * A live copy that is not a parked sale: a till holds the sale open, or the sale was finished or left by `newSale()` and the copy only waits for its removal.
 * No reader may resume, delete or approve it. An open parked copy counts as one too, also while the last write of a till that left it still runs.
 */
export const mountedLiveDraft = (drafts: RxCollection, id: string, data: unknown) => isCartCopy(data) &&
  (mountedSales.has(id) || isLeft(drafts, id) || (lastWriteRuns(id) && !!openRecord(data)));

/** U3 (b): an unfinished live draft becomes an ordinary parked sale, marked unfinished, from the session that wrote it. No-op when it is not live. */
export async function demoteLiveDraft(drafts: RxCollection, id: string, at: string, expected?: LiveRecord): Promise<boolean> {
  const doc = await drafts.findOne(id).exec();
  let changed = false;
  await doc?.incrementalModify((current: { data: string }) => {
    const live = liveRecord(current.data);
    changed = false;
    if (!live || (expected && (live.at !== expected.at || live.sessionId !== expected.sessionId))) return current;
    changed = true;
    const { live: _, ...saved } = JSON.parse(current.data);
    return { ...current, data: JSON.stringify({ ...saved, unfinished: { sessionId: live.sessionId, at } }) };
  });
  return changed;
}

function withTakenPayments(saved: Partial<Order>, matches: (leg: Payment) => boolean): Partial<Order> {
  let changed = false;
  const mark = (leg: Payment): Payment => {
    if (leg.status !== 'pending' || leg.locked || leg.captureMode !== 'server' || leg.providerTaken || !matches(leg)) return leg;
    changed = true;
    return { ...leg, providerTaken: true };
  };
  const payments = saved.payments?.map(mark), taxed = saved.exemptedFrom;
  const exemptedFrom = taxed && { ...taxed, payments: taxed.payments?.map(mark) };
  return changed ? { ...saved, payments, ...(exemptedFrom ? { exemptedFrom } : {}) } : saved;
}

export async function markDraftTaken(drafts: RxCollection, orderId: string, paymentId: string): Promise<void> {
  const doc = await drafts.findOne(orderId).exec();
  await doc?.incrementalModify((current: { data: string }) => {
    try {
      const saved = savedDraft(current.data), marked = withTakenPayments(saved, leg => leg.id === paymentId);
      return marked === saved ? current : { ...current, data: JSON.stringify(marked) };
    } catch { return current; }
  });
}

export async function markDraftFinished(drafts: RxCollection, orderId: string): Promise<void> {
  const doc = await drafts.findOne(orderId).exec();
  await doc?.incrementalModify((current: { data: string }) => {
    try {
      const saved = savedDraft(current.data);
      return saved && typeof saved === 'object' && !Array.isArray(saved)
        ? { ...current, data: JSON.stringify({ ...saved, finishedCopy: true }) } : current;
    } catch { return current; }
  });
}

export function unfinishedRecord(data: unknown): UnfinishedRecord | undefined {
  try {
    const { unfinished } = savedDraft(data) as { unfinished?: UnfinishedRecord };
    if (unfinished && typeof unfinished === 'object' && [unfinished.sessionId, unfinished.at].every(value => typeof value === 'string' && value.length > 0)) return unfinished;
  } catch { return undefined; }
}

export function discardedRecord(data: unknown): ParkedDiscardRecord | undefined {
  try {
    const { discarded } = savedDraft(data) as { discarded?: ParkedDiscardRecord };
    if (discarded && typeof discarded === 'object' && [discarded.at, discarded.sessionId, discarded.approvedBy].every(value => typeof value === 'string' && value.length > 0)) return discarded;
  } catch { return undefined; }
}

export function enteredPaymentOf(data: string): EnteredPayment | undefined {
  try {
    const { enteredPayment } = savedDraft(data) as { enteredPayment?: EnteredPayment };
    if (!enteredPayment || typeof enteredPayment !== 'object') return undefined;
    const { paymentId, registerId, method, methodId, amountMinor, reference, at } = enteredPayment;
    if (typeof paymentId === 'string' && paymentId && (method === 'cash' || method === 'external')
      && (registerId === undefined || typeof registerId === 'string')
      && Number.isInteger(amountMinor) && amountMinor > 0 && typeof at === 'string' && at
      && (methodId === undefined || typeof methodId === 'string')
      && (reference === undefined || typeof reference === 'string')) return enteredPayment;
  } catch { return undefined; }
}

export function discountsRemovedOf(data: string): DiscountsRemoved | null {
  try {
    const { discountsRemoved } = savedDraft(data) as { discountsRemoved?: DiscountsRemoved };
    if (!discountsRemoved || typeof discountsRemoved !== 'object') return null;
    const { discount, coupons } = discountsRemoved;
    if (typeof discount !== 'boolean' || !Array.isArray(coupons) || !coupons.every(code => typeof code === 'string')) return null;
    return discount || coupons.length ? { discount, coupons } : null;
  } catch { return null; }
}

/** Payments that cannot be read need discard approval, and so does any payment taken here that no refused order holds, with or without a register session (#3517). */
export function draftNeedsDiscardApproval(data: unknown): boolean {
  try {
    const saved = savedDraft(data);
    if (saved === null || typeof saved !== 'object') return true;
    if ('enteredPayment' in saved && enteredPaymentOf(String(data))) return true;
    const { payments } = saved;
    return payments !== undefined && (!Array.isArray(payments) || tillPayments(payments).some((leg) => countsTowardPaid(leg) && !leg.reopened));
  } catch { return true; }
}

export function stampDiscarded(data: unknown, record: ParkedDiscardRecord, voided?: ReadonlySet<string>): string {
  let saved: Partial<Order> | undefined;
  try { saved = savedDraft(data); } catch { saved = undefined; }
  if (voided?.size) {
    for (const payments of [saved?.payments, saved?.exemptedFrom?.payments]) {
      for (const leg of payments ?? []) if (voided.has(leg.id)) leg.status = 'voided';
    }
  }
  return JSON.stringify(saved !== null && typeof saved === 'object' ? { ...saved, discarded: record } : { discarded: record, raw: String(data) });
}

/** Ruling A3: OrderManager.newOrder and resumeOrder refuse to drop an active sale that holds captured money or a payment in motion. */
export const ACTIVE_SALE_HAS_PAYMENT = 'The active sale has a payment on it. Park it, or finish or void the payment, before you start or resume another sale.';

/** Whether a draft's saved data holds a leg in motion (pending or authorized); false for data that is not JSON or has no payments. */
export function draftHoldsPaymentInMotion(data: unknown): boolean {
  try {
    const { payments } = savedDraft(data);
    return Array.isArray(payments) && payments.some(leg => leg != null && isInMotion(leg));
  } catch {
    return false;
  }
}

// Only external legs keep partials: pending is unresolved, voided matches voided, and failed matches refunded.
function restorePartial({ method, status: legStatus, partial }: Payment): Pick<Payment, 'partial'> {
  if (method !== 'external' || !partial || typeof partial !== 'object' || (Object.getPrototypeOf(partial) !== Object.prototype && Object.getPrototypeOf(partial) !== null)) return {};
  const { chargedMinor, status, providerRefs, reference, resolution, resolvedBy, resolvedAt } = partial;
  if (!Number.isSafeInteger(chargedMinor) || chargedMinor < 0 || (status !== 'captured' && status !== 'authorized')) return {};
  const restored = { chargedMinor, status, providerRefs: providerRefs && typeof providerRefs === 'object' && (Object.getPrototypeOf(providerRefs) === Object.prototype || Object.getPrototypeOf(providerRefs) === null) ? providerRefs : {},
    ...(typeof reference === 'string' ? { reference } : {}) };
  if (legStatus === 'pending') return { partial: restored };
  if (((legStatus === 'voided' && resolution === 'voided') || (legStatus === 'failed' && resolution === 'refunded')) && typeof resolvedBy === 'string' && typeof resolvedAt === 'string') {
    return { partial: { ...restored, resolution, resolvedBy, resolvedAt } };
  }
  return {};
}

function draftExtras(data: unknown): Pick<ParkedOrderSummary, 'paidMinor' | 'balanceDueMinor' | 'firstItem' | 'billingName' | 'parkedBy' | 'unfinished' | 'openedAt' | 'lines'> {
  try {
    const saved = savedDraft(data);
    const billingName = addressPersonName(saleAddresses({ customer: saved.customer ?? null, addresses: saved.addresses }).billing);
    const { parkedBy } = saved as { parkedBy?: unknown };
    const unfinished = unfinishedRecord(data);
    return { paidMinor: capturedMinor(saved.payments ?? []), balanceDueMinor: saved.balanceDueMinor, firstItem: saved.lineItems?.[0]?.name,
      ...(typeof saved.createdAt === 'string' && saved.createdAt ? { openedAt: saved.createdAt } : {}),
      ...(Array.isArray(saved.lineItems) ? { lines: saved.lineItems
        .filter(line => line !== null && typeof line === 'object' && typeof line.name === 'string' && Number.isFinite(line.quantity))
        .map(({ name, quantity }) => ({ name, quantity })) } : {}),
      ...(billingName ? { billingName } : {}),
      ...(unfinished ? { unfinished } : {}),
      ...(typeof parkedBy === 'string' && parkedBy ? { parkedBy } : {}) };
  } catch {
    return {}; // an unreadable draft still lists, without these figures
  }
}

/**
 * S3: the till legs a session counts while no stored order counts them: captured, stamped with the session that took
 * them, not reopened (its refused order's, counted there) and not `counted` (an after-close sale's, in a closure already).
 * One rule for a parked draft (`parkedTakenLegs`) and the live sale (`useSale`'s `takenLegs`).
 */
export function sessionTakenLegs(payments: readonly Payment[], counted?: (leg: Payment) => boolean): Payment[] {
  return heldTillLegs(payments, counted).filter((leg) => typeof leg.sessionId === 'string');
}

/** The till legs taken with no session known, by the same rule: a closure names them (`taken_outside_session`) and counts none. */
export function outsideSessionLegs(payments: readonly Payment[], counted?: (leg: Payment) => boolean): Payment[] {
  return heldTillLegs(payments, counted).filter((leg) => typeof leg.noSessionRegisterId === 'string');
}

function heldTillLegs(payments: readonly Payment[], counted: (leg: Payment) => boolean = () => false): Payment[] {
  return tillPayments(payments).filter((leg) => countsTowardPaid(leg) && !leg.reopened && !counted(leg));
}

/** The parked order's non-empty currency, or undefined for missing or unreadable data. */
export function parkedCurrency(data: unknown): string | undefined {
  try {
    const { currency } = savedDraft(data);
    return typeof currency === 'string' && currency.length > 0 ? currency : undefined;
  } catch { return undefined; }
}

/** S3: a parked draft's taken legs (`sessionTakenLegs`), so their session counts their cash while the sale is parked. Unreadable data has none. */
export function parkedTakenLegs(data: unknown, legsOf = sessionTakenLegs): Payment[] {
  try {
    const payments = savedDraft(data).payments;
    return Array.isArray(payments) ? legsOf(payments) : [];
  } catch {
    return [];
  }
}

/** #1281: a parked draft's cash rounding entries on its taken legs (`parkedTakenLegs`), counted with those legs. Unreadable data has none. */
export function parkedCashRoundings(data: unknown): CashRounding[] {
  try {
    const entries: unknown = savedDraft(data).cashRoundings;
    if (!Array.isArray(entries)) return [];
    const taken = new Set(parkedTakenLegs(data).map((leg) => leg.id));
    return entries.filter((entry): entry is CashRounding => typeof entry?.paymentId === 'string' && Number.isFinite(entry?.minor) && taken.has(entry.paymentId));
  } catch {
    return [];
  }
}

/** T10: `options.parkedBy` (a non-empty `cashierRef`) is stamped as a top-level key of the `data` JSON, never a schema property. */
export async function writeOrderDraft(drafts: RxCollection, snapshot: Order, parts?: readonly CashRoundingPart[], options?: { parkedBy?: string; live?: LiveRecord; open?: { at: string; unfinished?: UnfinishedRecord }; restart?: RestartLegs; enteredPayment?: EnteredPayment; discountsRemoved?: DiscountsRemoved | null; over?: RxDocument; onMarkFailure?: () => void }): Promise<string> {
  const saved = parts?.length ? { ...snapshot, cashRoundingParts: parts } : snapshot;
  // Another hook may have restored this sale before the late answer arrived.
  const kept = (leg: Payment) => lateTaken.has(lateTakenKey(snapshot.id, leg.id));
  const waiting = snapshot.payments.filter(leg => !kept(leg));
  const record = {
    data: JSON.stringify({ ...withTakenPayments(saved, kept), ...(options?.parkedBy ? { parkedBy: options.parkedBy } : {}), ...(options?.live ? { live: options.live } : {}),
      ...(options?.open ? { open: { at: options.open.at }, unfinished: options.open.unfinished } : {}),
      ...(finishedCopies.has(snapshot.id) ? { finishedCopy: true } : {}),
      ...(options?.enteredPayment ? { enteredPayment: options.enteredPayment } : {}),
      ...(options?.discountsRemoved ? { discountsRemoved: options.discountsRemoved } : {}),
      ...(options?.restart?.recheck.length || options?.restart?.unknown.length ? { restart: options.restart } : {}) }),
    customerName: snapshot.customer?.name ?? '',
    itemCount: snapshot.lineItems.length,
    total: snapshot.totalMinor,
    parkedAt: new Date().toISOString(),
  };
  if (options?.over) await options.over.patch(record);
  else await drafts.upsert({ id: snapshot.id, ...record });
  try {
    for (const leg of waiting) if (kept(leg)) await markDraftTaken(drafts, snapshot.id, leg.id);
  } catch (error) {
    if (!options?.over) throw error;
    options.onMarkFailure?.();
  }
  return snapshot.id;
}

/**
 * Rebuilds a saved order on `taxContext`. Outside woo, a line with given rates, or from a draft before the taxFromClass
 * marker, keeps its stored rates. A line marked taxFromClass, fees and shipping, and under woo every line, re-derive
 * today's rates, except with `keepTaxRates` (row 497): then they hold their parked tax lines (under woo, only those with
 * every rate id), and the hold ends at the next build once no parked leg is still captured or in motion (#3669). A marked
 * line with no such leg to begin with keeps its stored rates. Granularity must match the draft's. `keepCoupons` puts the saved
 * coupons back as parked, figures and all, while an unlocked leg is live (ADR-077 d3, amended 2026-11-19); otherwise none.
 * Carried coupons always restore their priced amounts against the saved basis, keeping stale figures stale;
 * once such a sale holds money, a total or a tax that is not the parked one makes them stale too (#3188).
 * Throws a DisplayFiguresError for a sale with a returned line unless `allowReturnLines` is on.
 */
export function restoreOrderDraft(saved: Order & { cashRoundingParts?: unknown }, options: { currency: string; taxContext: TaxContext; keepTaxRates?: boolean; keepCoupons?: boolean; holdFigures?: boolean; allowReturnLines?: OrderBuilderOptions['allowReturnLines'] }): OrderBuilder {
  const builder = rebuildDraft(saved, options), order = builder.getSnapshot();
  const moved = order.totalMinor !== saved.totalMinor || order.taxMinor !== saved.taxMinor;
  if (!moved || order.couponPricesStale || !order.coupons?.some((c) => c.carried) || !saved.payments.some(holdsMoney)) return builder;
  // Compared here, on what the customer pays, and not on an exempt sale's taxed copy; that copy is what is rebuilt, so it gets the mark.
  const stale = { couponPricesStale: true as const };
  return rebuildDraft({ ...saved, ...stale, ...(saved.exemptedFrom ? { exemptedFrom: { ...saved.exemptedFrom, ...stale } } : {}) }, options);
}

const holdsMoney = (leg: Payment) => countsTowardPaid(leg) || isInMotion(leg);

/**
 * What a resume of `source` holds as parked. A payment, captured or in motion, holds the tax rates (and in `useSale` the prices) it was
 * taken against (u19, #3203). A live leg holds the parked coupons, given a display row per coupon (ADR-077 d3, amended 2026-11-19).
 */
export function draftKeeps(source: Order): { keepTaxRates: boolean; keepCoupons: boolean } {
  const { coupons, display, payments = [] } = source;
  const keepCoupons = !!coupons?.length && !coupons.every((coupon) => coupon.carried) && display.coupons?.length === coupons.length && payments.some(isLiveLeg);
  return { keepTaxRates: payments.some(holdsMoney), keepCoupons };
}

/** #3203: the parked sale holds till money, and `order`, rebuilt from it, has another total or tax than the parked record. */
export const paidDraftMoved = (saved: Order, order: Order) => (saved.payments ?? []).some(isLiveLeg)
  && (order.totalMinor !== saved.totalMinor || order.taxMinor !== saved.taxMinor);
/** #3203: every payment the parked sale holds is the store's (locked), and `order`, rebuilt from it, has another total: it opens, and the cashier is told. */
export const storePaidTotalMoved = ({ payments = [], totalMinor }: Order, order: Order) => payments.some(holdsMoney) && !payments.some(isLiveLeg)
  && order.totalMinor !== totalMinor;

/**
 * The parked sale at its own figures, under its own price mode and rounding, whatever today's settings say; they stay held once its payments
 * are voided. Null when it does not come out at the parked total and tax. A returned line stays whether or not the store still takes one: no line of a settle-only sale can change.
 */
export function restoreSettleOnly(saved: Order, currency: string, { rounding: _today, ...today }: TaxContext): OrderBuilder | null {
  const rounding = saved.taxRounding;
  const taxContext: TaxContext = { ...today, pricesIncludeTax: saved.pricesIncludeTax, ...(rounding ? { rounding } : {}),
    ...(rounding?.granularity === 'woocommerce' && !today.getTaxRates ? { getTaxRates: () => [] } : {}) };
  try {
    const builder = restoreOrderDraft(saved, { currency, taxContext, ...draftKeeps(saved), holdFigures: true, allowReturnLines: true });
    return paidDraftMoved(saved, builder.getSnapshot()) ? null : builder;
  } catch { return null; }
}

function rebuildDraft(saved: Parameters<typeof restoreOrderDraft>[0], options: Parameters<typeof restoreOrderDraft>[1]): OrderBuilder {
  if (saved.taxExempt) {
    if (!saved.exemptedFrom) throw new Error('restoreOrderDraft: an exempt draft must carry exemptedFrom');
    const builder = rebuildDraft({ ...saved.exemptedFrom, cashRoundingParts: saved.cashRoundingParts }, options);
    builder.setTaxExempt(true);
    if (saved.taxExemptReason) builder.setTaxExemptReason(saved.taxExemptReason);
    return builder;
  }
  const { currency, taxContext, allowReturnLines } = options;
  if (saved.lineItems.some((li) => li.quantity < 0) && !(typeof allowReturnLines === 'function' ? allowReturnLines() : allowReturnLines))
    throw new DisplayFiguresError('restoreOrderDraft: this store takes no returned line in a sale');
  const wooNow = taxContext.rounding?.granularity === 'woocommerce' && !!taxContext.getTaxRates;
  const items = [...saved.lineItems, ...saved.fees ?? [], ...saved.shipping ?? []];
  const heldRates = options.keepTaxRates && wooNow === (saved.taxRounding?.granularity === 'woocommerce') ? {
    legIds: (saved.payments ?? []).filter(holdsMoney).map((p) => p.id),
    taxLines: new Map(items.filter((i) => !wooNow || i.taxLines.every((t) => t.rateId !== undefined)).map((i) => [i.id, i.taxLines])),
  } : undefined;
  const builder = createOrderBuilder({
    currency,
    taxContext,
    allowReturnLines,
    ...(heldRates ? { heldRates } : {}),
    ...(options.holdFigures ? { holdFigures: true } : {}),
    id: saved.id,
    ...(saved.createdAt ? { createdAt: saved.createdAt } : {}), // #742: with every id below (fees and shipping replay whole)
    ...(saved.storeOrder !== undefined ? { storeOrder: saved.storeOrder } : {}),
    ...(saved.afterClose !== undefined ? { afterClose: saved.afterClose } : {}),
    ...(saved.reopenedFor !== undefined ? { reopenedFor: saved.reopenedFor } : {}),
  });

  // Restore state from saved order
  // A customer whose email or id order.create would refuse (see useSale's setCustomer) isn't restored.
  if (saved.customer && !customerRefusal(saved.customer)) {
    builder.setCustomer(saved.customer);
  }
  if (saved.addresses) builder.setAddresses(saved.addresses, saved.addressSource ?? 'entered');
  if (saved.note) {
    builder.setNote(saved.note);
  }
  if (saved.meta?.length) builder.setMeta(saved.meta);

  // Payments come first so that a held paid draft's lines are held when they are added (row 497).
  // Restore payments
  for (const payment of saved.payments) {
    const captureMode = legCaptureMode(payment.captureMode);
    const release = payment.release;
    builder.addPayment({
      id: payment.id,
      method: payment.method,
      amountMinor: payment.amountMinor,
      tenderedMinor: payment.tenderedMinor,
      changeMinor: payment.changeMinor,
      reference: payment.reference,
      ...(payment.status !== undefined ? { status: payment.status } : {}),
      ...restorePartial(payment),
      ...(payment.status === 'voided' && release && (release.status === 'pending' || release.status === 'authorized')
        && typeof release.reason === 'string' && release.reason.trim() && release.reason.length <= 500 && isTakenAt(release.at)
        && typeof release.approvedBy === 'string' && release.approvedBy.trim() && release.approvedBy.length <= 255
        && (release.approvedByName === undefined || (typeof release.approvedByName === 'string' && release.approvedByName.length <= 255))
        ? { release } : {}),
      ...(payment.storePaymentId !== undefined ? { storePaymentId: payment.storePaymentId } : {}),
      ...(payment.locked !== undefined ? { locked: payment.locked } : {}),
      ...(payment.reopened !== undefined ? { reopened: payment.reopened } : {}),
      ...(payment.methodId !== undefined ? { methodId: payment.methodId } : {}),
      ...(captureMode !== undefined ? { captureMode } : {}),
      ...(typeof payment.paymentIntentId === 'string' && payment.paymentIntentId.length >= 1 && payment.paymentIntentId.length <= 255 && !payment.paymentIntentId.includes('\u0000') ? { paymentIntentId: payment.paymentIntentId } : {}),
      ...(payment.captureBarred === true ? { captureBarred: true } : {}),
      ...(payment.status === 'pending' && captureMode === 'server' && payment.providerTaken === true ? { providerTaken: true } : {}),
      ...(payment.units !== undefined ? { units: payment.units } : {}),
      ...(isTakenAt(payment.takenAt) ? { takenAt: payment.takenAt } : {}),
      ...(typeof payment.sessionId === 'string' ? { sessionId: payment.sessionId } : {}),
      ...(typeof payment.noSessionRegisterId === 'string' ? { noSessionRegisterId: payment.noSessionRegisterId } : {}),
      ...(payment.sentWithoutSession === true ? { sentWithoutSession: true } : {}),
      ...(Array.isArray(payment.soldInSessionIds) && payment.soldInSessionIds.length && payment.soldInSessionIds.every((id: unknown) => typeof id === 'string')
        ? { soldInSessionIds: payment.soldInSessionIds } : {}),
    });
  }

  const parts = saved.cashRoundingParts;
  const restoredLegs = new Map(builder.getSnapshot().payments.map(leg => [leg.id, leg]));
  const entries = saved.cashRoundings ?? [];
  let rounding: readonly (CashRounding | CashRoundingPart)[] = entries;
  if (Array.isArray(parts) && parts.every((part): part is CashRoundingPart =>
    typeof part?.paymentId === 'string' && restoredLegs.has(part.paymentId) && Number.isFinite(part.minor)
    && ['settle', 'pick', 'writeOff', 'unknown'].includes(part.kind)
    && Array.isArray(part.dependsOn) && part.dependsOn.every((id: unknown) => typeof id === 'string')
    && (part.rule === undefined || (Number.isFinite(part.rule?.incrementMinor) && ['nearest', 'up', 'down'].includes(part.rule.mode))))) {
    const sums = new Map<string, number>();
    for (const part of parts) {
      if (countsTowardPaid(restoredLegs.get(part.paymentId)!)) sums.set(part.paymentId, (sums.get(part.paymentId) ?? 0) + part.minor);
    }
    for (const [id, minor] of sums) if (minor === 0) sums.delete(id);
    if (entries.length === sums.size && entries.every(entry => sums.get(entry.paymentId) === entry.minor && sums.delete(entry.paymentId))) rounding = parts;
  }
  for (const entry of rounding) builder.addCashRounding(entry);

  // Restore line items and their discounts
  // Held rates and figures keep the class too: the builder puts the parked rate on it, and today's once the hold ends (#3669).
  const rederives = (line: LineItem) => line.taxFromClass === true
    && (!options.keepTaxRates || options.holdFigures === true || !!heldRates?.legIds.length);
  // For the carried coupon's basis below: lines on parked rates, whether given or held by the builder.
  const onParkedRates = (line: LineItem) => !(line.taxFromClass === true && (!options.keepTaxRates || options.holdFigures === true))
    && taxContext.rounding?.granularity !== 'woocommerce';
  for (const line of saved.lineItems) {
    const lineId = builder.addLine({
      id: line.id,
      productId: line.productId,
      separate: true,
      ...(line.storeLineId !== undefined ? { storeLineId: line.storeLineId } : {}),
      custom: line.custom,
      ...(line.virtual ? { virtual: line.virtual } : {}),
      ...(line.downloadable ? { downloadable: line.downloadable } : {}),
      taxStatus: line.taxStatus,
      // A custom line keeps its class beside its parked rates: the store reads a missing one as the standard class.
      ...(onParkedRates(line) && !rederives(line) && !line.custom ? {} : { taxClass: line.taxClass }),
      variantId: line.variantId,
      ...(line.stockPoolId !== undefined ? { stockPoolId: line.stockPoolId } : {}),
      ...(line.unavailable !== undefined ? { unavailable: line.unavailable } : {}),
      name: line.name,
      ...(line.attributes !== undefined ? { attributes: line.attributes } : {}),
      ...(line.anyAttributes !== undefined ? { anyAttributes: line.anyAttributes } : {}),
      sku: line.catalogueSku ?? line.sku,
      imageUrl: line.imageUrl,
      unitPrice: { amount: line.unitPriceMinor, currency, taxInclusive: line.taxInclusive },
      ...(line.typedPrice ? { typedPrice: line.typedPrice } : {}),
      ...(line.regularUnitPriceMinor !== undefined ? { regularUnitPriceMinor: line.regularUnitPriceMinor } : {}),
      quantity: line.quantity,
      ...(rederives(line) ? {} : { taxRates: line.taxLines.map(({ code, ratePpm }) => ({ code, ratePpm })) }),
    });
    if (line.catalogueSku !== undefined) builder.updateLine(lineId, { sku: line.sku });
    for (const discount of line.discounts) {
      builder.applyLineDiscount(lineId, {
        id: discount.id,
        type: discount.type,
        value: discount.value,
        label: discount.label,
        couponCode: discount.couponCode,
      });
    }
  }

  for (const fee of saved.fees ?? []) builder.addFee(fee);
  for (const charge of saved.shipping ?? []) builder.addShipping(charge);

  // Restore order-level discounts
  for (const discount of saved.discounts) {
    builder.applyOrderDiscount({
      id: discount.id,
      ...(discount.basisMinor !== undefined ? { basisMinor: discount.basisMinor } : {}),
      type: discount.type,
      value: discount.value,
      label: discount.label,
      couponCode: discount.couponCode,
    });
  }

  // Coupons are re-applied by the sale with fresh coupon data (ADR-077 d3), except carried coupons and keepCoupons below.
  if (saved.coupons?.some((c) => c.carried) && !saved.coupons.every((c) => c.carried)) throw new Error('restoreOrderDraft: a draft cannot mix carried and redeemable coupons');
  if (saved.coupons?.length && saved.coupons.every((coupon) => coupon.carried)) {
    // A line given its parked rates is rebuilt without its class (a custom line keeps it) or a mapped rate code: that is the
    // restore's doing, not a change to the sale, so the basis reads those two fields from the rebuilt line (#3184).
    // Two rules refuse a sale that changed settings may move (basis '' never matches). Here, on the settings: another price
    // mode or rounding strategy marks a sale with a class on such a line, money or not; any other sale is compared exactly
    // as it was saved. In restoreOrderDraft, on the figures: a sale that holds money is marked when its total or its tax is
    // not the parked one, whatever moved it, since a product line given its rates has no class to tell by (#3188).
    const sameSettings = saved.pricesIncludeTax === taxContext.pricesIncludeTax
      && JSON.stringify(saved.taxRounding ?? DEFAULT_TAX_ROUNDING) === JSON.stringify(taxContext.rounding ?? DEFAULT_TAX_ROUNDING);
    const staleBySettings = !sameSettings && saved.lineItems.some((li) => onParkedRates(li) && li.taxClass !== undefined);
    const rebuilt = new Map(builder.getSnapshot().lineItems.map((li) => [li.id, li]));
    const basis = staleBySettings ? '' : couponPricingBasis({ ...saved, lineItems: saved.lineItems.map((li) => sameSettings && onParkedRates(li)
      ? { ...li, taxClass: rebuilt.get(li.id)!.taxClass, taxLines: rebuilt.get(li.id)!.taxLines } : li) });
    builder.setCoupons(saved.coupons.map((c) => c.code), { kind: 'store-priced', carried: true,
      priced: new Map(saved.coupons.map((c) => [c.code, { couponId: c.couponId,
        lines: (c.lines ?? []).filter((l) => l.amountMinor !== undefined).map(({ lineId, amountMinor }) => ({ lineId, amountMinor: amountMinor! })) }])),
      basis: saved.couponPricesStale ? '' : basis });
    return builder;
  }
  // Kept only with a display row per coupon; a draft parked stale keeps its figures but stays stale (basis '' never matches).
  if (options.keepCoupons && saved.coupons?.length && saved.display.coupons?.length === saved.coupons.length) {
    const restored = builder.getSnapshot();
    // The kept lines carry their parked rates (order-builder keptOn), so the basis must too: a Woo line re-derives today's rate (F5).
    const parkedRates = new Map(saved.lineItems.map((li) => [li.id, li.taxLines]));
    const keptBasis = couponPricingBasis({ ...restored, lineItems: restored.lineItems.map((li) => ({ ...li, taxLines: parkedRates.get(li.id) ?? li.taxLines })) });
    builder.setCoupons(saved.coupons.map((coupon) => coupon.code), { kind: 'kept', coupons: saved.coupons,
      displayRows: saved.display.coupons.map((row) => row.amountMinor), lines: new Map(saved.lineItems.map((li) => [li.id, li])),
      basis: saved.couponPricesStale ? '' : keptBasis, linesBasis: couponPricingBasis({ ...restored, customer: null }),
      legIds: saved.payments.filter(isLiveLeg).map((p) => p.id) });
  }
  return builder;
}

export function parkedOrderSummaries$(drafts: RxCollection): Observable<ParkedOrderSummary[]> {
  return combineLatest([drafts.find().$, mountedSalesChanged.pipe(startWith(undefined))]).pipe(
    map(([docs]) =>
      docs.flatMap((doc) => {
        const json = doc.toJSON() as any;
        if (discardedRecord(json.data)) return [];
        if (liveRecord(json.data) || mountedLiveDraft(drafts, json.id, json.data)) return [];
        return {
          id: json.id,
          customerName: json.customerName || undefined,
          itemCount: json.itemCount ?? 0,
          totalMinor: json.total ?? 0,
          parkedAt: json.parkedAt ?? '',
          source: 'local' as const,
          ...draftExtras(json.data),
        };
      }),
    ),
    distinctUntilChanged((a, b) => JSON.stringify(a) === JSON.stringify(b)),
  );
}
