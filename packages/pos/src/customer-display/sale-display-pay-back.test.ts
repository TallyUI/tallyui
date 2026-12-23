import { paymentMethodOf } from '@tallyui/core';
import { expect, it } from 'vitest';
import { createOrderBuilder } from '../order/order-builder';
import type { Order, Payment } from '../order/types';
import { finalizeOrder, withSentForm } from '../pos-order/finalize';
import { uuidv7 } from '../pos-order/uuidv7';
import { buildReceiptData } from '../receipt/build-receipt-data';
import type { ReceiptConfig, ReceiptData } from '../receipt/types';
import type { SaleStage } from '../sale/use-sale';
import { countsTowardPaid } from '../tender/payment-legs';
import { createSaleDisplayPublisher } from './sale-display';

const card = { ...paymentMethodOf('external'), title: 'Card' };
card.capabilities.refunds = { partial: true, via: 'terminal' };
const paymentMethods = [paymentMethodOf('cash'), card];
const config = { storeName: 'Shop', paymentMethods };
const tender: SaleStage = { kind: 'tender', method: 'cash' };
const cash = { method: 'cash', amountMinor: 300 }, external = { method: 'external', amountMinor: 800 };
const picked = [{ ...cash, amountMinor: 800, tenderedMinor: 1000, changeMinor: 200 }];
const mixed = [{ ...cash, tenderedMinor: 300 }, external];
const returned = (amountMinor: number) => ({ method: 'cash', kind: 'cash_returned', amountMinor });
const owed = { method: 'external', kind: 'terminal_refund_owed', amountMinor: 200 };

function draft(legs: (Omit<Payment, 'id'> & { id?: string })[], removed: number): Order {
  const builder = createOrderBuilder({ currency: 'EUR', reopenedFor: 'unknown_variant', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  builder.addLine({ productId: 'keep', name: 'Keep', unitPrice: { currency: 'EUR', amount: legs.reduce((sum, leg) => sum + leg.amountMinor, -removed) } });
  const gone = builder.addLine({ productId: 'gone', name: 'Gone', unitPrice: { currency: 'EUR', amount: removed } });
  for (const leg of legs) builder.addPayment({ ...leg, sessionId: 's-1', reopened: true });
  builder.removeItem(gone);
  return builder.getSnapshot();
}

function publish(order: Order, stage: SaleStage, receipt: ReceiptConfig = config) {
  const carts: (ReceiptData | null)[] = [], payments: ReceiptData[] = [];
  const publisher = createSaleDisplayPublisher({ showCart: (data) => carts.push(data), showPayment: (data) => payments.push(data), close() {} }, { receipt });
  if (stage.kind === 'cart') publisher.update({ order, stage: tender });
  publisher.update({ order, stage });
  const calls = stage.kind === 'cart' ? carts : payments;
  expect(calls).toHaveLength(1);
  return calls[0]!;
}

function complete(order: Order) {
  const posOrder = finalizeOrder(order, { paymentMethods, capabilities: { orderCreate: 5 } });
  return { kind: 'receipt', order: withSentForm(order, posOrder), posOrder } as const;
}

it.each([
  ['D1: tendered cash', picked, 300, [returned(300)], 200],
  ['D2: cash and card', mixed, 500, [returned(300), { ...owed, methodTitle: 'Card' }], 0],
  ['D3: untitled card', mixed, 500, [returned(300), owed], 0],
  ['D4: two cash legs', [{ ...cash, amountMinor: 800 }, cash], 500, [returned(200), returned(300)], 0],
] as const)('%s', (row, legs, removed, expected, change) => {
  const order = draft([...legs], removed);
  const receipt = row.startsWith('D3') ? { ...config, paymentMethods: [paymentMethods[0], { ...card, title: '' }] } : config;
  const before = publish(order, tender, receipt), after = publish(order, complete(order), receipt);
  expect(before.paidBack).toEqual(expected);
  expect(before.changeDueMinor).toEqual(change);
  expect(after.paidBack).toEqual(before.paidBack);
  expect(after.changeDueMinor).toEqual(before.changeDueMinor);
  expect(after.payments).toEqual(before.payments);
});

const locked = { ...external, locked: true as const, storePaymentId: 'stored' };
const storeOrder = { id: 'store', revision: '1' };
/** A coupon_invalid or total_mismatch reopen; cash that no register session counted gives ordinary change (#3215). */
const unmarked = (order: Order): Order => ({ ...order, reopenedFor: undefined, payments: order.payments.map((leg) => ({ ...leg, sessionId: undefined })) });
it.each([
  ['D5: locked card owes a refund', { ...draft([locked], 200), storeOrder }],
  ['D5: store order blocks an otherwise eligible cash cut', { ...draft([locked, cash], 100), storeOrder }],
  ['D6: ordinary reopen on a host without sessions', unmarked(draft([cash], 100))],
] as const)('%s', (_row, order) => {
  for (const stage of [tender, complete(order)]) {
    const shown = stage.kind === 'receipt' ? stage.order : order;
    const receipt = publish(order, stage);
    expect(receipt).not.toHaveProperty('paidBack');
    expect(receipt).toStrictEqual(buildReceiptData({ ...shown, payments: shown.payments.filter(countsTowardPaid) }, config));
  }
});

it('D7: a server leg refuses the plan', () => {
  const order = draft([{ ...external, captureMode: 'server', paymentIntentId: 'intent', id: uuidv7() }], 200);
  const receipt = publish(order, tender);
  expect(receipt).not.toHaveProperty('paidBack');
  expect(receipt).toStrictEqual(buildReceiptData(order, config));
  expect(() => complete(order)).toThrow('finalize: pay-back refused (server_leg)');
});

it("D8: without descriptors the display plans with finalize's defaults", () => {
  const order = draft(mixed, 500), receipt = { storeName: 'Shop' };
  const before = publish(order, tender, receipt);
  const after = publish(order, complete(order), receipt);
  expect(before.paidBack).toEqual([returned(300), owed]);
  expect(after.paidBack).toEqual(before.paidBack);
  expect(after.changeDueMinor).toEqual(before.changeDueMinor);
  expect(after.payments).toEqual(before.payments);
});

it('D9: the cart gets the planned cash return', () => {
  expect(publish(draft(picked, 300), { kind: 'cart' }).paidBack).toEqual([returned(300)]);
});
