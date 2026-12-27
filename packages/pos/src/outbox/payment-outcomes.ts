import { PAYMENT_OUTCOMES_MAX, parsePaymentOutcomes, type PaymentOutcome, type PaymentOutcomeQuery } from '@tallyui/core';
import type { RxCollection } from 'rxdb';
import type { Subscription } from 'rxjs';
import { addPaymentOutcome, openCaptures } from '../pos-order/capture-state';
import type { PosOrder } from '../pos-order/types';
import { readFresh } from '../rxdb';
import { outboxLogger } from './logger';

// Poll every 15 minutes for 7 days after the sale. Start and reconnect cover all ages.
const interval = 15 * 60_000;
const maxAge = 7 * 24 * 60 * 60_000;
// Give each store read 60 seconds so a stalled request cannot block later batches or polls.
const readTimeout = 60_000;

export function createPaymentOutcomesAsker({ collection, ask, now = Date.now }: {
  collection: RxCollection<PosOrder>;
  ask: () => ((payments: PaymentOutcomeQuery[]) => Promise<PaymentOutcome[]>) | undefined;
  now?: () => number;
}) {
  const open = new Map<string, number>();
  let subscription: Subscription | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<boolean> | undefined;
  let owed = false;
  let loaded = false;
  let changedDuringRead: Set<string> | undefined;

  function track(order: PosOrder) {
    if (openCaptures(order).length) open.set(order.id, Date.parse(order.createdAt));
    else open.delete(order.id);
  }

  function schedule() {
    // An owed full read covers sales of every age, so it keeps the timer for an old open sale too.
    if (!subscription || (loaded && ![...open.values()].some(created => owed || now() - created < maxAge))) {
      clearTimeout(timer);
      timer = undefined;
    } else if (!timer && !running) {
      timer = setTimeout(() => {
        timer = undefined;
        void run(owed);
      }, interval);
    }
  }

  async function check(full: boolean) {
    try {
      if (!loaded) {
        changedDuringRead = new Set();
        const orders = await readFresh(collection, { selector: { syncStatus: 'applied', warnings: { $exists: true } } });
        for (const order of orders) {
          if (!changedDuringRead.has(order.id)) track(order);
        }
        loaded = true;
        changedDuringRead = undefined;
      }
      if (!subscription) return true;
      const read = ask();
      if (!read) {
        owed ||= full;
        return true;
      }
      const ids = [...open].filter(([, created]) => full || now() - created < maxAge).map(([id]) => id);
      const orders = await collection.storageInstance.findDocumentsById(ids, false);
      const payments = orders.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).flatMap(openCaptures);
      let success = true;
      for (let i = 0; i < payments.length && subscription; i += PAYMENT_OUTCOMES_MAX) {
        const batch = payments.slice(i, i + PAYMENT_OUTCOMES_MAX);
        let answer: PaymentOutcome[], timeout: ReturnType<typeof setTimeout> | undefined;
        try {
          answer = await Promise.race([read(batch), new Promise<never>((_, reject) => {
            timeout = setTimeout(() => reject(new Error('Payment outcomes read timed out')), readTimeout);
          })]);
        } catch (cause) {
          success = false;
          outboxLogger.warn('Failed to read payment outcomes', { cause });
          continue;
        } finally {
          clearTimeout(timeout);
        }
        if (!subscription) return true;
        for (const outcome of parsePaymentOutcomes({ payments: answer }, batch)) {
          if (outcome.state === 'unknown') continue;
          const doc = await collection.findOne(outcome.clientOrderId).exec();
          if (!subscription) return true;
          await doc?.incrementalModify(data => {
            if (subscription && !data._deleted) addPaymentOutcome(data, outcome, new Date(now()).toISOString());
            return data;
          });
        }
      }
      if (full) owed = !success;
      return success;
    } catch (cause) {
      changedDuringRead = undefined;
      owed ||= full;
      outboxLogger.warn('Failed to read payment outcomes', { cause });
      return false;
    }
  }

  function run(full: boolean) {
    return running ??= check(full).then(success => success && full).finally(() => {
      running = undefined;
      schedule();
    });
  }

  return {
    start() {
      subscription = collection.$.subscribe(event => {
        changedDuringRead?.add(event.documentId);
        if (event.operation === 'DELETE') open.delete(event.documentId);
        else track(event.documentData);
        schedule();
      });
      void run(true);
    },
    async askNow() {
      if (running && await running) return;
      if (subscription) await run(true);
    },
    stop() {
      subscription?.unsubscribe();
      subscription = undefined;
      clearTimeout(timer);
    },
  };
}
