import type { OrderPayRefusal, PaymentMethodKind } from '@tallyui/core';

/** One store payment the page took, as the store names it; `drawer` when its method is in the caller's drawer set. */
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
  /** The caller's drawer set when the page opened, as an array. */
  drawerMethodIds: string[];
  state: 'open' | 'check_order' | 'paid' | 'not_paid';
  checkReason?: OrderPayCheckReason;
  record?: OrderPayRecord;
  openedAt: string; updatedAt: string;
}

/** Where the leg keeps its journal (PR 3 stores it in a local collection). */
export interface OrderPayJournal {
  get(saleId: string): Promise<OrderPayJournalEntry | undefined>;
  /** Puts for one sale apply in the order they are called (PR 3's collection serialises them). */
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
  /** Method ids whose money goes to the drawer; a non-empty set means the page needs an open session. Built by the caller (PR 3). */
  drawerMethodIds: ReadonlySet<string>;
  session: { id: string; registerId?: string } | null;
  journalEntry: OrderPayJournalEntry | undefined;
}

export type OrderPayReadResult =
  | { kind: 'paid'; record: OrderPayRecord }
  | { kind: 'unpaid' }
  | { kind: 'check'; reason: 'awaiting' | 'unclear' | 'unreadable' };
