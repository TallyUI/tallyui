import { ConnectorUnauthorizedError, neutralFailureClass } from '@tallyui/core';
import type { OrderPay, OrderPushRequest, RefusedOrderSettlement, SettleOutcome, SyncContext } from '@tallyui/core';
import type { Order } from '../order/types';
import { toOrderCreateEnvelope } from '../pos-order/command';
import { finalizeOrder, type FinalizeOptions } from '../pos-order/finalize';
import { uuidv7 } from '../pos-order/uuidv7';
import { OrderPayLinkConflictError } from './journal-collection';
import type { OrderPayOutboxRoute } from './settle-pushed';
import type {
  OrderPayBackOutcome, OrderPayJournal, OrderPayJournalEntry, OrderPayLink, OrderPayLinkReader, OrderPayLinkWriter,
  OrderPayPushOutcome, OrderPayPushRefusal, OrderPayTenderCheck,
} from './types';

/** A push younger than this may still be landing at the store, so an adopt-only read that answers absent is not trusted until it has passed. */
export const ORDER_PAY_PUSH_SETTLE_MS = 60_000;

export interface OrderPayPushDeps {
  outboxRoute: Pick<OrderPayOutboxRoute, 'attached'>;
  orderPay: Pick<OrderPay, 'push'>; settle: Pick<RefusedOrderSettlement, 'cancel'>; context: SyncContext;
  journal: OrderPayJournal; links: OrderPayLinkReader; linkWriter: OrderPayLinkWriter;
  deviceId: string; newId?: () => string;
  /** The time now, as an ISO string. */
  now: () => string;
}

export interface OrderPayPushInput {
  sale: Order; online: boolean;
  /** What the till would finalize this sale with. */
  finalize?: Omit<FinalizeOptions, 'recordId' | 'forPush' | 'newId'>;
}

export interface OrderPayPush {
  push(input: OrderPayPushInput): Promise<OrderPayPushOutcome>;
  /** Reads the pushed store order just before the till takes money for the sale. Take the tender only on `clear`. Never changes the store or the link. */
  checkTender(input: { sale: Pick<Order, 'id' | 'totalMinor' | 'currency'>; online: boolean }): Promise<OrderPayTenderCheck>;
  backToCart(input: { saleId: string; online: boolean }): Promise<OrderPayBackOutcome>;
  voidSale(saleId: string): Promise<void>;
  followVoids(online: boolean): Promise<Array<{ saleId: string; outcome: OrderPayBackOutcome }>>;
}

const OFFLINE = 'This sale is on the store as an order. Take payment when the till is back online, or park or void the sale.';
const PUSHING = 'The store has not answered for this sale yet. Try again.';
const CLOSING = 'This sale is being taken off the store. Try again in a moment.';
const DIFFERENT_TOTAL = "The store order's total is not this sale's total. Go back to the cart to change the sale.";
const PAGE_OPENED = "The store's payment page was opened for this sale. Go back to the cart to take payment at the till.";
const CHANGED = 'The store order for this sale was paid or changed at the store. No payment was taken here.';
const UNREAD = 'The store order for this sale could not be checked. No payment was taken here. Try again.';

export function orderPayCartLocked(link: OrderPayLink | undefined): boolean {
  return link !== undefined;
}

export function orderPayTenderRefusal({ link, entry, online, sale }: {
  link: OrderPayLink | undefined; entry: OrderPayJournalEntry | undefined;
  online: boolean; sale: Pick<Order, 'totalMinor' | 'currency'>;
}): string | undefined {
  if (!link) return undefined;
  if (!online) return OFFLINE;
  if (link.state === 'pushing') return PUSHING;
  if (link.state === 'cancelling' || link.state === 'voiding') return CLOSING;
  if (link.totalMinor !== sale.totalMinor || link.currency !== sale.currency) return DIFFERENT_TOTAL;
  if (entry && entry.storeOrderId === link.storeOrderId) return PAGE_OPENED;
  return undefined;
}

function refused(reason: OrderPayPushRefusal) {
  return { kind: 'refused', reason } as const;
}

function storeFailure(error: unknown) {
  if (error instanceof ConnectorUnauthorizedError) return refused('unauthorized');
  return refused(neutralFailureClass(error) === 'offline' ? 'offline' : 'retry');
}

