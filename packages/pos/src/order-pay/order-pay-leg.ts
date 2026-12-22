import { ConnectorUnauthorizedError, neutralFailureClass } from '@tallyui/core';
import type { OrderPay, StoreOrder, SyncContext, TallyConnector } from '@tallyui/core';
import type {
  OrderPayFrame, OrderPayGateInput, OrderPayGateRefusal, OrderPayJournal, OrderPayJournalEntry,
  OrderPayLegState, OrderPayReadResult, OrderPayRecordPayment,
} from './types';

/** v2's poll (payment-webview.tsx:768-773): every 3 s for at most 2 min from when the page is shown. */
export const ORDER_PAY_POLL_MS = 3_000;
export const ORDER_PAY_POLL_WINDOW_MS = 120_000;
/** A store read or token call that has not answered in 15 s counts as offline. The till cannot tell a hung read from a lost network. */
export const ORDER_PAY_READ_TIMEOUT_MS = 15_000;
const readTimeout = Symbol('readTimeout');

function withReadTimeout<T>(work: Promise<T>) {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<typeof readTimeout>(resolve => {
    timer = setTimeout(() => resolve(readTimeout), ORDER_PAY_READ_TIMEOUT_MS);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

export function orderPayGate(input: OrderPayGateInput): { open: true } | { open: false; reason: OrderPayGateRefusal } {
  if (!input.supported) return { open: false, reason: 'unsupported' };
  if (input.tillPayments.length > 0) return { open: false, reason: 'till_payment' };
  const prior = input.journalEntry?.state;
  if (prior === 'open' || prior === 'check_order') return { open: false, reason: 'attempt_open' };
  if (prior === 'paid') return { open: false, reason: 'paid' };
  if (!input.online) return { open: false, reason: 'offline' };
  return { open: true };
}

/** Ruling G (desk, 21 Dec 2026): the till takes no tender while the sale's attempt is open, checking, paid or not paid.
 * Only a store read (releaseTill) turns not_paid into released. */
export function orderPayLocksTill(entry: OrderPayJournalEntry | undefined): boolean {
  return entry !== undefined && entry.state !== 'released';
}

export function readOrderPayResult(order: StoreOrder | undefined, entry: OrderPayJournalEntry): OrderPayReadResult {
  if (!order || order.currency !== entry.currency || order.paymentRecordUnreadable) {
    return { kind: 'check', reason: 'unreadable' };
  }
  if (order.payments.length > 0) {
    if (order.payments.some(p => !Number.isSafeInteger(p.amountMinor) || p.amountMinor <= 0)) {
      return { kind: 'check', reason: 'unreadable' };
    }
    if (!order.paidAt) return { kind: 'check', reason: 'unclear' };
    const payments = order.payments.map(({ id, method, title, kind, amountMinor }): OrderPayRecordPayment => ({
      ...(id !== undefined && { id }), method,
      ...(title !== undefined && { title }),
      ...(kind !== undefined && { kind }),
      amountMinor, drawer: entry.drawerMethodIds.includes(method),
    }));
    const { attemptId, saleId, storeOrderId, readTotalMinor, sessionId, registerId } = entry;
    return {
      kind: 'paid',
      record: {
        attemptId, saleId, storeOrderId, payments,
        paidMinor: payments.reduce((sum, p) => sum + p.amountMinor, 0),
        drawerMinor: payments.reduce((sum, p) => sum + (p.drawer ? p.amountMinor : 0), 0),
        storeTotalMinor: order.totalMinor, readTotalMinor, currency: order.currency,
        ...(sessionId !== undefined && { sessionId }),
        ...(registerId !== undefined && { registerId }),
        paidAt: order.paidAt,
      },
    };
  }
  if (order.paidAt !== undefined) return { kind: 'check', reason: 'unclear' };
  if (order.needsPayment === true) return { kind: 'unpaid' };
  if (order.needsPayment === false) return { kind: 'check', reason: 'awaiting' };
  return { kind: 'check', reason: 'unclear' };
}

export interface OrderPayLegDeps {
  orderPay: OrderPay;
  getOrders: NonNullable<TallyConnector['getOrders']>;
  context: SyncContext;
  frame: OrderPayFrame;
  journal: OrderPayJournal;
  /** The cashier's access token, read only when the page is about to be shown, with a limit of ORDER_PAY_READ_TIMEOUT_MS. */
  token: () => string | null | Promise<string | null>;
  newAttemptId: () => string;
  /**
   * ISO 8601 now, for openedAt/updatedAt. Must be pure: it reads the clock and calls nothing back. Settle reads it
   * between its guard and the journal write, so a clock that disposed this leg would let a replacement leg read the
   * journal before the terminal write.
   */
  now: () => string;
}
export interface OrderPayOpenInput extends Omit<OrderPayGateInput, 'journalEntry'> { saleId: string; storeOrderId: string }
/** One live leg per sale: dispose the old leg before making another for the same sale. */
export interface OrderPayLeg {
  getState(): OrderPayLegState;
  subscribe(listener: (state: OrderPayLegState) => void): () => void;
  open(input: OrderPayOpenInput): Promise<void>;
  returned(): Promise<void>;
  bridgePaid(): Promise<void>;
  cancel(): Promise<void>;
  /** Reads the store for the sale's not_paid attempt. Resolves true when the till may take payment: no attempt,
   * an attempt already released, or a read that shows the order unpaid (then journaled `released`).
   * Any other answer keeps the till locked and resolves false. */
  releaseTill(saleId: string): Promise<boolean>;
  /** Reads the sale's attempt from the leg's journal. Does nothing while an attempt runs or a journal
   * write is pending, or when the stored attempt is not the leg's own. */
  reconcile(saleId: string, sale: { tillPayments: readonly unknown[] }): Promise<void>;
  dispose(): void;
}

export function createOrderPayLeg(deps: OrderPayLegDeps): OrderPayLeg {
  let state: OrderPayLegState = { status: 'idle' };
  const listeners = new Set<(state: OrderPayLegState) => void>();
  let busy = false;
  let writing = 0;
  let cancelled = false;
  let entry: OrderPayJournalEntry;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let deadline: number;
  let polling: Promise<void> | undefined;
  // A disposed leg starts no further work; a settle write it already started still lands, before any replacement leg's read.
  let disposed = false;

  function setState(next: OrderPayLegState) {
    state = next;
    for (const listener of listeners) listener(next);
  }

  function stopPoll() {
    clearTimeout(timer);
    timer = undefined;
  }

  async function settle(next: Extract<OrderPayLegState, { status: 'paid' | 'not_paid' | 'check_order' }>) {
    if ((state.status !== 'open' && state.status !== 'confirming') || state.attemptId !== next.attemptId || disposed) return;
    stopPoll();
    const wasOpen = state.status === 'open';
    const { record: _record, checkReason: _reason, ...attempt } = entry;
    writing++;
    try {
      let write: Promise<void> | undefined;
      try {
        // Start the write before any host callback so a replacement leg's read comes after it.
        write = deps.journal.put({
          ...attempt, state: next.status, updatedAt: deps.now(),
          ...(next.status === 'paid' && { record: next.record }),
          ...(next.status === 'check_order' && { checkReason: next.reason }),
        });
      } catch {
        // The store's answer stands even if the journal write fails.
      }
      if (wasOpen) deps.frame.close();
      setState(next);
      try {
        await write;
      } catch {
        // The store's answer stands even if the journal write fails.
      }
    } finally {
      writing--;
    }
  }

  async function read(attempt: OrderPayJournalEntry): Promise<OrderPayReadResult | { kind: 'check'; reason: 'offline' }> {
    try {
      const orders = await withReadTimeout(deps.getOrders(deps.context, [attempt.storeOrderId]));
      if (orders === readTimeout) return { kind: 'check', reason: 'offline' };
      return readOrderPayResult(orders.find(order => order.id === attempt.storeOrderId), attempt);
    } catch (error) {
      return { kind: 'check', reason: neutralFailureClass(error) === 'offline' ? 'offline' : 'unreadable' };
    }
  }

  async function poll() {
    if (disposed || state.status !== 'open') return;
    if (polling) return polling;
    const { attemptId } = state;
    polling = read(entry).then(async result => {
      if (result.kind === 'paid') await settle({ status: 'paid', attemptId, record: result.record });
    });
    await polling;
    polling = undefined;
  }

  async function tick() {
    if (state.status !== 'open') return;
    const { attemptId } = state;
    await poll();
    if (state.status !== 'open' || state.attemptId !== attemptId) return;
    if (Date.now() >= deadline) await settle({ status: 'check_order', attemptId, reason: 'timeout' });
    else if (timer !== undefined) timer = setTimeout(tick, ORDER_PAY_POLL_MS);
  }

  async function confirm() {
    const { attemptId } = entry;
    setState({ status: 'confirming', attemptId });
    // Let an outstanding poll finish, then check afresh if it did not confirm payment.
    if (polling) await polling;
    if (disposed || state.status !== 'confirming') return;
    const result = await read(entry);
    if (result.kind === 'paid') return settle({ status: 'paid', attemptId, record: result.record });
    if (result.kind === 'unpaid') return settle({ status: 'not_paid', attemptId });
    return settle({ status: 'check_order', attemptId, reason: result.reason });
  }

  async function returned() {
    if (disposed || state.status !== 'open') return;
    stopPoll();
    deps.frame.close();
    await confirm();
  }

  async function open(input: OrderPayOpenInput) {
    if (disposed || busy || !['idle', 'refused', 'cancelled', 'not_paid'].includes(state.status)) return;
    busy = true;
    try {
      const { saleId, storeOrderId, session } = input;
      let journalEntry;
      try {
        journalEntry = await deps.journal.get(saleId);
      } catch {
        if (disposed) return;
        return setState({ status: 'refused', reason: 'journal_failed' });
      }
      if (disposed) return;
      const gate = orderPayGate({ ...input, journalEntry });
      if (!gate.open) return setState({ status: 'refused', reason: gate.reason });
      const attemptId = deps.newAttemptId();
      cancelled = false;
      setState({ status: 'reading', attemptId });
      let reading;
      try {
        reading = await withReadTimeout(deps.orderPay.read(deps.context, storeOrderId));
      } catch (error) {
        if (disposed) return;
        const reason = error instanceof ConnectorUnauthorizedError ? 'unauthorized'
          : neutralFailureClass(error) === 'offline' ? 'offline' : 'unreadable';
        return setState({ status: 'refused', reason });
      }
      if (disposed) return;
      if (reading === readTimeout) return setState({ status: 'refused', reason: 'offline' });
      if (reading.status === 'refused') {
        const { reason, orderStatus } = reading;
        if ((journalEntry?.state === 'not_paid' || journalEntry?.state === 'released')
          && journalEntry.storeOrderId === storeOrderId && (reason === 'paid' || reason === 'payment_in_motion')) {
          entry = journalEntry;
          const { attemptId } = journalEntry;
          setState({ status: 'confirming', attemptId });
          if (disposed) return;
          if (reason === 'payment_in_motion') {
            await settle({ status: 'check_order', attemptId, reason: 'awaiting' });
          } else {
            const result = await read(journalEntry);
            if (result.kind === 'paid') await settle({ status: 'paid', attemptId, record: result.record });
            else await settle({ status: 'check_order', attemptId, reason: result.kind === 'unpaid' ? 'unclear' : result.reason });
          }
          return;
        }
        return setState({ status: 'refused', reason, ...(orderStatus !== undefined && { orderStatus }) });
      }
      const drawerMethodIds = input.sessionsOn ? reading.drawerMethodIds : [];
      if (drawerMethodIds.length > 0 && !session) return setState({ status: 'refused', reason: 'register_closed' });
      if (cancelled) return setState({ status: 'cancelled' });
      let token;
      try {
        token = await withReadTimeout(Promise.resolve(deps.token()));
      } catch {
        if (disposed) return;
        return setState({ status: 'refused', reason: 'no_token' });
      }
      if (disposed) return;
      if (cancelled) return setState({ status: 'cancelled' });
      if (token === readTimeout) return setState({ status: 'refused', reason: 'offline' });
      if (!token) return setState({ status: 'refused', reason: 'no_token' });
      entry = {
        attemptId, saleId, storeOrderId,
        ...(input.sessionsOn && session && { sessionId: session.id }),
        ...(input.sessionsOn && session?.registerId !== undefined && { registerId: session.registerId }),
        currency: reading.currency, readTotalMinor: reading.totalMinor,
        drawerMethodIds: [...drawerMethodIds], state: 'open', openedAt: deps.now(), updatedAt: deps.now(),
      };
      try {
        await deps.journal.put(entry);
      } catch {
        if (disposed) return;
        return setState({ status: 'refused', reason: 'journal_failed' });
      }
      if (disposed) return;
      if (cancelled) {
        // The page was never shown, so close the attempt as not paid.
        try {
          await deps.journal.put({ ...entry, state: 'not_paid', updatedAt: deps.now() });
        } catch {
          // A failed write leaves the open entry for reconciliation.
        }
        if (disposed) return;
        return setState({ status: 'cancelled' });
      }
      setState({ status: 'open', attemptId });
      if (disposed || state.status !== 'open') return;
      deadline = Date.now() + ORDER_PAY_POLL_WINDOW_MS;
      deps.frame.show(reading.page.withToken(token));
      if (state.status === 'open') timer = setTimeout(tick, ORDER_PAY_POLL_MS);
    } finally {
      busy = false;
    }
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    open,
    returned,
    bridgePaid: poll,
    async cancel() {
      if (state.status === 'reading') cancelled = true;
      else await returned();
    },
    async releaseTill(saleId) {
      if (disposed || busy || writing > 0 || !['idle', 'refused', 'cancelled', 'not_paid'].includes(state.status)) return false;
      busy = true;
      try {
        let prior;
        try {
          prior = await deps.journal.get(saleId);
        } catch {
          return false;
        }
        if (prior?.state !== 'not_paid') return !orderPayLocksTill(prior);
        if ('attemptId' in state && state.attemptId !== prior.attemptId) return false;
        entry = prior;
        const { attemptId } = prior;
        setState({ status: 'confirming', attemptId });
        const result = await read(prior);
        if (disposed) return false;
        if (result.kind === 'paid') await settle({ status: 'paid', attemptId, record: result.record });
        else if (result.kind === 'check') await settle({ status: 'check_order', attemptId, reason: result.reason });
        else {
          const { record: _record, checkReason: _reason, ...attempt } = prior;
          writing++;
          try {
            await deps.journal.put({ ...attempt, state: 'released', updatedAt: deps.now() });
            return true;
          } catch {
            return false;
          } finally {
            writing--;
            setState({ status: 'not_paid', attemptId });
          }
        }
        return false;
      } finally {
        busy = false;
      }
    },
    async reconcile(saleId, sale) {
      const resting = ['idle', 'refused', 'cancelled', 'not_paid', 'check_order'];
      if (disposed || busy || writing > 0 || !resting.includes(state.status)) return;
      busy = true;
      let prior;
      try {
        prior = await deps.journal.get(saleId);
      } catch {
        return;
      } finally {
        busy = false;
      }
      if (!prior) return;
      if ('attemptId' in state && state.attemptId !== prior.attemptId) return;
      if (disposed || writing > 0 || !resting.includes(state.status)) return;
      if (prior.state === 'paid' && prior.record) {
        setState({ status: 'paid', attemptId: prior.attemptId, record: prior.record });
      } else if (prior.state === 'open' || prior.state === 'check_order') {
        // The store's payment may be the till's own synced one (O1: the page never runs beside a till payment).
        if (sale.tillPayments.length > 0) return setState({ status: 'refused', reason: 'till_payment' });
        entry = prior;
        await confirm();
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      stopPoll();
      if (state.status === 'open') deps.frame.close();
    },
  };
}
