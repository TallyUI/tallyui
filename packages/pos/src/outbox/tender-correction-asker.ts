import { ConnectorUnauthorizedError, type TenderCorrectionRequest } from '@tallyui/core';
import type { RxCollection } from 'rxdb';
import type { PosOrder } from '../pos-order/types';
import { readFresh } from '../rxdb';
import { outboxLogger } from './logger';
import { readTenderCorrection, type TenderCorrectionDeps } from './tender-correction';

// The looks come 10 s after a change or the start, 60 s after that one, then every 5 minutes. A change older than a day is
// asked about until it had one answer.
const firstWait = 10_000, secondWait = 60_000, laterWait = 5 * 60_000, maxAge = 24 * 60 * 60_000;
// As for the payment outcomes: a stalled read must not block the next change or look.
const readTimeout = 60_000;

/** Looks on the store for the changes of payment method it has not confirmed. Reads only, and records only a yes. */
export function createTenderCorrectionAsker({ orders, deps, now = Date.now }: {
  orders: RxCollection<PosOrder>;
  deps: () => TenderCorrectionDeps | undefined;
  now?: () => number;
}) {
  const answered = new Set<string>();
  let active = false, running = false, woken = false, looks = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let endRead: ((cause: Error) => void) | undefined;

  /** The changes to ask about now; `ids`: only on these sales. */
  async function waiting(ids?: string[]) {
    const rows = ids ? await orders.storageInstance.findDocumentsById(ids, false) : await readFresh(orders,
      { selector: { syncStatus: 'applied', payments: { $elemMatch: { correction: { $exists: true } } } } });
    return rows.filter((order) => order.syncStatus === 'applied' && order.serverRefs?.orderId)
      .flatMap((order) => order.payments.flatMap(({ id, correction }) => (correction
        && (now() - Date.parse(correction.at) < maxAge || !answered.has(correction.commandId))
        ? [{ orderId: order.id, paymentId: id, commandId: correction.commandId }] : [])));
  }

  /** `correct`, given up after 60 s or at `stop()`: an answer that comes later reaches nobody. */
  const bounded = (given: TenderCorrectionDeps) => async (request: TenderCorrectionRequest) => {
    if (!active) throw new Error('Stopped');
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([given.correct(request), new Promise<never>((_, reject) => {
        endRead = reject;
        timeout = setTimeout(() => reject(new Error('Tender correction read timed out')), readTimeout);
      })]);
    } finally {
      clearTimeout(timeout);
    }
  };

  /** Asks about each waiting change; true when a later look has something to ask. */
  async function look(): Promise<boolean> {
    const given = deps();
    if (!given) return true; // Nothing can be asked, so the stored sales are not read.
    const changes = await waiting();
    if (!active || !changes.length) return false;
    for (const { orderId, paymentId, commandId } of changes) {
      try {
        const { kind } = await readTenderCorrection({ ...given, correct: bounded(given) }, { orderId, paymentId });
        if (kind !== 'retry' && !woken) answered.add(commandId); // Woken since: this answer may be from before the request.
      } catch (cause) {
        if (!active) return false;
        outboxLogger.warn('Failed to look for a change of a payment\'s method', { orderId, cause });
        if (cause instanceof ConnectorUnauthorizedError) break;
      }
      if (!active) return false;
    }
    return (await waiting([...new Set(changes.map(({ orderId }) => orderId))])).length > 0;
  }

  function plan() {
    clearTimeout(timer);
    timer = setTimeout(() => { void run(); }, [firstWait, secondWait][looks++] ?? laterWait);
  }

  async function run() {
    timer = undefined;
    running = true;
    woken = false;
    let again = true;
    try {
      again = await look();
    } catch (cause) {
      // The stored sales could not be read, so a change may still wait.
      if (active) outboxLogger.warn('Failed to look for changes of payment method', { cause });
    }
    running = false;
    if (active && (again || woken)) plan();
  }

  return {
    /** Looks at once at every waiting change, of any age. */
    start() {
      if (active) return;
      active = true;
      void run();
    },
    /** A change was just asked for, maybe again: the times begin again, and an old change is looked at until it has a new answer. */
    wake() {
      if (!active) return;
      looks = 0;
      answered.clear();
      woken = true;
      if (!running) plan();
    },
    stop() {
      active = false;
      clearTimeout(timer);
      endRead?.(new Error('Stopped'));
    },
  };
}