function pushed(link: OrderPayLink, sale: Order): OrderPayPushOutcome {
  if (link.totalMinor !== sale.totalMinor || link.currency !== sale.currency) return refused('store_total_differs');
  return { kind: 'pushed', link };
}

export function createOrderPayPush(deps: OrderPayPushDeps): OrderPayPush {
  const { orderPay, settle, context, journal, links, linkWriter, deviceId, newId = uuidv7, now } = deps;
  const tails = new Map<string, Promise<void>>();
  const unanswered = new Set<string>();
  // The store refused every push of these links, so none can still be landing.
  // Keep this in memory only so a restarted till waits as before.
  const allRefused = new Set<string>();

  function run<T>(saleId: string, work: () => Promise<T>): Promise<T> {
    const result = (tails.get(saleId) ?? Promise.resolve()).then(work);
    const done = () => { if (tails.get(saleId) === tail) tails.delete(saleId); };
    const tail = result.then(done, done);
    tails.set(saleId, tail);
    return result;
  }

  async function send(saleId: string, request: OrderPushRequest) {
    unanswered.add(saleId);
    try {
      const answer = await orderPay.push!(context, request);
      if (answer.kind === 'retry') return refused('retry');
      if (answer.kind === 'refused') {
        const reason = answer.code === 'store_order_changed' ? 'store_order_changed' : 'store_refused';
        return { kind: 'refused', reason, message: answer.message } as const;
      }
      return answer;
    } catch (error) {
      return storeFailure(error);
    } finally {
      unanswered.delete(saleId);
    }
  }

  async function push({ sale, online, finalize }: OrderPayPushInput): Promise<OrderPayPushOutcome> {
    if (!orderPay.push) return refused('unsupported');
    if (!deps.outboxRoute.attached()) return refused('outbox_not_wired');
    let link: OrderPayLink | undefined;
    try { link = await links.get(sale.id); }
    catch { return refused('journal_failed'); }
    if (link?.state === 'cancelling' || link?.state === 'voiding') return refused('closing');
    if (link?.state === 'pushed') return pushed(link, sale);
    if (!online) return refused('offline');
    if (sale.storeOrder !== undefined) return refused('reopened');

    const recordId = link?.recordId ?? newId();
    const answered = !link || allRefused.has(recordId);
    const pushId = link?.pushId ?? newId();
    const order = finalizeOrder(sale, { ...finalize, recordId, forPush: true });
    const envelope = toOrderCreateEnvelope(order, deviceId, 1, {
      maxVersion: finalize?.capabilities?.orderCreate, customLineFacts: finalize?.capabilities?.customLineFacts,
    });
    link = { recordId, pushId, state: 'pushing', currency: sale.currency, at: now() };
    try {
      await linkWriter.put(sale.id, link);
      allRefused.delete(recordId);
      const answer = await send(sale.id, { pushId, recordId, envelope, local: order });
      if (answer.kind === 'refused') {
        if (answered && (answer.reason === 'store_refused' || answer.reason === 'store_order_changed')) allRefused.add(recordId);
        return answer;
      }
      if (answer.kind === 'absent') return refused('retry');
      const { storeOrderId, displayId, totalMinor, currency } = answer;
      link = { ...link, state: 'pushed', storeOrderId, displayId, totalMinor, currency };
      await linkWriter.put(sale.id, link);
      return pushed(link, sale);
    } catch { return refused('journal_failed'); }
  }

  async function cancel(saleId: string, link: OrderPayLink, entry?: OrderPayJournalEntry): Promise<OrderPayBackOutcome> {
    if (!settle.cancel) return refused('unsupported');
    const { recordId, pushId } = link;
    let { storeOrderId } = link;
    if (storeOrderId === undefined) {
      if (!orderPay.push) return refused('unsupported');
      const found = await send(saleId, { pushId, recordId, adoptOnly: true });
      if (found.kind === 'refused') return found;
      if (found.kind === 'absent') {
        if (!allRefused.has(recordId) && Date.parse(now()) - Date.parse(link.at) < ORDER_PAY_PUSH_SETTLE_MS) return refused('push_unanswered');
        await linkWriter.clear(saleId, recordId);
        allRefused.delete(recordId);
        return { kind: 'cleared' };
      }
      storeOrderId = found.storeOrderId;
      link = { ...link, storeOrderId, displayId: found.displayId, totalMinor: found.totalMinor, currency: found.currency };
    }

    const attemptId = link.cancelAttemptId ?? newId();
    const voiding = link.state === 'voiding';
    await linkWriter.put(saleId, { ...link, state: voiding ? 'voiding' : 'cancelling', cancelAttemptId: attemptId });
    let answer: SettleOutcome;
    try { answer = await settle.cancel(context, { storeOrderId, clientOrderId: recordId, attemptId }); }
    catch (error) { return storeFailure(error); }
    if (answer.kind === 'retry') return refused('retry');
    if (answer.kind === 'done' || answer.kind === 'gone') {
      if (entry?.state === 'not_paid' && entry.storeOrderId === storeOrderId) {
        await journal.put({ ...entry, state: 'released', updatedAt: now() });
      }
      await linkWriter.clear(saleId, recordId);
      allRefused.delete(recordId);
      return { kind: 'cleared' };
    }
    if (!voiding) {
      const { cancelAttemptId: _attempt, ...rest } = link;
      await linkWriter.put(saleId, { ...rest, state: 'pushed' });
    }
    return answer.kind === 'changed'
      ? { kind: 'refused', reason: 'store_order_changed', message: answer.status }
      : { kind: 'refused', reason: 'store_refused', message: answer.message };
  }

  return {
    push: input => run(input.sale.id, () => push(input)),
    checkTender({ sale, online }) {
      return run<OrderPayTenderCheck>(sale.id, async () => {
        const link = await links.get(sale.id);
        if (!link) return { kind: 'clear' };
        const entry = await journal.get(sale.id);
        const message = orderPayTenderRefusal({ link, entry, online, sale });
        if (message) return { kind: 'refused', message };
        if (!orderPay.push || !deps.outboxRoute.attached()) return { kind: 'refused', message: UNREAD };
        const { pushId, recordId } = link;
        const answer = await send(sale.id, { pushId, recordId, adoptOnly: true });
        if (answer.kind === 'refused') {
          return { kind: 'refused', message: answer.reason === 'store_order_changed' ? CHANGED : UNREAD };
        }
        if (answer.kind !== 'pushed' || answer.storeOrderId !== link.storeOrderId
          || (answer.status !== 'pending' && answer.status !== 'pos-open')) {
          return { kind: 'refused', message: CHANGED };
        }
        if (answer.totalMinor !== sale.totalMinor || answer.currency !== sale.currency) {
          return { kind: 'refused', message: DIFFERENT_TOTAL };
        }
        return { kind: 'clear' };
      }).catch(() => ({ kind: 'refused', message: UNREAD } as const));
    },
    async backToCart({ saleId, online }) {
      if (unanswered.has(saleId)) return refused('push_unanswered');
      return run<OrderPayBackOutcome>(saleId, async () => {
        const link = await links.get(saleId);
        if (!link) return { kind: 'cleared' };
        if (link.state === 'voiding') return refused('closing');
        const entry = await journal.get(saleId);
        if (entry?.state === 'open' || entry?.state === 'check_order') return refused('attempt_open');
        if (entry?.state === 'paid') return refused('paid');
        if (!online) return refused('offline');
        return cancel(saleId, link, entry);
      }).catch(() => refused('journal_failed'));
    },
    voidSale: saleId => run(saleId, async () => {
      try {
        const link = await links.get(saleId);
        if (!link || link.state === 'voiding') return;
        await linkWriter.put(saleId, { ...link, state: 'voiding', cancelAttemptId: link.cancelAttemptId ?? newId() });
      } catch (error) {
        if (!(error instanceof OrderPayLinkConflictError)) throw error;
      }
    }),
    async followVoids(online) {
      if (!online) return [];
      const results = [];
      for (const { saleId, link } of await links.all()) {
        if (link.state !== 'voiding') continue;
        const outcome = await run(saleId, async () => {
          const current = await links.get(saleId);
          if (current?.state === 'voiding') return cancel(saleId, current);
        }).catch(() => refused('journal_failed'));
        if (outcome) results.push({ saleId, outcome });
      }
      return results;
    },
  };
}
