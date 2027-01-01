import type { OrderCreateEnvelope, OrderUpdateEnvelope, PaymentOutcome, PaymentOutcomeQuery, SettleCancelRequest, SettleOutcome, SettlePayRequest, SettlePayResult, SettleReverseRequest, SettleReverseResult, ServerCapabilities, TenderCorrectionOutcome } from '@tallyui/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { RxCollection, RxError } from 'rxdb';
import { outboxLogger } from './logger';
import { markAttentionHandled, OrderContentMismatchError, sameSale, type PosOrder } from '../pos-order';
import { watchFresh } from '../rxdb';
import { createOrderOutbox, refreshOutboxState, type OrderOutboxOptions } from './order-outbox';
import { createPaymentOutcomesAsker } from './payment-outcomes';
import { cancelOnStore as cancelStoreOrder, payRestOnStore as payStoreRest, reverseOnStore } from './store-settlement';
import { checkTenderCorrection as checkCorrection, correctTender as correctStoredTender, type CorrectTenderInput, type TenderCorrectionBlock, type TenderCorrectionDeps } from './tender-correction';
import { createTenderCorrectionAsker } from './tender-correction-asker';
import type { CommandTransport, OutboxState } from './types';

const idle: OutboxState = { pending: 0, sending: false };
const noneStuck: readonly string[] = [];
export { outboxLogger } from './logger';

export interface UseOrderOutboxOptions {
  /** The open register session's id. Without it, `cancelOnStore` and `reverseOnStore` resolve to `not_offered`. */
  openSessionId?: () => string | undefined;
  /** Which order store to use (medusapos: the backend's base URL); `null` means no store. A change reopens. */
  storeKey: string | null;
  /** Opens the order store for `storeKey`; `close()` is called when the key or device id changes, or on unmount. */
  open(storeKey: string): Promise<{ orders: RxCollection<PosOrder>; close(): Promise<void> }>;
  /** Builds the command transport for `storeKey` (the app's HTTP transport and auth headers). Read once per open. */
  transport(storeKey: string): CommandTransport<OrderCreateEnvelope | OrderUpdateEnvelope>;
  /** Read once per open. Reopen to add or remove. */
  orderPay?(storeKey: string): OrderOutboxOptions['orderPay'] | undefined;
  /** The store's read of docs/contract/payment-outcomes-v1.md, bound to that store. Read on each run.
   * Undefined while the store does not offer it, and then the till never asks. */
  paymentOutcomes?(storeKey: string): ((payments: readonly PaymentOutcomeQuery[]) => Promise<PaymentOutcome[]>) | undefined;
  /** The device id sent on every command (see `getDeviceId`). A change reopens. */
  deviceId: string;
  /** Presence is fixed when the store opens; calls use the latest function. Reopen to add or remove. */
  getMaxOrderCreateVersion?: () => number | undefined | Promise<number | undefined>;
  /** Passed through to createOrderOutbox (same meaning). Give `useRegisterOutbox` the same one. Read once per open: a new one is only
   * taken up together with a new outbox. */
  paymentSessions?: OrderOutboxOptions['paymentSessions'];
  /** The store's `customLineFacts` trait (ADR-099). Presence is fixed when the store opens; calls use the latest function. */
  getCustomLineFacts?: () => ServerCapabilities['customLineFacts'] | undefined;
  /** Presence is fixed when the store opens; calls use the latest function. Reopen to add or remove. */
  refreshCapabilities?: () => Promise<void>;
  /** Called with `state.sending`, and with `false` on cleanup (medusapos: live-tab's `markBusy('outbox', …)`). */
  onBusy?(busy: boolean): void;
  /** Called when `open` rejects, even if the key has changed since (medusapos: reports storage worker failures). */
  onOpenError?(error: unknown): void;
  /** The settlement of a refused sale's store order (#1101) for `storeKey`: the connector's `cancel` and `pay`, bound to
   * that store. Read on each call, for the open store. */
  storeSettlement?(storeKey: string): {
    cancel?(request: SettleCancelRequest): Promise<SettleOutcome>;
    pay?(request: SettlePayRequest): Promise<SettlePayResult>;
    reverse?(request: SettleReverseRequest): Promise<SettleReverseResult>;
  } | undefined;
  /** What changing the payment method of a finished sale needs for `storeKey`: the connector's `tenderCorrection` as `correct`, the
   * till's refunds and its session. Read on each call, for the open store. The hook looks for waiting changes at start and after
   * each change or check, reads only, and records only a yes. It must be there when the outbox opens: one added later gets
   * `correctTender`, but no look until the outbox opens again. */
  tenderCorrection?(storeKey: string): Pick<TenderCorrectionDeps, 'correct' | 'refunds' | 'till'> | undefined;
}

