/**
 * The live sale as customer-display calls (ADR-085 U1), ported from WCPOS v2 (monorepo 51e7c4351)
 * core/screens/main/pos/customer-display/snapshot-source.tsx and core/services/customer-display/ledger.ts.
 * Not ported: v2's coupon debounce (TallyUI has no COUPON_TOTALS_DEBOUNCE_MS yet) and its mount counter (one publisher per link).
 */
import { defaultPaymentMethods, type PaymentMethodDescriptor } from '@tallyui/core';
import type { Order, Payment, SentOrder } from '../order';
import { markPayBackCuts, payBackCuts } from '../pos-order/pay-back';
import type { PosOrder } from '../pos-order/types';
import { buildReceiptData } from '../receipt/build-receipt-data';
import type { ReceiptConfig } from '../receipt/types';
import type { SaleStage } from '../sale/use-sale';
import { countsTowardPaid, legStatus } from '../tender/payment-legs';
import { callDisplay, type DisplayCall, type DisplayLink } from './display-link';
import type { DisplayPayment } from './protocol';

export interface SaleDisplayOptions {
  /** The receipt config used to build what the display shows. Default: `{ storeName: '' }`. */
  receipt?: ReceiptConfig;
  /** Without this override the publisher sends the connector descriptor title (receipt.paymentMethods, matched by methodId ?? method), or '' when none matches. */
  methodTitle?: (method: string) => string;
  /** Shown with a declined leg (v2 passes its translated "payment declined"). Default: no message. */
  declinedMessage?: string;
}

/** The sale as useSale exposes it: its live order and its stage. */
export interface SaleDisplayInput { order: Order; stage: SaleStage }

export interface SaleDisplayPublisher {
  update(sale: SaleDisplayInput): void;
  /** Shows idle (v2 publishes display.idle on unmount); later updates do nothing. */
  close(): void;
}

/** v2 ledger.ts derivePaymentEvent on TallyUI legs. Pure. */
export function derivePaymentEvent(
  previous: readonly Payment[], next: readonly Payment[],
  wasCompleted: boolean, completed: boolean,
  balanceDueMinor: number, options: Pick<SaleDisplayOptions, 'methodTitle' | 'declinedMessage'> & { paymentMethods?: readonly PaymentMethodDescriptor[] } = {},
): DisplayPayment | null {
  const label = (payment: Payment) => {
    if (options.methodTitle) return options.methodTitle(payment.method);
    if (!options.paymentMethods) return payment.method;
    const descriptor = options.paymentMethods.find(({ id }) => id === (payment.methodId ?? payment.method))
      ?? (payment.methodId === undefined ? defaultPaymentMethods().find(({ id }) => id === payment.method) : undefined);
    return descriptor?.title.trim() ?? '';
  };
  const leg = (payment: Payment) => ({
    method: label(payment), amountMinor: payment.amountMinor,
    ...(payment.tenderedMinor !== undefined ? { tenderedMinor: payment.tenderedMinor, changeMinor: payment.changeMinor } : {}),
  });
  const complete = (row?: Payment): DisplayPayment => {
    const captured = next.filter((payment) => legStatus(payment) === 'captured');
    const last = row ?? captured.at(-1);
    return { state: 'complete', ...(last ? { leg: leg(last) } : {}),
      ...(captured.length >= 2 ? { legs: captured.map((payment) => ({ method: label(payment), amountMinor: payment.amountMinor })) } : {}) };
  };
  if (!wasCompleted && completed) return complete();
  const before = new Map(previous.map((payment) => [payment.id, payment]));
  const row = next.filter((payment) => {
    // The till could not check a released payment, so don't tell the customer it was declined.
    if (payment.release) return false;
    const old = before.get(payment.id);
    return !old || legStatus(old) !== legStatus(payment);
  }).at(-1);
  if (!row) return null;
  const status = legStatus(row);
  if (balanceDueMinor === 0 && status === 'captured') return complete(row);
  if (status === 'failed' || status === 'voided') {
    const { declinedMessage } = options;
    return { state: 'declined', leg: leg(row), ...(declinedMessage === undefined ? {} : { message: declinedMessage }) };
  }
  // The reader approved the card: shown as approved, never as paid (v2, ADR 0040 D6).
  if (status === 'authorized' || status === 'captured') return { state: 'approved', leg: leg(row) };
  if (!before.has(row.id) && status === 'pending') return { state: 'started', leg: leg(row) };
  return null;
}

/** v2's CustomerDisplaySnapshotSource without React: each `update` shows the sale's cart, payment or idle. */
export function createSaleDisplayPublisher(link: DisplayLink, options: SaleDisplayOptions = {}): SaleDisplayPublisher {
  let prior: { orderId: string; payments: readonly Payment[]; completed: boolean } | null = null;
  let lastPayment: { orderId: string; payment: DisplayPayment } | null = null;
  let lastKey = '';
  let closed = false;
  // The same call as the last one is not made again (the link dedups too; this skips building its envelope).
  const send = (...call: DisplayCall) => {
    const key = JSON.stringify(call);
    if (key === lastKey) return;
    lastKey = key;
    callDisplay(link, call);
  };
  return {
    update({ order, stage }) {
      if (closed) return;
      const completed = stage.kind === 'receipt';
      const shown: SentOrder = stage.kind === 'receipt' ? stage.order : order;
      const sameOrder = prior === null || prior.orderId === shown.id;
      if (!sameOrder || shown.payments.some((payment) =>
        payment.release && !prior?.payments.find((old) => old.id === payment.id)?.release)) lastPayment = null;
      const remember = () => { prior = { orderId: shown.id, payments: shown.payments, completed }; };
      // An empty order shows idle; the link holds it back until afterCompleteMs after a complete.
      if (!shown.lineItems.length && !shown.fees?.length && !shown.shipping?.length) {
        send('cart', null);
        return remember();
      }
      const input = { ...shown, payments: shown.payments.filter(countsTowardPaid) }, config = options.receipt ?? { storeName: '' };
      const cuts = completed ? undefined : payBackCuts(shown, options.receipt?.paymentMethods ?? defaultPaymentMethods()); // finalize.ts's own fallback, so the display plans what finalize cuts
      const receipt = completed ? buildReceiptData(input, config, stage.posOrder) : cuts?.length
        ? buildReceiptData(input, config, { payments: markPayBackCuts(input.payments as PosOrder['payments'], cuts) }) : buildReceiptData(input, config);
      // The display renders no tax IDs, so they are not sent to it.
      delete receipt.header.customerTaxIds;
      // A switch to another sale is never a payment event.
      const event = sameOrder ? derivePaymentEvent(prior?.payments ?? [], shown.payments, prior?.completed ?? false,
        completed, shown.balanceDueMinor, { ...options, paymentMethods: options.receipt?.paymentMethods ?? defaultPaymentMethods() }) : null;
      if (event) {
        lastPayment = { orderId: shown.id, payment: event };
        send('payment', receipt, event);
      } else if (stage.kind === 'tender' || completed) {
        // A cash tender adds no pending leg: the display stays on the payment screen while the cashier tenders.
        // On the receipt the live builder may still emit: the complete stays up, on the link's original idle timer.
        const held = lastPayment?.orderId === shown.id ? lastPayment.payment : null;
        send('payment', receipt, held ?? { state: completed ? 'complete' : 'started' });
      } else {
        send('cart', receipt);
      }
      remember();
    },
    close() {
      if (closed) return;
      closed = true;
      link.showCart(null);
    },
  };
}
