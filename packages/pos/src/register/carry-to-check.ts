import type { RxCollection } from 'rxdb';
import { safeErrorString } from '../outbox/safe-error';
import { paymentsToCheck } from '../pos-order/till-payments';
import type { PosOrder } from '../pos-order/types';
import { readFresh } from '../rxdb';
import { soldByClosure, soldOn } from './expected';
import { registerFactsLogger } from './facts';
import { readClosure, type ClosureCollection } from './session-store';

/** The payments a report left out of its sales total; undefined without a report or a readable list. */
function leftOutPayments(closure: Awaited<ReturnType<typeof readClosure>>): unknown[] | undefined {
  const omitted = closure?.breakdowns?.left_out;
  return omitted && typeof omitted === 'object' && 'payment_ids' in omitted && Array.isArray(omitted.payment_ids) ? omitted.payment_ids : undefined;
}

export async function carryUncheckedCards({ orders, closures, registerId, sessionId }: {
  orders: RxCollection<PosOrder>; closures: ClosureCollection; registerId: string; sessionId: string;
}): Promise<void> {
  if (await readClosure(closures, sessionId)) return;
  const waiting = (await readFresh(orders, { selector: { syncStatus: 'applied', warnings: { $exists: true } } })).filter((order) => order.toCheckSessionId === undefined);
  const soldBy = soldByClosure(waiting.some((order) => paymentsToCheck(order).some((payment) => payment.sentWithoutSession)) ? await readFresh(closures, { selector: {} }) : []);
  for (const order of waiting) {
    for (const payment of paymentsToCheck(order)) {
      // The report that sold it (`soldOn`), else the sale's session.
      const sold = soldOn(payment, soldBy);
      const own = sold ?? payment.sessionId ?? order.sessionId;
      if (!own || own === sessionId) continue;
      const origin = await readClosure(closures, own);
      if (origin?.register_id !== registerId) continue;
      if (sold === undefined) {
        const omitted = leftOutPayments(origin);
        if (!omitted || omitted.includes(payment.id)) continue;
      // The report of the order's own session, of any register, has listed a card it left out.
      } else if (order.sessionId && leftOutPayments(await readClosure(closures, order.sessionId))?.includes(payment.id)) continue;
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