export interface UseOrderOutboxResult {
  /** The open orders collection, or `null` until the current store is ready. */
  orders: RxCollection<PosOrder> | null;
  /** The outbox state, or idle until the current store is ready. */
  state: OutboxState;
  /** The newest 50 orders, newest first; empty until the current store is ready. */
  recent: PosOrder[];
  /**
   * Stores a finalized order, then flushes. It resolves only once `state.pending` counts the order. Throws the opening error, or "Orders are not ready.", before the store is ready.
   * Recording an order whose `id` is already stored, not deleted, with the same money-bearing content (`sameSale`;
   * a retried `complete()`) counts as stored, never overwrites it, and still flushes, whatever the stored `commandId`
   * (a same-command requeue clears the attention mark instead of minting a new id; a different id is logged at warn).
   * Other content rejects with `OrderContentMismatchError`.
   */
  record(posOrder: PosOrder): Promise<void>;
  /**
   * Whether the current store holds this order `id`, not deleted, with the same money-bearing content (`sameSale`),
   * whatever its `commandId`. A primary-key read on the storage instance, past RxDB's query cache. False before the
   * store is ready; a content mismatch is false and logged at error.
   */
  isStored(order: PosOrder): Promise<boolean>;
  /** Asks at once about every card payment the store has not settled. Call it when the till comes back online.
   * Does nothing before the current store is ready. */
  askPaymentOutcomes(): Promise<void>;
  /** Sends pending orders; does nothing before the current store is ready. */
  flush(): Promise<void>;
  /** Moves rejected orders back to pending (see `OrderOutbox.requeue`); resolves to 0 before the current store is ready. */
  requeue(orderIds?: string[]): Promise<number>;
  /** Removes one rejected order (see `OrderOutbox.discard`); resolves to false before the current store is ready. */
  discard(orderId: string): Promise<boolean>;
  /** Marks a refused order handled (`markAttentionHandled`, ADR-092 6f), then refreshes `state` so the rejected count drops before it resolves; resolves to false before the current store is ready. */
  markAttentionHandled(orderId: string): Promise<boolean>;
  /**
   * Cancels on the store the order a refused sale left behind (`cancelOnStore`, #1101), with the `cancel` of
   * `storeSettlement` for the open store, then recounts the outbox state, whether the cancel resolved or rejected.
   * Resolves to `not_offered` before the current store is ready, or when there is no `storeSettlement` or no `cancel`.
   */
  cancelOnStore(orderId: string): Promise<SettleOutcome | { kind: 'not_offered' }>;
  /**
   * Records on the store the till's legs a refused sale's part-paid store order is missing (`payRestOnStore`, #1101
   * slice 3), with the `pay` of `storeSettlement` for the open store, then recounts the outbox state, whether the pay
   * resolved or rejected. Resolves to `not_offered` before the current store is ready, or when there is no
   * `storeSettlement` or no `pay`.
   */
  payRestOnStore(orderId: string): Promise<SettleOutcome | { kind: 'not_offered' }>;
  reverseOnStore(orderId: string): Promise<SettleOutcome | { kind: 'not_offered' }>;
  /** Records a finished sale's payment under another method, on the store and then here (`correctTender`). `not_offered` before the
   * current store is ready, or when `tenderCorrection` gives nothing. */
  correctTender(input: CorrectTenderInput): Promise<TenderCorrectionOutcome | { kind: 'blocked'; reason: TenderCorrectionBlock } | { kind: 'not_offered' }>;
  /** Asks again about a change of method the store has not confirmed (`checkTenderCorrection`). `not_offered` as for `correctTender`. */
  checkTenderCorrection(input: { orderId: string; paymentId: string }): Promise<TenderCorrectionOutcome | { kind: 'none' } | { kind: 'not_offered' }>;
  /**
   * The count of `record()` calls not yet settled (resolved or rejected). An app holds sign-out
   * (closing the store) while this is above 0, because a close that lands under a write stuck in
   * storage can wait forever, and TallyUI deliberately doesn't bound that close (#155).
   */
  savesInFlight: number;
  /** The command ids in `state.stuck`: pending orders the store keeps failing. Pass them to `needsAttention` and
   * `OrdersList`. Empty when none, and before the current store is ready. */
  stuckCommandIds: readonly string[];
}

