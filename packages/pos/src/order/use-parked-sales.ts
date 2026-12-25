import { useEffect, useRef, useState } from 'react';
import type { RxCollection } from 'rxdb';
import { approveCash, classifyCash, inDiscardOrder, PARKED_CASH_CHANGED, type ParkedCashOptions, type ParkedCashQuestion } from './parked-cash';
import { discardedRecord, draftHoldsPaymentInMotion, draftNeedsDiscardApproval, enteredPaymentOf, PARKED_DISCARD_NEEDS_APPROVAL, PARKED_PAYMENT_ENTERED, PARKED_PAYMENT_IN_MOTION, parkedOrderSummaries$, stampDiscarded, type ParkedDiscardApproval, type ParkedOrderSummary } from './order-drafts';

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
    if (discardedRecord(data)) return;
    if (draftHoldsPaymentInMotion(data)) throw new Error(PARKED_PAYMENT_IN_MOTION);
    if (enteredPaymentOf(data)) throw new Error(PARKED_PAYMENT_ENTERED);
    if (draftNeedsDiscardApproval(data)) throw new Error(PARKED_DISCARD_NEEDS_APPROVAL);
    await doc.remove();
  };
  const discardCash = async (id: string) => {
    const data = (await drafts?.findOne(id).exec())?.toJSON().data;
    if (!data || discardedRecord(data) || draftHoldsPaymentInMotion(data)) return null;
    return (await classifyCash(id, data, cash.current))?.question ?? null;
  };
  const discardWithApproval = (id: string, approval: ParkedDiscardApproval) => inDiscardOrder(id, async () => {
    if (!drafts) throw new Error('useParkedSales: discardWithApproval() needs the drafts collection');
    const { sessionId, approvedBy, approvedByName, reason } = approval;
    if (typeof sessionId !== 'string' || !sessionId || typeof approvedBy !== 'string' || !approvedBy) throw new TypeError('Discard approval needs a sessionId and approvedBy');
    const doc = await drafts.findOne(id).exec();
    if (!doc) return;
    const { data } = doc.toJSON();
    if (discardedRecord(data)) return;
    if (draftHoldsPaymentInMotion(data)) throw new Error(PARKED_PAYMENT_IN_MOTION);
    if (!draftNeedsDiscardApproval(data)) { await doc.remove(); return; }
    const result = await approveCash(id, data, cash.current, approval.cash);
    await doc.incrementalModify((current: { data: string } & Record<string, unknown>) => {
      if (discardedRecord(current.data)) return current;
      if (result && current.data !== data) throw new Error(PARKED_CASH_CHANGED);
      return { ...current, data: stampDiscarded(current.data, {
        at: new Date().toISOString(), sessionId, approvedBy,
        ...(typeof approvedByName === 'string' && approvedByName ? { approvedByName } : {}),
        ...(typeof reason === 'string' && reason ? { reason } : {}),
        ...(result?.cash ? { cash: result.cash } : {}),
      }, result?.voided) };
    });
  });
  return { parked, discard, discardCash, discardWithApproval };
}
