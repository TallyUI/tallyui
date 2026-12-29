import { useEffect, useRef, useState } from 'react';
import type { RxCollection } from 'rxdb';
import { runningCompletions } from '../sale/mounted-sales';
import { approveCash, classifyCash, inDiscardOrder, PARKED_CASH_ALREADY_RECORDED, PARKED_CASH_CHANGED, PARKED_SALE_GONE, type ParkedCashOptions, type ParkedCashQuestion } from './parked-cash';
import { discardedRecord, mountedLiveDraft, draftHoldsPaymentInMotion, draftNeedsDiscardApproval, enteredPaymentOf, PARKED_DISCARD_NEEDS_APPROVAL, PARKED_PAYMENT_ENTERED, PARKED_PAYMENT_IN_MOTION, PARKED_SALE_SAVING, PARKED_SALE_SAVING_CASH, parkedOrderSummaries$, stampDiscarded, type ParkedDiscardApproval, type ParkedOrderSummary } from './order-drafts';

/** The parked sales in `drafts`, newest first, live; and a discard that removes one. */
export function useParkedSales(drafts: RxCollection | undefined, options?: { cash?: ParkedCashOptions }): {
  parked: ParkedOrderSummary[];
  discard: (id: string) => Promise<void>;
  discardCash: (id: string) => Promise<ParkedCashQuestion | null>;
  discardWithApproval: (id: string, approval: ParkedDiscardApproval) => Promise<void>;
} {
  const cash = useRef(options?.cash);
  cash.current = options?.cash;
  const [parked, setParked] = useState<ParkedOrderSummary[]>([]);
  useEffect(() => {
    if (!drafts) { setParked([]); return; }
    const subscription = parkedOrderSummaries$(drafts).subscribe((summaries) => {
      setParked([...summaries].sort((a, b) => b.parkedAt.localeCompare(a.parkedAt)));
    });
    return () => subscription.unsubscribe();
  }, [drafts]);

  const discard = async (id: string): Promise<void> => {
    if (!drafts) throw new Error('useParkedSales: discard() needs the drafts collection');
    const doc = await drafts.findOne(id).exec();
    if (!doc) return;
    const { data } = doc.toJSON();
    if (mountedLiveDraft(drafts, id, data) || discardedRecord(data)) return;
    if (runningCompletions(id).length > 0) throw new Error(PARKED_SALE_SAVING);
    if (draftHoldsPaymentInMotion(data)) throw new Error(PARKED_PAYMENT_IN_MOTION);
    if (enteredPaymentOf(data)) throw new Error(PARKED_PAYMENT_ENTERED);
    if (draftNeedsDiscardApproval(data)) throw new Error(PARKED_DISCARD_NEEDS_APPROVAL);
    await doc.remove();
  };
  const discardCash = async (id: string) => {
    const data = (await drafts?.findOne(id).exec())?.toJSON().data;
    if (!drafts || !data || mountedLiveDraft(drafts, id, data) || discardedRecord(data)) return null;
    if (runningCompletions(id).length > 0) throw new Error(PARKED_SALE_SAVING);
    if (draftHoldsPaymentInMotion(data)) return null;
    return (await classifyCash(id, data, cash.current))?.question ?? null;
  };
  const discardWithApproval = (id: string, approval: ParkedDiscardApproval) => inDiscardOrder(id, async () => {
    if (!drafts) throw new Error('useParkedSales: discardWithApproval() needs the drafts collection');
    const { sessionId, approvedBy } = approval;
    if (typeof sessionId !== 'string' || !sessionId || typeof approvedBy !== 'string' || !approvedBy) throw new TypeError('Discard approval needs a sessionId and approvedBy');
    const options = cash.current;
    const run = () => discardApproved(drafts, id, approval, options);
    return options ? options.earlierCash.holdClose(run) : run();
  });
  const discardApproved = async (drafts: RxCollection, id: string, approval: ParkedDiscardApproval, options?: ParkedCashOptions) => {
    const savingMessage = approval.cash?.answer === 'given_back' ? PARKED_SALE_SAVING_CASH : PARKED_SALE_SAVING;
    const { sessionId, approvedBy, approvedByName, reason } = approval;
    const doc = await drafts.findOne(id).exec();
    if (!doc) throw new Error(PARKED_SALE_GONE);
    const { data } = doc.toJSON();
    if (mountedLiveDraft(drafts, id, data)) throw new Error(PARKED_SALE_GONE);
    if (discardedRecord(data)) return;
    if (runningCompletions(id).length > 0) throw new Error(savingMessage);
    if (draftHoldsPaymentInMotion(data)) throw new Error(PARKED_PAYMENT_IN_MOTION);
    if (!draftNeedsDiscardApproval(data)) { await doc.remove(); return; }
    const result = await approveCash(id, data, options, approval.cash);
    let deleted = false;
    try {
      const written = await doc.incrementalModify((current: { data: string } & Record<string, unknown>) => {
        if (current._deleted) { deleted = true; return current; }
        if (mountedLiveDraft(drafts, id, current.data)) throw new Error(PARKED_SALE_GONE);
        if (discardedRecord(current.data)) return current;
        if (runningCompletions(id).length > 0) throw new Error(savingMessage);
        if (result && current.data !== data) throw new Error(PARKED_CASH_CHANGED);
        return { ...current, data: stampDiscarded(current.data, {
          at: new Date().toISOString(), sessionId, approvedBy,
          ...(typeof approvedByName === 'string' && approvedByName ? { approvedByName } : {}),
          ...(typeof reason === 'string' && reason ? { reason } : {}),
          ...(result?.cash ? { cash: result.cash } : {}),
        }, result?.voided) };
      });
      if (deleted || written.deleted) throw new Error(PARKED_SALE_GONE);
    } catch (error) {
      throw result?.recorded ? new Error(PARKED_CASH_ALREADY_RECORDED, { cause: error }) : error;
    }
  };
  return { parked, discard, discardCash, discardWithApproval };
}
