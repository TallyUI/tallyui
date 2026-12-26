import type { DeepReadonly, RxCollection } from 'rxdb';
import { needsAttention } from '../pos-order/needs-attention';
import { replacedOrderIds } from '../pos-order/reopened';
import { excludedSale, salePayments } from '../pos-order/till-payments';
import type { PosOrder } from '../pos-order/types';
import type { RegisterCommand } from './register-commands';
import type { RegisterSession } from './schemas';

type CurrencyTotal = { currency: string; count: number; totalMinor: number };

/** A session another till took over, with its sales that are on no closing report (#3302). */
export interface TakenOverSession {
  sessionId: string;
  registerId: string;
  /** When and by which till, as the store said it; absent when it did not. */
  takenOverAt?: string;
  deviceName?: string;
  /** The session's sales that are on no closing report and not marked as handled. */
  count: number;
  /** The same sales' totals as made (refunds not taken off), one row per currency, in currency code order. A sale
   * reopened from the store counts without the money the store already had. */
  totals: CurrencyTotal[];
  /** Those of them that `markTakenOverHandled` can mark now. */
  markable: { orderId: string; commandId: string }[];
  /** The session's sales marked as handled before; absent when there are none. Same shape as `totals`. */
  handled?: CurrencyTotal[];
}

const amountOf = (payments: PosOrder['payments']) => payments.reduce((sum, { amountMinor }) => sum + amountMinor, 0);

/** The sale's total, less what the store already had on an order reopened from it: that money is not made again. */
function madeMinor({ storeOrderId, totalMinor, payments }: PosOrder): number {
  if (storeOrderId === undefined) return totalMinor;
  const earlierMinor = amountOf(payments) - amountOf(salePayments(payments));
  return Math.max(0, totalMinor - earlierMinor);
}

function totalsOf(orders: readonly PosOrder[]): CurrencyTotal[] {
  const rows = new Map<string, CurrencyTotal>();
  for (const order of orders) {
    const { currency } = order, row = rows.get(currency) ?? { currency, count: 0, totalMinor: 0 };
    rows.set(currency, { currency, count: row.count + 1, totalMinor: row.totalMinor + madeMinor(order) });
  }
  return [...rows.values()].sort((a, b) => (a.currency < b.currency ? -1 : 1));
}

/** The store may leave each field out, or send something else in it: every field is taken from the first refusal that has it. */
function takeOverOf(refusals: readonly DeepReadonly<Pick<RegisterCommand, 'payload' | 'error'>>[], sessionId: string) {
  let takenOverAt: string | undefined, deviceName: string | undefined;
  for (const { payload, error } of refusals) {
    if (payload.sessionId !== sessionId) continue;
    const { supersededAt, deviceName: name } = (error?.data ?? {}) as Record<string, unknown>;
    if (typeof supersededAt === 'string' && !Number.isNaN(Date.parse(supersededAt))) takenOverAt ??= supersededAt;
    if (typeof name === 'string') deviceName ??= name.trim() || undefined;
  }
  return { ...(takenOverAt === undefined ? {} : { takenOverAt }), ...(deviceName === undefined ? {} : { deviceName }) };
}

/**
 * One entry per session of this till that another till took over, newest first: how many of its sales are on no closing
 * report and what they come to. Such a session ends without a closure (ADR-078 decision 10), so that is every sale of it,
 * whenever it was made and whether or not the store has it yet, except a refused sale whose reopened successor is in
 * `orders`, a sale a Z leaves out too (`excludedSale`) and a sale another session's closure counted (`countedInClosureOf`).
 *
 * It goes by the session a sale belongs to, not by the session each payment was taken in as a Z does: a payment taken in
 * this session on a sale that another session finished, or that is still parked, is not in it, and a payment another
 * session took on a sale finished in this one is, though that session's Z has it.
 *
 * A sale marked as handled moves from `count` and `totals` to `handled`; a session with no other sale gives no entry.
 * A sale that has its own row in `needsAttention` is never taken as marked and is not `markable`: marking it would hide
 * that row's reason. Nor is a pending sale. Pass every order of the till, and the `discountsAreTaxedRows` the orders list
 * uses. `registerCommands` only adds when and by which till. Plain rows and `doc.toJSON()` values both work; nothing
 * passed in is changed.
 */
