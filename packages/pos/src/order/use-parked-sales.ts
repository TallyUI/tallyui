import { useEffect, useState } from 'react';
import type { RxCollection } from 'rxdb';
import { discardedRecord, draftHoldsPaymentInMotion, draftNeedsDiscardApproval, enteredPaymentOf, PARKED_DISCARD_NEEDS_APPROVAL, PARKED_PAYMENT_ENTERED, PARKED_PAYMENT_IN_MOTION, parkedOrderSummaries$, stampDiscarded, type ParkedDiscardApproval, type ParkedOrderSummary } from './order-drafts';

/** The parked sales in `drafts`, newest first, live; and a discard that removes one. */
export function useParkedSales(drafts: RxCollection | undefined): {
  parked: ParkedOrderSummary[];
  discard: (id: string) => Promise<void>;
  discardWithApproval: (id: string, approval: ParkedDiscardApproval) => Promise<void>;
} {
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
  const discardWithApproval = async (id: string, approval: ParkedDiscardApproval): Promise<void> => {
    if (!drafts) throw new Error('useParkedSales: discardWithApproval() needs the drafts collection');
    const { sessionId, approvedBy, approvedByName, reason } = approval;
    if (typeof sessionId !== 'string' || !sessionId || typeof approvedBy !== 'string' || !approvedBy) throw new TypeError('Discard approval needs a sessionId and approvedBy');
    const doc = await drafts.findOne(id).exec();
    if (!doc) return;
    const { data } = doc.toJSON();
    if (discardedRecord(data)) return;
    if (draftHoldsPaymentInMotion(data)) throw new Error(PARKED_PAYMENT_IN_MOTION);
    if (enteredPaymentOf(data)) throw new Error(PARKED_PAYMENT_ENTERED);
    if (!draftNeedsDiscardApproval(data)) { await doc.remove(); return; }
    await doc.incrementalModify((current: { data: string } & Record<string, unknown>) => discardedRecord(current.data) ? current : { ...current, data: stampDiscarded(current.data, {
      at: new Date().toISOString(), sessionId, approvedBy,
      ...(typeof approvedByName === 'string' && approvedByName ? { approvedByName } : {}),
      ...(typeof reason === 'string' && reason ? { reason } : {}),
    }) });
  };
  return { parked, discard, discardWithApproval };
}
