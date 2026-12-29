import { BehaviorSubject, type Observable } from 'rxjs';
import type { RxCollection } from 'rxdb';
import { runningCompletions } from '../sale/mounted-sales';
import type { TaxContext } from '../tax/types';
import { createOrderBuilder, DisplayFiguresError, type OrderBuilder } from './order-builder';
import type { Order } from './types';
import { capturedMinor, isInMotion } from '../tender/payment-legs';
import { writeOrderDraft, restoreOrderDraft, draftKeeps, paidDraftMoved, discardedRecord, mountedLiveDraft, draftHoldsPaymentInMotion, draftNeedsDiscardApproval, enteredPaymentOf, PARKED_DISCARD_NEEDS_APPROVAL, PARKED_SALE_DISCARDED, PARKED_SALE_SETTINGS_CHANGED, PARKED_SALE_SETTINGS_CHANGED_DISCARD, PARKED_PENDING_SETTINGS_CHANGED, PARKED_PAYMENT_ENTERED, PARKED_PAYMENT_IN_MOTION, PARKED_SALE_SAVING, ACTIVE_SALE_HAS_PAYMENT, parkedOrderSummaries$, type ParkedOrderSummary } from './order-drafts';

export type { ParkedOrderSummary } from './order-drafts';

export interface OrderManagerOptions {
  currency: string;
  taxContext: TaxContext;
  draftsCollection: RxCollection;
}

export interface OrderManager {
  activeOrder$: Observable<OrderBuilder>;
  parkedOrders$: Observable<ParkedOrderSummary[]>;
  newOrder(): OrderBuilder;
  parkCurrentOrder(): Promise<string>;
  /**
   * Makes a parked sale the active order and removes its draft. Rejects with `PARKED_SALE_SETTINGS_CHANGED`, the draft kept, when its figures
   * do not add up today, or when it holds a payment taken at the till and its total or tax would move;
   * with `PARKED_PENDING_SETTINGS_CHANGED` when that payment is still in motion, or
   * with `PARKED_SALE_SETTINGS_CHANGED_DISCARD` when discarding the draft needs no approval.
   * A sale that holds only the store's own (locked) payments opens at today's figures, so its total can be another than the parked one.
   * Nothing here says so: compare with the `totalMinor` of its `ParkedOrderSummary`, read before the call.
   */
  resumeOrder(orderId: string): Promise<OrderBuilder>;
  deleteParkedOrder(orderId: string): Promise<void>;
}

export function createOrderManager(options: OrderManagerOptions): OrderManager {
  const { taxContext, draftsCollection } = options;
  const currency = options.currency.toUpperCase();

  let activeBuilder = createOrderBuilder({ currency, taxContext });
  const activeSubject = new BehaviorSubject<OrderBuilder>(activeBuilder);

  const parkedOrders$ = parkedOrderSummaries$(draftsCollection);

  const activeHoldsMoney = () => {
    const { payments } = activeBuilder.getSnapshot();
    return capturedMinor(payments.filter((leg) => !leg.locked)) > 0 || payments.some(isInMotion);
  };

  return {
    activeOrder$: activeSubject.asObservable(),
    parkedOrders$,

    newOrder() {
      if (activeHoldsMoney()) throw new Error(ACTIVE_SALE_HAS_PAYMENT);
      activeBuilder = createOrderBuilder({ currency, taxContext });
      activeSubject.next(activeBuilder);
      return activeBuilder;
    },

    async parkCurrentOrder() {
      const snapshot = activeBuilder.getSnapshot();
      await writeOrderDraft(draftsCollection, snapshot, activeBuilder.getCashRoundingParts());

      activeBuilder = createOrderBuilder({ currency, taxContext });
      activeSubject.next(activeBuilder);
      return snapshot.id;
    },

    async resumeOrder(orderId) {
      if (activeHoldsMoney()) throw new Error(ACTIVE_SALE_HAS_PAYMENT);
      const doc = await draftsCollection.findOne(orderId).exec();
      if (!doc || mountedLiveDraft(draftsCollection, orderId, doc.toJSON().data)) throw new Error(`Parked order ${orderId} not found`);

      const json = doc.toJSON() as any;
      if (discardedRecord(json.data)) throw new Error(PARKED_SALE_DISCARDED);
      const savedOrder: Order = JSON.parse(json.data);

      const changed = draftHoldsPaymentInMotion(json.data) ? PARKED_PENDING_SETTINGS_CHANGED : draftNeedsDiscardApproval(json.data) ? PARKED_SALE_SETTINGS_CHANGED : PARKED_SALE_SETTINGS_CHANGED_DISCARD;
      let builder: OrderBuilder;
      try { builder = restoreOrderDraft(savedOrder, { currency, taxContext, ...draftKeeps(savedOrder) }); }
      catch (error) { throw error instanceof DisplayFiguresError ? new Error(changed) : error; }
      if (paidDraftMoved(savedOrder, builder.getSnapshot())) throw new Error(changed);

      if (runningCompletions(orderId).length > 0) throw new Error(PARKED_SALE_SAVING);
      await doc.remove();

      activeBuilder = builder;
      activeSubject.next(activeBuilder);
      return builder;
    },

    async deleteParkedOrder(orderId) {
      const doc = await draftsCollection.findOne(orderId).exec();
      if (!doc) return;
      const { data } = doc.toJSON();
      if (mountedLiveDraft(draftsCollection, orderId, data) || discardedRecord(data)) return;
      if (runningCompletions(orderId).length > 0) throw new Error(PARKED_SALE_SAVING);
      if (draftHoldsPaymentInMotion(data)) throw new Error(PARKED_PAYMENT_IN_MOTION);
      if (enteredPaymentOf(data)) throw new Error(PARKED_PAYMENT_ENTERED);
      if (draftNeedsDiscardApproval(data)) throw new Error(PARKED_DISCARD_NEEDS_APPROVAL);
      await doc.remove();
    },
  };
}
