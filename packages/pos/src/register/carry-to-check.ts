import type { RxCollection } from 'rxdb';
import { safeErrorString } from '../outbox/safe-error';
import { paymentsToCheck } from '../pos-order/till-payments';
import type { PosOrder } from '../pos-order/types';
import { readFresh } from '../rxdb';
import { registerFactsLogger } from './facts';
import { readClosure, type ClosureCollection } from './session-store';

export async function carryUncheckedCards({ orders, closures, registerId, sessionId }: {
  orders: RxCollection<PosOrder>; closures: ClosureCollection; registerId: string; sessionId: string;
}): Promise<void> {
  if (await readClosure(closures, sessionId)) return;
  for (const order of await readFresh(orders, { selector: { syncStatus: 'applied', warnings: { $exists: true } } })) {
    if (order.toCheckSessionId !== undefined) continue;
    for (const payment of paymentsToCheck(order)) {
      // A sale completed again after its report has only `countedInClosureOf`.
      const own = payment.sessionId ?? order.sessionId ?? order.countedInClosureOf;
      if (!own || own === sessionId) continue;
      const origin = await readClosure(closures, own);
      if (origin?.register_id !== registerId) continue;
      const omitted = origin.breakdowns.left_out;
      if (!omitted || typeof omitted !== 'object' || Array.isArray(omitted) || !('payment_ids' in omitted)
        || !Array.isArray(omitted.payment_ids) || omitted.payment_ids.includes(payment.id)) continue;
      try {
        await (await orders.findOne(order.id).exec())?.incrementalModify(doc => {
          if (doc.toCheckSessionId === undefined && doc.syncStatus === 'applied') doc.toCheckSessionId = sessionId;
          return doc;
        });
      } catch (error) {
        registerFactsLogger.error('Register card stamp failed', { context: { registerId, orderId: order.id, error: safeErrorString(error) } });
      }
      break;
    }
  }
}
