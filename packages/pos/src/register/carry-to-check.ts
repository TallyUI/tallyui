import type { RxCollection } from 'rxdb';
import { safeErrorString } from '../outbox/safe-error';
import { paymentsToCheck } from '../pos-order/till-payments';
import type { PosOrder } from '../pos-order/types';
import { readFresh } from '../rxdb';
import { soldByClosure, soldOn } from './expected';
import { registerFactsLogger } from './facts';
import { readClosure, type ClosureCollection } from './session-store';

export async function carryUncheckedCards({ orders, closures, registerId, sessionId }: {
  orders: RxCollection<PosOrder>; closures: ClosureCollection; registerId: string; sessionId: string;
}): Promise<void> {
  if (await readClosure(closures, sessionId)) return;
  const waiting = (await readFresh(orders, { selector: { syncStatus: 'applied', warnings: { $exists: true } } })).filter((order) => order.toCheckSessionId === undefined);
  const soldBy = soldByClosure(waiting.some((order) => paymentsToCheck(order).some((payment) => payment.sentWithoutSession)) ? await readFresh(closures, { selector: {} }) : []);
  for (const order of waiting) {
    for (const payment of paymentsToCheck(order)) {
      // The report that sold it (`soldOn`), else the sale's session. A sale completed again after its report has only `countedInClosureOf`.
      const sold = soldOn(payment, soldBy);
      const own = sold ?? payment.sessionId ?? order.sessionId ?? order.countedInClosureOf;
      if (!own || own === sessionId) continue;
      const origin = await readClosure(closures, own);
      if (origin?.register_id !== registerId) continue;
      const omitted = origin.breakdowns.left_out;
      if (sold === undefined && (!omitted || typeof omitted !== 'object' || Array.isArray(omitted) || !('payment_ids' in omitted)
        || !Array.isArray(omitted.payment_ids) || omitted.payment_ids.includes(payment.id))) continue;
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
