import { ConnectorUnauthorizedError, neutralFailureClass, type RefusedOrderSettlement, type SettlePayResult, type SyncContext } from '@tallyui/core';
import type { OrderOutboxOptions } from '../outbox/order-outbox';
import { sentPayments } from '../pos-order/pay-back';
import type { OrderPayJournal, OrderPayLinkReader, OrderPayLinkWriter } from './types';

// These are the refusals pay reads off the store's own order.
// Any other refusal says nothing about the order, so the sale waits.
const READ_REFUSALS = new Set(['payment_refused', 'currency_mismatch']);

export type OrderPayOutboxRoute = NonNullable<OrderOutboxOptions['orderPay']> & { attached(): boolean };

export function createPushedSettler(deps: {
  links: OrderPayLinkReader; linkWriter: OrderPayLinkWriter; journal: Pick<OrderPayJournal, 'get'>;
  settle: Pick<RefusedOrderSettlement, 'pay'>; context: SyncContext;
}): OrderPayOutboxRoute {
  const { links, linkWriter, journal, settle, context } = deps;
  let count = 0;
  return {
    attach() {
      count++;
      let active = true;
      return () => { if (active) count--; active = false; };
    },
    attached: () => count > 0,
    pushedRecordIds: () => links.pushedRecordIds(),
    async settlePushed(order) {
      const local: { status: 'retry'; local: true; displayId?: string } = { status: 'retry', local: true };
      if (order.saleId === undefined) return { ...local, reason: 'order_pay_link' };
      let link;
      try {
        link = await links.get(order.saleId);
        if (link?.recordId !== order.id) return { ...local, reason: 'order_pay_link' };
        const number = link.displayId ?? link.storeOrderId;
        if (number !== undefined) local.displayId = number;
        if (link.state !== 'pushed' || link.storeOrderId === undefined || link.totalMinor === undefined) {
          return { ...local, reason: 'order_pay_link' };
        }
        if ((await journal.get(order.saleId))?.storeOrderId === link.storeOrderId) {
          return { ...local, reason: 'order_pay_attempt' };
        }
      } catch { return { ...local, reason: 'order_pay_links' }; }
      if (!settle.pay) return { ...local, reason: 'unsupported' };
      const { storeOrderId, totalMinor } = link;
      const displayId = link.displayId ?? storeOrderId;
      const payments = sentPayments(order.payments).map(({ id, method, amountMinor, methodId, tenderedMinor }) => ({
        id, method, amountMinor, ...(methodId !== undefined ? { methodId } : {}),
        ...(method === 'cash' && tenderedMinor !== undefined ? { tenderedMinor } : {}),
      }));
      let answer: SettlePayResult;
      try {
        answer = await settle.pay(context, { storeOrderId, clientOrderId: order.id, attemptId: order.commandId, currency: order.currency, payments, waitForGateway: true });
      } catch (error) {
        if (error instanceof ConnectorUnauthorizedError) return { status: 'retry', reason: 'unauthorized', displayId };
        if (neutralFailureClass(error) === 'offline') return { status: 'retry', reason: 'network', displayId };
        return { ...local, reason: 'order_pay_pushed' };
      }
      const { outcome } = answer;
      const forbidden = (outcome.kind === 'retry' || outcome.kind === 'refused') && outcome.forbidden ? { forbidden: true as const } : {};
      if (outcome.kind === 'retry') return { status: 'retry', reason: outcome.reason, displayId, ...forbidden };
      if (outcome.kind === 'refused' && outcome.signIn) return { status: 'retry', reason: 'unauthorized', displayId };
      if (outcome.kind === 'refused' && !READ_REFUSALS.has(outcome.code)) return { status: 'retry', reason: outcome.code, displayId, ...forbidden };
      if (outcome.kind === 'done') return { status: 'applied', serverRefs: { orderId: storeOrderId, displayId, totalMinor } };
      let recorded = 0;
      for (const payment of payments) {
        if (!answer.recorded.includes(payment.id)) break;
        recorded++;
      }
      const data = { orderId: storeOrderId, displayId, recorded };
      const name = `The store order #${displayId.replace(/^#/, '')}`;
      if (outcome.kind === 'refused') return { status: 'rejected', error: { code: 'store_refused', message: outcome.message, data }, ...forbidden };
      if (outcome.kind === 'gone') return { status: 'rejected', error: {
        code: 'store_order_gone', message: `${name} is not on the store any more.`, data } };
      return { status: 'rejected', error: outcome.paid
        ? { code: 'store_order_paid', message: `${name} was also paid at the store. The customer has paid twice.`, data }
        : { code: 'store_order_changed', message: `${name} changed at the store (${outcome.status}). Check it before you settle this sale.`, data } };
    },
    async pushedSettled(order) {
      if (order.saleId !== undefined) await linkWriter.clear(order.saleId, order.id);
    },
  };
}
