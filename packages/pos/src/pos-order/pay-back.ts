import { wireMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import type { CashRounding, Order, Payment } from '../order/types';
import type { PosOrderPayment } from './types';
import { roundToIncrement } from '../tender/cash-rounding';
import { countsTowardPaid } from '../tender/payment-legs';

/** How a reopened sale's held card leg ended (vendurepos/app#875). 'cancelled' means the provider confirmed the cancel.
 * 'released' means the till let the hold go after the provider had no record of it (#1980); it may still be held at the provider. */
export type HoldEndReason = 'released' | 'cancelled';

/** An ended hold written before the field existed reads as 'cancelled'. */
export function readHoldEndReason(payment: { holdCancelledMinor?: number; holdEndReason?: HoldEndReason }): HoldEndReason | undefined {
  if ((payment.holdCancelledMinor ?? 0) <= 0) return undefined;
  return payment.holdEndReason === 'released' ? 'released' : 'cancelled';
}

export type PayBackKind = 'cash_returned' | 'terminal_refund_owed';
export type PayBackRefusal = 'server_leg' | 'leg_not_refundable';
/** `atProvider`: the till can neither make nor check this refund, so a person makes it at the payment provider. Shown before a discard, never stored. */
export interface PayBackCut { paymentId: string; minor: number; kind: PayBackKind; atProvider?: true }
export type PayBackPlan = { cuts: PayBackCut[] } | { refusal: PayBackRefusal };
export type DiscardPayBackPlan = { cuts: PayBackCut[] } | { refusal: PayBackRefusal; paymentId: string };

/** #1895 (desk D1/D3, 6 Dec 2026): every counting till leg paid back in full. A full refund is not a partial one, so
 * refunds.partial does not block it; a server leg or a method with refunds.via 'none' (or no descriptor) refuses the whole plan.
 * `atProvider` (#3215) records those as owed at the provider instead: `capturedReaderIds` names the reader payments the provider
 * says it already took. Any other reader payment may still be cancelled, so it still refuses. */
export function planDiscardPayBack(
  payments: readonly { id: string; method: string; methodId?: string; amountMinor: number; captureMode?: string; status?: Payment['status']; locked?: boolean; storePaymentId?: string }[],
  methods: readonly PaymentMethodDescriptor[],
  atProvider?: { capturedReaderIds: ReadonlySet<string> },
): DiscardPayBackPlan {
  const cuts: PayBackCut[] = [];
  for (const leg of payments) {
    if (!countsTowardPaid(leg) || leg.locked || leg.storePaymentId !== undefined || leg.amountMinor <= 0) continue;
    const reader = leg.captureMode === 'server', refunds = payBackDescriptor(methods, leg)?.capabilities.refunds;
    if (reader && !atProvider?.capturedReaderIds.has(leg.id)) return { refusal: 'server_leg', paymentId: leg.id };
    if (reader || (leg.method !== 'cash' && (!refunds || refunds.via === 'none'))) {
      if (!atProvider) return { refusal: 'leg_not_refundable', paymentId: leg.id };
      cuts.push({ paymentId: leg.id, minor: leg.amountMinor, kind: 'terminal_refund_owed', atProvider: true });
    } else cuts.push({ paymentId: leg.id, minor: leg.amountMinor, kind: leg.method === 'cash' ? 'cash_returned' : 'terminal_refund_owed' });
  }
  return { cuts };
}

/** A rejected original with every leg at zero and at least one paid back or its hold cancelled. */
export function discardedWithPayBack(order: { syncStatus?: string; payments: readonly { amountMinor?: number; paidBackMinor?: number; holdCancelledMinor?: number }[] }): boolean {
  return order.syncStatus === 'rejected' && order.payments.every((leg) => leg.amountMinor === 0)
    && order.payments.some((leg) => (leg.paidBackMinor ?? 0) > 0 || (leg.holdCancelledMinor ?? 0) > 0);
}

type PayBackSale = Pick<Order, 'reopenedFor' | 'storeOrder' | 'afterClose' | 'paidMinor' | 'totalMinor' | 'payments'>;

/**
 * How much of what a reopened sale holds beyond its total is paid back, recorded on its payments; the rest is ordinary change.
 * An unknown_variant sale pays all of it back. A coupon_invalid or total_mismatch sale has no mark but its `reopened` payments:
 * new cash, and reopened cash that no register session counted, give it as ordinary change when they cover it.
 */
export function payBackOwedMinor(order: PayBackSale): number {
  const over = order.paidMinor - order.totalMinor;
  if (order.storeOrder || order.afterClose || over <= 0) return 0;
  if (order.reopenedFor === 'unknown_variant') return over;
  const counting = order.payments.filter(countsTowardPaid);
  if (!counting.some((leg) => leg.reopened)) return 0;
  const sum = (legs: Payment[]) => legs.reduce((total, leg) => total + leg.amountMinor, 0);
  const ordinaryCash = counting.filter((leg) => leg.method === 'cash' && !leg.locked && leg.tenderedMinor === undefined
    && (!leg.reopened || leg.sessionId === undefined));
  return over <= sum(ordinaryCash) ? 0 : over - sum(ordinaryCash.filter((leg) => !leg.reopened));
}

/** The newest card payment that stops a pay-back because its method gives no part refund. */
function payBackBlocker(payments: readonly Payment[], methods: readonly PaymentMethodDescriptor[]): Payment | undefined {
  return payments.filter((leg) => {
    const refunds = payBackDescriptor(methods, leg)?.capabilities.refunds;
    return countsTowardPaid(leg) && leg.method !== 'cash' && !leg.locked && leg.captureMode !== 'server' && (!refunds?.partial || refunds.via === 'none');
  }).at(-1);
}

/** Which payments pay back what `payBackOwedMinor` says, or why none can; null when nothing is owed. `paymentId` is the payment that blocks a `leg_not_refundable`. */
export function payBackPlan(order: PayBackSale, methods: readonly PaymentMethodDescriptor[]):
  { owedMinor: number; cuts: PayBackCut[] } | { owedMinor: number; refusal: PayBackRefusal; paymentId?: string } | null {
  const owedMinor = payBackOwedMinor(order);
  if (owedMinor === 0) return null;
  const payments = order.reopenedFor === 'unknown_variant' ? order.payments : order.payments.filter((leg) => leg.reopened);
  const plan = planPayBack(payments, owedMinor, methods);
  if ('cuts' in plan) return { owedMinor, cuts: plan.cuts };
  const blocker = plan.refusal === 'leg_not_refundable' ? payBackBlocker(payments, methods) : undefined;
  return { owedMinor, refusal: plan.refusal, ...(blocker ? { paymentId: blocker.id } : {}) };
}

/** The planned pay-back cuts, or undefined when the sale pays nothing back or none can be planned. Shared by the Tender pane, the closing ledger and the customer display. */
export function payBackCuts(order: PayBackSale, methods: readonly PaymentMethodDescriptor[]): PayBackCut[] | undefined {
  const plan = payBackPlan(order, methods);
  return plan && 'cuts' in plan ? plan.cuts : undefined;
}

/**
 * #3215: whether a new payment has to be given back before a cheaper reopened sale can go on: beside a possible pay-back, new cash
 * with no amount handed over; beside a refused one, any new payment, since it hides the discard. Never while the reader payment that
 * refuses may still be cancelled (`readerTaken` false): that comes first. A new reader payment is not one the till can give back.
 */
export function newPaymentFirst(order: Pick<Order, 'reopenedFor' | 'payments'>, plan: ReturnType<typeof payBackPlan>, readerTaken: boolean): boolean {
  if (!plan || order.reopenedFor === 'unknown_variant') return false;
  const added = order.payments.filter((leg) => countsTowardPaid(leg) && !leg.reopened && !leg.locked && leg.captureMode !== 'server' && leg.amountMinor > 0);
  if ('cuts' in plan) return added.some((leg) => leg.method === 'cash' && leg.tenderedMinor === undefined);
  return added.length > 0 && (plan.refusal !== 'server_leg' || readerTaken);
}

/**
 * A reopened sale's cash rounding, worked out again for its current total (uvp1b, desk rulings Q7 and Q13): the total, the
 * entries that make it, and the pay-back they were chosen for. `last_line`: nothing is left to pay for. `rounding_changed`:
 * the till's rounding cannot make the total. A `plan` that refuses says why no payment can pay the difference back.
 */
export function reworkCashRounding(
  sale: Pick<Order, 'cashRoundings' | 'totalMinor' | 'paidMinor' | 'payments' | 'lineItems'>,
  methods: readonly PaymentMethodDescriptor[], cashRounding: boolean,
): { refusal: 'last_line' | 'rounding_changed' } | { totalMinor: number; entries: readonly CashRounding[]; plan: PayBackPlan; blocker?: Payment } {
  const previous = sale.cashRoundings ?? [];
  const goods = sale.totalMinor - previous.reduce((sum, entry) => sum + entry.minor, 0);
  const counting = sale.payments.filter(countsTowardPaid), cash = counting.filter((leg) => leg.method === 'cash');
  const nonCash = counting.filter((leg) => leg.method !== 'cash');
  let total = sale.totalMinor, entries: readonly CashRounding[] = previous, delta = 0, owner: Payment | undefined;
  const lastCash = cash.at(-1), rule = lastCash && payBackDescriptor(methods, lastCash)?.defaults.rounding;
  const canRound = cashRounding && rule !== undefined && rule !== null;
  if (sale.paidMinor > goods || (canRound && sale.paidMinor > sale.totalMinor)) { // desk ruling Q7 (5 Dec 2026): re-work the rounding whenever paid > the current total.
    entries = [];
    const remainder = goods - nonCash.reduce((sum, leg) => sum + leg.amountMinor, 0);
    if (canRound && rule && remainder > 0) {
      const rounded = roundToIncrement(remainder, rule.incrementMinor, rule.mode);
      delta = rounded - remainder;
      if (rounded === 0) {
        owner = nonCash.at(-1);
        if (!owner) return { refusal: 'last_line' };
      }
    }
    total = goods + delta;
    // desk ruling Q7: a reopened sale never asks for more than was paid; the entry absorbs it, under one step.
    if (total > sale.paidMinor) { delta = sale.paidMinor - goods; total = sale.paidMinor; owner = undefined; }
    if (delta !== 0 && (!canRound || !rule || Math.abs(delta) >= rule.incrementMinor)) return { refusal: 'rounding_changed' };
  }
  if (!sale.lineItems.length || total <= 0) return { refusal: 'last_line' };
  const plan = planPayBack(sale.payments, sale.paidMinor - total, methods);
  if ('refusal' in plan) return { totalMinor: total, entries, plan, blocker: payBackBlocker(sale.payments, methods) };
  const cutOf = (paymentId: string) => plan.cuts.find((cut) => cut.paymentId === paymentId)?.minor ?? 0;
  // Desk ruling Q13 (a): a kept rounding entry may not name a leg the pay-back cuts to 0 (finalize refuses it).
  if (entries.some((entry) => {
    const leg = sale.payments.find((payment) => payment.id === entry.paymentId), cut = cutOf(entry.paymentId);
    return leg !== undefined && cut > 0 && cut >= leg.amountMinor;
  })) return { refusal: 'rounding_changed' };
  if (delta !== 0) {
    owner ??= cash.reverse().find((leg) => leg.amountMinor > cutOf(leg.id));
    if (!owner) return { refusal: 'last_line' };
    entries = [{ paymentId: owner.id, minor: delta }];
  }
  return { totalMinor: total, entries, plan };
}

/** True when two lists of rounding entries say the same, in order. */
export function sameRoundings(a: readonly CashRounding[], b: readonly CashRounding[]): boolean {
  return a.length === b.length && a.every((entry, index) => entry.paymentId === b[index].paymentId && entry.minor === b[index].minor);
}

/** Mirrors finalize.ts's cut loop so the display can show the cut before the sale completes. */
export function markPayBackCuts(payments: readonly PosOrderPayment[], cuts: readonly PayBackCut[]): PosOrderPayment[] {
  return payments.map((leg) => {
    const payment = { ...leg }, cut = cuts.find((entry) => entry.paymentId === leg.id);
    if (!cut) return payment;
    payment.amountMinor -= cut.minor;
    if (payment.method === 'cash' && payment.tenderedMinor !== undefined) payment.changeMinor = (payment.changeMinor ?? 0) + cut.minor;
    payment.paidBackMinor = cut.minor;
    payment.paidBackKind = cut.kind;
    return payment;
  });
}

export function payBackDescriptor(methods: readonly PaymentMethodDescriptor[], leg: Pick<Payment, 'method' | 'methodId'>) {
  return methods.find((method) => method.id === (leg.methodId ?? leg.method) && wireMethodOf(method) === leg.method);
}

export function planPayBack(
  payments: readonly Pick<Payment, 'id' | 'method' | 'methodId' | 'amountMinor' | 'captureMode' | 'status' | 'locked'>[],
  overpaidMinor: number, methods: readonly PaymentMethodDescriptor[],
): PayBackPlan {
  const cuts: PayBackCut[] = [];
  if (overpaidMinor <= 0) return { cuts };
  const legs = payments.filter((leg) => countsTowardPaid(leg) && !leg.locked).reverse();
  let left = overpaidMinor;
  for (const kind of ['cash_returned', 'terminal_refund_owed'] as const) {
    for (const leg of legs) {
      if (leg.captureMode === 'server' || (leg.method === 'cash') !== (kind === 'cash_returned')) continue;
      if (kind === 'terminal_refund_owed') {
        const refunds = payBackDescriptor(methods, leg)?.capabilities.refunds;
        if (!refunds?.partial || refunds.via === 'none') continue;
      }
      const minor = Math.min(left, leg.amountMinor);
      if (minor > 0) {
        cuts.push({ paymentId: leg.id, minor, kind });
        left -= minor;
        if (left === 0) return { cuts };
      }
    }
  }
  return { refusal: legs.some((leg) => leg.captureMode === 'server') ? 'server_leg' : 'leg_not_refundable' };
}
/** The legs order.create sends (desk ruling Q6, 5 Dec 2026); the store's `recorded` count is over these. */
export function sentPayments<T extends { amountMinor: number; paidBackMinor?: number; holdCancelledMinor?: number }>(payments: readonly T[]): T[] {
  return payments.filter((payment) => !(payment.amountMinor === 0 && ((payment.paidBackMinor ?? 0) > 0 || (payment.holdCancelledMinor ?? 0) > 0)));
}
