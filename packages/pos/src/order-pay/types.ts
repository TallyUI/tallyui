import type { OrderPayRefusal, PaymentMethodKind } from '@tallyui/core';

/** One store payment the page took, as the store names it; `drawer` when its method is in the attempt's drawer set. */
export interface OrderPayRecordPayment {
  id?: string;
  method: string;
  title?: string;
  kind?: PaymentMethodKind;
  amountMinor: number;
  drawer: boolean;
}

/** What the store says the page took for one attempt. PR 3 applies it once per attemptId. */
export interface OrderPayRecord {
  attemptId: string; saleId: string; storeOrderId: string;
  payments: OrderPayRecordPayment[];
  /** Sum of the store's payments: what the till records as paid. */
  paidMinor: number;
  /** Sum of the payments tagged drawer. */
  drawerMinor: number;
  /** The store's order total at the read after the page. */
  storeTotalMinor: number;
  /** The total the pay-link read showed before the page; never recorded as paid. */
  readTotalMinor: number;
  currency: string;
  /** The open session and register when the page opened; absent when none. */
  sessionId?: string; registerId?: string;
  /** The store's paid date. */
  paidAt: string;
}

export type OrderPayCheckReason = 'timeout' | 'offline' | 'unreadable' | 'awaiting' | 'unclear';

/** The journal entry for one attempt: never holds the pay link, the order key or the token. */
export interface OrderPayJournalEntry {
  attemptId: string; saleId: string; storeOrderId: string;
  sessionId?: string; registerId?: string;
  currency: string; readTotalMinor: number;
  /** The reading's drawer methods when the page opened; empty when sessions are off. */
  drawerMethodIds: string[];
  /** `released`: a `not_paid` attempt a later store read showed still unpaid; the till may take payment (ruling G). */
  state: 'open' | 'check_order' | 'paid' | 'not_paid' | 'released';
  checkReason?: OrderPayCheckReason;
  record?: OrderPayRecord;
  /** Ruling D: the store's total differed from the sale's when the record came back. No payment is recorded,
   * and the sale neither completes nor prints, until a store read clears this. */
  storeTotalDiffers?: true;
  /** The store's figures from the read that cleared `storeTotalDiffers`; the till shows these. */
  storeFigures?: { totalMinor: number; taxMinor: number; discountMinor: number; couponCodes: string[] };
  openedAt: string; updatedAt: string;
}

/** Where the leg keeps its journal (stored by `createOrderPayStore`). Calls for one sale apply in the order they are made, and a get sees every put called before it. */
export interface OrderPayJournal {
  get(saleId: string): Promise<OrderPayJournalEntry | undefined>;
  put(entry: OrderPayJournalEntry): Promise<void>;
}

/** The host's surface for the store's page. `url` carries the order key and the cashier token: never logged, stored or kept in history. */
export interface OrderPayFrame { show(url: string): void; close(): void }

export type OrderPayGateRefusal = 'unsupported' | 'till_payment' | 'attempt_open' | 'paid' | 'offline' | 'register_closed';
export type OrderPayLegRefusal = OrderPayGateRefusal | OrderPayRefusal | 'unauthorized' | 'unreadable' | 'journal_failed' | 'no_token';

export type OrderPayLegState =
  | { status: 'idle' }
  | { status: 'reading'; attemptId: string }
  | { status: 'refused'; reason: OrderPayLegRefusal; orderStatus?: string }
  | { status: 'cancelled' }
  | { status: 'open'; attemptId: string }
  | { status: 'confirming'; attemptId: string }
  | { status: 'paid'; attemptId: string; record: OrderPayRecord }
  | { status: 'not_paid'; attemptId: string }
  | { status: 'check_order'; attemptId: string; reason: OrderPayCheckReason };

export interface OrderPayGateInput {
  /** connector.orderPay is present and the store's capabilities say orderPay: true. */
  supported: boolean;
  /** Every payment the sale holds, sent or not (O1: any till payment keeps the page closed). */
  tillPayments: readonly unknown[];
  online: boolean;
  /** Whether this host keeps register sessions (useRegisterSession's `enabled`). Off: the page needs no register and none of its money is tagged to a drawer (desk ruling 21 Dec (c)). */
  sessionsOn: boolean;
  session: { id: string; registerId?: string } | null;
  journalEntry: OrderPayJournalEntry | undefined;
}

export type OrderPayReadResult =
  | { kind: 'paid'; record: OrderPayRecord }
  | { kind: 'unpaid' }
  | { kind: 'check'; reason: 'awaiting' | 'unclear' | 'unreadable' };

/** The push of a sale to the store before the page (WOO-ORDER-PAY 3d). `recordId` is the uuid the store order is keyed by
 * and the record id finalize takes; `pushId` the push's mutation id, the same on every resend. Never holds the pay link,
 * the order key or the token. Written only by the order-pay leg. */
export interface OrderPayLink {
  recordId: string; pushId: string;
  state: 'pushing' | 'pushed' | 'cancelling' | 'voiding';
  currency: string; storeOrderId?: string; displayId?: string; totalMinor?: number;
  cancelAttemptId?: string; at: string;
}

/** What the outbox and the till read. It has no write method: the leg is the link's only writer (desk Q1 iii). */
export interface OrderPayLinkReader {
  get(saleId: string): Promise<OrderPayLink | undefined>;
  pushedRecordIds(): Promise<string[]>;
  all(): Promise<Array<{ saleId: string; link: OrderPayLink }>>;
}

/** The leg's alone. */
export interface OrderPayLinkWriter {
  /** Rejects with OrderPayLinkConflictError if a new link isn't pushing or a live link has another recordId. */
  put(saleId: string, link: OrderPayLink): Promise<void>;
  clear(saleId: string, recordId: string): Promise<boolean>;
}

export type OrderPayPushRefusal = 'unsupported' | 'outbox_not_wired' | 'offline' | 'unauthorized' | 'retry' | 'journal_failed' | 'reopened'
  | 'store_refused' | 'store_order_changed' | 'store_total_differs' | 'closing' | 'attempt_open' | 'paid' | 'push_unanswered';
export type OrderPayPushOutcome =
  | { kind: 'pushed'; link: OrderPayLink }
  | { kind: 'refused'; reason: OrderPayPushRefusal; message?: string };
export type OrderPayBackOutcome = { kind: 'cleared' } | { kind: 'refused'; reason: OrderPayPushRefusal; message?: string };

/** Whether the till may take a payment on a sale it pushed (WOO-ORDER-PAY 3d). `message` is the sentence to show. */
export type OrderPayTenderCheck = { kind: 'clear' } | { kind: 'refused'; message: string };