/** Opens the order store for `storeKey`, runs its outbox and watches the recent orders (lifted from medusapos/app, ADR-052). */
export function useOrderOutbox(options: UseOrderOutboxOptions): UseOrderOutboxResult {
  const { storeKey, deviceId } = options;
  const latest = useRef(options);
  latest.current = options;
  const current = useRef<{
    asker: ReturnType<typeof createPaymentOutcomesAsker>;
    correctionDeps: () => TenderCorrectionDeps | undefined;
    correctionAsker: ReturnType<typeof createTenderCorrectionAsker> | undefined;
    storeKey: string; orders: RxCollection<PosOrder>; outbox: ReturnType<typeof createOrderOutbox>;
  } | null>(null);
  const openingError = useRef<unknown>(null);
  // Order ids already logged for a content mismatch (see `isStored`), for the hook's lifetime: a hung
  // save's poll re-asks isStored every few seconds, and a mismatch shouldn't get a fresh error each time.
  const loggedMismatches = useRef(new Set<string>());
  const [orders, setOrders] = useState<RxCollection<PosOrder> | null>(null);
  const [state, setState] = useState<OutboxState>(idle);
  const [recent, setRecent] = useState<PosOrder[]>([]);
  const savesInFlight = useRef(0);
  const [savesInFlightCount, setSavesInFlightCount] = useState(0);

  useEffect(() => {
    let active = true;
    let dispose: (() => void) | undefined;
    openingError.current = null;
    setOrders(null); setState(idle); setRecent([]);
    if (!storeKey) return;
    void latest.current.open(storeKey).then(async (store) => {
      if (!active) { await store.close(); return; }
      const outbox = createOrderOutbox({ collection: store.orders, deviceId, transport: latest.current.transport(storeKey),
        orderPay: latest.current.orderPay?.(storeKey),
        paymentSessions: latest.current.paymentSessions,
        openSessionId: latest.current.openSessionId ? () => latest.current.openSessionId?.() : undefined,
        getMaxOrderCreateVersion: latest.current.getMaxOrderCreateVersion ? () => latest.current.getMaxOrderCreateVersion?.() : undefined,
        getCustomLineFacts: latest.current.getCustomLineFacts ? () => latest.current.getCustomLineFacts?.() : undefined,
        refreshCapabilities: latest.current.refreshCapabilities ? async () => { await latest.current.refreshCapabilities?.(); } : undefined });
      const asker = createPaymentOutcomesAsker({ collection: store.orders, ask: () => latest.current.paymentOutcomes?.(storeKey) });
      const correctionDeps = (): TenderCorrectionDeps | undefined => {
        const offered = latest.current.tenderCorrection?.(storeKey);
        return offered && { orders: store.orders, refunds: offered.refunds, correct: (request) => offered.correct(request), till: () => offered.till() };
      };
      const correctionAsker = latest.current.tenderCorrection && createTenderCorrectionAsker({ orders: store.orders, deps: correctionDeps });
      current.current = { storeKey, orders: store.orders, outbox, asker, correctionDeps, correctionAsker };
      const status = outbox.state$.subscribe(setState);
      // watchFresh: find().$ can leave this stale forever, hiding a new order (RxDB 16.21.1 bug 4).
      const history = watchFresh(store.orders, { sort: [{ createdAt: 'desc' }], limit: 50 }).subscribe(setRecent);
      dispose = () => {
        asker.stop();
        correctionAsker?.stop();
        outbox.stop(); status.unsubscribe(); history.unsubscribe();
        void store.close();
      };
      setOrders(store.orders);
      outbox.start();
      asker.start();
      correctionAsker?.start();
    }).catch((error: unknown) => {
      if (active) openingError.current = error;
      latest.current.onOpenError?.(error);
    });
    return () => { active = false; current.current = null; dispose?.(); };
  }, [storeKey, deviceId]);

  useEffect(() => {
    latest.current.onBusy?.(state.sending);
    return () => latest.current.onBusy?.(false);
  }, [state.sending]);

  const ready = current.current?.storeKey === storeKey && !!storeKey;
  // Each state update carries a new `stuck`; the ids keep their identity while they are unchanged.
  const stuckKey = ready ? state.stuck?.commandIds.join(',') ?? '' : '';
  const stuckCommandIds = useMemo(() => (stuckKey ? stuckKey.split(',') : noneStuck), [stuckKey]);
  const correctionDeps = (): TenderCorrectionDeps | undefined => {
    const opened = current.current;
    return opened && opened.storeKey === storeKey ? opened.correctionDeps() : undefined;
  };
  return { orders: ready ? orders : null, state: ready ? state : idle, recent: ready ? recent : [],
    async askPaymentOutcomes() {
      const opened = current.current;
      if (opened && opened.storeKey === storeKey) await opened.asker.askNow();
    },
    async flush() {
      const opened = current.current;
      if (opened && opened.storeKey === storeKey) await opened.outbox.flush();
    },
    async requeue(orderIds) {
      const opened = current.current;
      return opened && opened.storeKey === storeKey ? opened.outbox.requeue(orderIds) : 0;
    },
    async discard(orderId) {
      const opened = current.current;
      return opened && opened.storeKey === storeKey ? opened.outbox.discard(orderId) : false;
    },
    async markAttentionHandled(orderId) {
      const opened = current.current;
      if (!opened || opened.storeKey !== storeKey) return false;
      try {
        return await markAttentionHandled(opened.orders, orderId);
      } finally {
        try { await refreshOutboxState(opened.outbox); } catch (cause) { outboxLogger.warn('Failed to refresh the outbox state', { cause }); }
      }
    },
    async cancelOnStore(orderId) {
      if (!latest.current.openSessionId) return { kind: 'not_offered' };
      const opened = current.current;
      if (!opened || opened.storeKey !== storeKey) return { kind: 'not_offered' };
      const settlement = latest.current.storeSettlement?.(opened.storeKey);
      const cancel = settlement?.cancel?.bind(settlement);
      if (!cancel) return { kind: 'not_offered' };
      try {
        return await cancelStoreOrder({ orders: opened.orders, cancel, openSessionId: () => latest.current.openSessionId?.() }, orderId);
      } finally {
        // A settled row leaves state.rejected: publish it before resolving.
        try { await refreshOutboxState(opened.outbox); } catch (cause) { outboxLogger.warn('Failed to refresh the outbox state', { cause }); }
      }
    },
    async payRestOnStore(orderId) {
      const opened = current.current;
      if (!opened || opened.storeKey !== storeKey) return { kind: 'not_offered' };
      const settlement = latest.current.storeSettlement?.(opened.storeKey);
      const pay = settlement?.pay?.bind(settlement);
      if (!pay) return { kind: 'not_offered' };
      try {
        return await payStoreRest({ orders: opened.orders, pay }, orderId);
      } finally {
        // A settled row leaves state.rejected: publish it before resolving.
        try { await refreshOutboxState(opened.outbox); } catch (cause) { outboxLogger.warn('Failed to refresh the outbox state', { cause }); }
      }
    },
    async reverseOnStore(orderId) {
      if (!latest.current.openSessionId) return { kind: 'not_offered' };
      const opened = current.current;
      if (!opened || opened.storeKey !== storeKey) return { kind: 'not_offered' };
      const settlement = latest.current.storeSettlement?.(opened.storeKey);
      const reverse = settlement?.reverse?.bind(settlement);
      if (!reverse) return { kind: 'not_offered' };
      try {
        return await reverseOnStore({ orders: opened.orders, reverse, openSessionId: () => latest.current.openSessionId?.() }, orderId);
      } finally {
        try { await refreshOutboxState(opened.outbox); } catch (cause) { outboxLogger.warn('Failed to refresh the outbox state', { cause }); }
      }
    },
    async correctTender(input) {
      const deps = correctionDeps(), asker = current.current?.correctionAsker;
      if (!deps) return { kind: 'not_offered' };
      try {
        return await correctStoredTender(deps, input);
      } finally {
        asker?.wake();
      }
    },
    async checkTenderCorrection(input) {
      const deps = correctionDeps(), asker = current.current?.correctionAsker;
      if (!deps) return { kind: 'not_offered' };
      try {
        return await checkCorrection(deps, input);
      } finally {
        asker?.wake(); // The check may have sent the change again, and its answer may be lost.
      }
    },
    savesInFlight: savesInFlightCount,
    stuckCommandIds,
    async record(posOrder) {
      // WOO-ORDER-PAY 3d: the unpaid push belongs only on the store.
      if (posOrder.payments.length === 0 && posOrder.totalMinor > 0) throw new Error('The push form is never recorded as a sale.');
      savesInFlight.current++;
      setSavesInFlightCount(savesInFlight.current);
      try {
        const opened = current.current;
        if (!opened || opened.storeKey !== storeKey) throw openingError.current ?? new Error('Orders are not ready.');
        try {
          await opened.orders.insert(posOrder);
        } catch (error) {
          // useSale's retry hands over the order a failed save already stored (complete() is idempotent,
          // ADR-052). RxDB 16's insert throws RxError code 'CONFLICT' for an existing primary key, with the
          // stored document in `parameters.writeError.documentInDb`. The same id and content means it is stored, even
          // under another commandId: only same-command requeues keep the id and clear the attention mark.
          // Requiring the original id stuck the tender on Retry (medusapos #79).
          const stored = (error as RxError)?.code === 'CONFLICT' ? (error as RxError).parameters.writeError : undefined;
          const inDb = stored?.status === 409 ? stored.documentInDb : undefined;
          if (!inDb || inDb._deleted) throw error;
          if (!sameSale(inDb, posOrder)) throw new OrderContentMismatchError(posOrder.id);
          if (inDb.commandId !== posOrder.commandId) {
            outboxLogger.warn('Recorded an order stored under another commandId', { orderId: posOrder.id,
              storedCommandId: inDb.commandId, recordedCommandId: posOrder.commandId });
          }
        }
        if (current.current === opened) {
          // Publish the stored order in state.pending before resolving: a caller that renders on resolve must see it (vendurepos/app#470).
          try { await refreshOutboxState(opened.outbox); } catch (cause) { outboxLogger.warn('Failed to refresh the outbox state', { cause }); }
          if (current.current === opened) void opened.outbox.flush(); // the store can switch or unmount during the refresh: a stopped outbox is never flushed again
        }
      } finally {
        savesInFlight.current--;
        setSavesInFlightCount(savesInFlight.current);
      }
    },
    async isStored(order) {
      const opened = current.current;
      if (!opened || opened.storeKey !== storeKey) return false;
      const [stored] = await opened.orders.storageInstance.findDocumentsById([order.id], false);
      if (!stored || stored._deleted) return false;
      if (sameSale(stored, order)) return true;
      if (!loggedMismatches.current.has(order.id)) {
        loggedMismatches.current.add(order.id);
        outboxLogger.error('A stored order has this id with different content', { orderId: order.id });
      }
      return false;
    },
  };
}
