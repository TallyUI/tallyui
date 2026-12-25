import { useEffect, useState } from 'react';
import type { RxCollection } from 'rxdb';
import type { PosOrder } from '../pos-order';
import { watchFresh } from '../rxdb';

const NONE: readonly PosOrder[] = [];

/**
 * The stored orders that finished sale `saleId` under a new id of their own, live. Empty until the first read, after a failed one,
 * and while `orders` or `saleId` is missing: then nothing is queried. Rows read for another sale never count.
 */
export function useSuccessors(orders: RxCollection<PosOrder> | null | undefined, saleId: string | null): readonly PosOrder[] {
  const [read, setRead] = useState<{ saleId: string; rows: readonly PosOrder[] } | null>(null);
  useEffect(() => {
    if (!orders || !saleId) return;
    const subscription = watchFresh(orders, { selector: { saleId } }).subscribe({
      next: (stored) => {
        const rows = stored.filter((row) => row.id !== saleId);
        setRead(rows.length ? { saleId, rows } : null);
      },
      // Display only: complete() reads again and answers for itself.
      error: () => setRead(null),
    });
    return () => subscription.unsubscribe();
  }, [orders, saleId]);
  return orders && read && read.saleId === saleId ? read.rows : NONE;
}