export function takenOverSessions({ sessions, orders: rows, registerCommands = [], discountsAreTaxedRows }: {
  sessions: readonly DeepReadonly<Pick<RegisterSession, 'id' | 'register_id' | 'status' | 'opened_at_gmt'>>[];
  /** Whole orders, because `needsAttention` judges them. */
  orders: readonly DeepReadonly<PosOrder>[];
  registerCommands?: readonly DeepReadonly<Pick<RegisterCommand, 'seq' | 'syncStatus' | 'payload' | 'error'>>[];
  discountsAreTaxedRows?: boolean;
}): TakenOverSession[] {
  const superseded = sessions.filter(({ status }) => status === 'superseded');
  if (superseded.length === 0) return [];
  const orders = [...rows] as PosOrder[];
  const replaced = replacedOrderIds(orders);
  const ownRows = new Set(needsAttention(orders, { discountsAreTaxedRows }).map(({ id }) => id));
  const refusals = registerCommands.filter(({ syncStatus, error }) => syncStatus === 'rejected' && error?.code === 'register_session_superseded')
    .sort((a, b) => a.seq - b.seq);
  // Not `attentionHandled`: it ignores the mark on a refused sale whose store order is settled, which has no row any more.
  const marked = (order: PosOrder) => order.attentionHandledFor !== undefined && order.attentionHandledFor === order.commandId && !ownRows.has(order.id);
  return superseded
    .sort((a, b) => b.opened_at_gmt.localeCompare(a.opened_at_gmt) || b.id.localeCompare(a.id))
    .flatMap((session): TakenOverSession[] => {
      const sales = orders.filter((order) => order.sessionId === session.id && !replaced.has(order.id) && !excludedSale(order)
        && order.countedInClosureOf === undefined);
      const open = sales.filter((order) => !marked(order)), handled = sales.filter(marked);
      if (open.length === 0) return [];
      return [{
        sessionId: session.id, registerId: session.register_id, ...takeOverOf(refusals, session.id),
        count: open.length, totals: totalsOf(open),
        markable: open.filter((order) => order.syncStatus !== 'pending' && !ownRows.has(order.id))
          .map(({ id, commandId }) => ({ orderId: id, commandId })),
        ...(handled.length > 0 ? { handled: totalsOf(handled) } : {}),
      }];
    });
}

/**
 * Marks an entry's `markable` sales as handled, with the mark `markAttentionHandled` uses. It decides on each stored
 * order again: one that is pending, has a new `commandId`, is marked already or has its own row in `needsAttention` by now
 * is left as it is, and one that is gone is skipped. Pass the `discountsAreTaxedRows` that `takenOverSessions` got.
 * When a write fails the other sales are still marked, then the call rejects with the first failure; a second call marks
 * the rest.
 *
 * An order outbox's `state.rejected` needs no refresh after this, unlike after `markAttentionHandled`: every refused sale
 * it counts has its own row in `needsAttention`, and such a sale is never marked here.
 */
export async function markTakenOverHandled(orders: RxCollection<PosOrder>, entry: Pick<TakenOverSession, 'markable'>,
  { now, discountsAreTaxedRows }: { now?: () => Date; discountsAreTaxedRows?: boolean } = {}): Promise<void> {
  const failures: unknown[] = [];
  for (const { orderId, commandId } of entry.markable) {
    try {
      const doc = await orders.findOne(orderId).exec();
      // The modifier runs again on a write conflict, so it decides on each run.
      await doc?.incrementalModify((data) => {
        if (data.commandId !== commandId || data.syncStatus === 'pending' || data.attentionHandledFor === commandId
          || needsAttention([data], { discountsAreTaxedRows }).length > 0) return data;
        data.attentionHandledFor = commandId;
        data.updatedAt = (now?.() ?? new Date()).toISOString();
        return data;
      });
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length > 0) throw failures[0];
}
