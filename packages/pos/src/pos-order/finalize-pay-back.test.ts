// @vitest-environment node
import { paymentMethodOf } from '@tallyui/core';
import { createRxDatabase, type RxCollection } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { expect, it, vi } from 'vitest';
import { createOrderBuilder } from '../order/order-builder';
import { orderDraftSchema, restoreOrderDraft } from '../order/order-drafts';
import type { Order, Payment } from '../order/types';
import { registerSessionCreator } from '../register/schemas';
import type { RegisterSessionCollection } from '../register/session-store';
import { toOrderCreateEnvelope } from './command';
import { finalizeOrder } from './finalize';
import { needsAttention } from './needs-attention';
import { reopenRefusedOrder } from './reopen';
import { replacedOrderIds } from './reopened';
import { posOrderCollection } from './schema';
import type { PosOrder } from './types';
import { uuidv7 } from './uuidv7';

const taxContext = { pricesIncludeTax: false, getTaxRatePpm: () => 0 };
const cash = { method: 'cash', amountMinor: 100 };
const external = { method: 'external', amountMinor: 100 };
const server = { ...external, captureMode: 'server', paymentIntentId: 'intent', id: uuidv7() };
const error = { code: 'unknown_variant', message: 'Variant is gone' };
type Leg = Omit<Payment, 'id'> & { id?: string };

function draft(legs: Leg[], removed: number, id?: string): Order {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext, id });
  const remaining = legs.reduce((sum, leg) => sum + leg.amountMinor, 0) - removed;
  builder.addLine({ productId: 'keep', name: 'Keep', unitPrice: { amount: remaining, currency: 'EUR' } });
  const line = builder.addLine({ productId: 'gone', name: 'Gone', unitPrice: { amount: removed, currency: 'EUR' } });
  for (const leg of legs) builder.addPayment({ sessionId: 's-1', reopened: true, ...leg });
  builder.removeItem(line);
  return { ...builder.getSnapshot(), reopenedFor: 'unknown_variant' };
}

function assertEnvelope(posOrder: PosOrder) {
  const { payload } = toOrderCreateEnvelope(posOrder, 'dev-1');
  expect(payload.payments.reduce((sum, leg) => sum + leg.amountMinor, 0)).toBe(payload.totalMinor);
  expect(payload.payments.map((leg) => leg.clientPaymentId)).toEqual(posOrder.payments.filter((leg) => leg.amountMinor > 0).map((leg) => leg.id));
  for (const payment of payload.payments) {
    expect(payment.amountMinor).toBeGreaterThan(0);
    expect(Object.keys(payment).filter((key) => !['clientPaymentId', 'method', 'amountMinor', 'tenderedMinor', 'changeMinor', 'reference', 'methodId'].includes(key))).toEqual([]);
    const stored = posOrder.payments.find((leg) => leg.id === payment.clientPaymentId)!;
    expect(payment.amountMinor).toBe(stored.amountMinor);
    if (payment.method === 'cash') expect(payment.tenderedMinor! - payment.changeMinor!).toBe(payment.amountMinor);
  }
  for (const entry of payload.cashRoundings ?? []) expect(payload.payments.some((leg) => leg.clientPaymentId === entry.paymentId)).toBe(true);
  const paidBack = posOrder.payments.reduce((sum, leg) => sum + (leg.paidBackMinor ?? 0), 0);
  if (paidBack > 0) expect(posOrder.refundDueMinor).toBe(paidBack);
  else expect(posOrder).not.toHaveProperty('refundDueMinor');
  expect(posOrder).not.toHaveProperty('reopenedFor');
}

it.each<[string, Leg[], number, number[]]>([
  ['F1', [cash], 30, [30]],
  ['F3', [external], 30, [30]],
  ['F4', [cash, external], 30, [30, 0]],
  ['F5', [cash, external], 130, [100, 30]],
  ['F6', [external, external], 130, [30, 100]],
  ['F9', [cash, server], 30, [30, 0]],
  ['F26', [cash, cash], 130, [30, 100]],
  ['F27', [external, server], 100, [100, 0]],
  ['F29', [cash, external, server], 200, [100, 100, 0]],
])('%s: stores each net leg and sends only the remaining payments (E24)', (_row, legs, removed, cuts) => {
  const order = finalizeOrder(draft(legs, removed));
  expect(order.refundDueMinor).toBe(removed);
  expect(order.payments).toHaveLength(legs.length);
  for (const [index, original] of legs.entries()) {
    const stored = order.payments[index], cut = cuts[index], net = original.amountMinor - cut;
    expect(stored).toMatchObject({ method: original.method, amountMinor: net, sessionId: 's-1' });
    if (cut) expect(stored).toMatchObject({ paidBackMinor: cut, paidBackKind: original.method === 'cash' ? 'cash_returned' : 'terminal_refund_owed' });
    else {
      expect(stored).not.toHaveProperty('paidBackMinor');
      expect(stored).not.toHaveProperty('paidBackKind');
    }
    if (original.method === 'cash') expect(stored).toMatchObject({ tenderedMinor: net, changeMinor: 0 });
    else {
      expect(stored).not.toHaveProperty('tenderedMinor');
      expect(stored).not.toHaveProperty('changeMinor');
    }
    if (original.captureMode === 'server') expect(stored).toMatchObject(server);
  }
  assertEnvelope(order);
});

const tenderedCash = { ...cash, amountMinor: 30, tenderedMinor: 50, changeMinor: 20 };
it.each<[string, Leg[], number, Partial<PosOrder['payments'][number]>[]]>([
  ['F2T', [tenderedCash], 10, [{ amountMinor: 20, tenderedMinor: 50, changeMinor: 30, paidBackMinor: 10 }]],
  ['F2T0', [tenderedCash], 30, [{ amountMinor: 0, tenderedMinor: 50, changeMinor: 50, paidBackMinor: 30 }]],
  ['F2T2', [cash, tenderedCash], 40, [
    { amountMinor: 90, tenderedMinor: 90, changeMinor: 0, paidBackMinor: 10 },
    { amountMinor: 0, tenderedMinor: 50, changeMinor: 50, paidBackMinor: 30 },
  ]],
])('%s: a tendered cash leg cut at pay-back keeps tendered − change = amount', (_row, legs, removed, expected) => {
  const order = finalizeOrder(draft(legs, removed));
  expect(order.payments).toMatchObject(expected.map((leg) => ({ ...leg, method: 'cash', paidBackKind: 'cash_returned' })));
  for (const payment of order.payments) expect(payment.tenderedMinor! - payment.changeMinor!).toBe(payment.amountMinor);
  assertEnvelope(order);
});

it('F2: reopen uses the original cash net, not the original tendered amount', async () => {
  const db = await createRxDatabase<{ pos_orders: RxCollection<PosOrder>; order_drafts: RxCollection; register_sessions: RegisterSessionCollection }>({
    name: `payback${uuidv7().replaceAll('-', '')}`, storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false,
  });
  try {
    const { pos_orders: orders, order_drafts: drafts, register_sessions: sessions } = await db.addCollections({
      pos_orders: posOrderCollection(), order_drafts: { schema: orderDraftSchema }, register_sessions: registerSessionCreator(),
    });
    await sessions.insert({ id: 's-1', register_id: 'register', status: 'open', opened_at_gmt: '2026-12-05T08:00:00Z', counted_float_minor: 0 });
    const original = createOrderBuilder({ currency: 'EUR', taxContext });
    original.addLine({ productId: 'keep', name: 'Keep', unitPrice: { amount: 70, currency: 'EUR' } });
    original.addLine({ productId: 'gone', name: 'Gone', unitPrice: { amount: 30, currency: 'EUR' } });
    original.addPayment({ method: 'cash', amountMinor: 120, sessionId: 's-1' });
    const stored = finalizeOrder(original.getSnapshot());
    expect(stored.payments[0]).toMatchObject({ amountMinor: 100, tenderedMinor: 120, changeMinor: 20 });
    await orders.insert({ ...stored, sessionId: 's-1', syncStatus: 'rejected', error });
    const id = await reopenRefusedOrder(stored.id, { orders, drafts, sessions, taxContext });
    const saved: Order = JSON.parse((await drafts.findOne(id).exec())!.data);
    expect(saved.payments[0]).not.toHaveProperty('tenderedMinor');
    const builder = restoreOrderDraft(saved, { currency: 'EUR', taxContext });
    expect(builder.getSnapshot().payments[0]).toMatchObject({ amountMinor: 100, tenderedMinor: undefined, changeMinor: undefined });
    builder.removeItem(saved.lineItems.find((line) => line.productId === 'gone')!.id);
    const order = finalizeOrder({ ...builder.getSnapshot(), reopenedFor: 'unknown_variant' });
    expect(order.payments[0]).toMatchObject({ amountMinor: 70, paidBackMinor: 30, paidBackKind: 'cash_returned', tenderedMinor: 70, changeMinor: 0 });
    assertEnvelope(order);
  } finally { await db.remove(); }
});

it.each<[string, Leg[], number]>([
  ['P8', [server], 30], ['P8b', [{ ...server, method: 'cash' }], 10], ['P10', [cash, server], 130],
])('%s: finalize refuses pay-back that reaches a server leg', (_row, legs, removed) => {
  expect(() => finalizeOrder(draft(legs, removed))).toThrow('finalize: pay-back refused (server_leg)');
});

it('P33: finalize uses the offered methods instead of the defaults', () => {
  const method = paymentMethodOf('external');
  method.capabilities.refunds.via = 'none';
  expect(() => finalizeOrder(draft([external], 10), { paymentMethods: [method] })).toThrow('finalize: pay-back refused (leg_not_refundable)');
});

it('F40: finalize refuses a rounding on a leg paid back to zero, but re-keys one on a surviving leg', () => {
  const order = draft([cash, cash], 130);
  const rounded = (index: number) => finalizeOrder({ ...order, cashRoundings: [{ paymentId: order.payments[index].id, minor: 1 }],
    totalMinor: order.totalMinor + 1 }, { capabilities: { orderCreate: 1, cashRounding: true } });
  expect(() => rounded(1)).toThrow('finalize: a cash rounding names a leg paid back to 0');
  const stored = rounded(0);
  expect(toOrderCreateEnvelope(stored, 'dev-1').payload.cashRoundings).toEqual([{ paymentId: stored.payments[0].id, minor: 1 }]);
  assertEnvelope(stored);
});

it('E40: the envelope refuses a stored rounding naming an unsent payment', () => {
  const order: PosOrder = { id: 'sale', commandId: 'command', syncStatus: 'pending', createdAt: '2026-12-05T10:00:00Z', updatedAt: '2026-12-05T10:00:00Z',
    currency: 'EUR', pricesIncludeTax: false, lines: [], customer: null, subtotalMinor: 70, discountMinor: 0, taxMinor: 0, totalMinor: 70,
    taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' }, refundDueMinor: 100,
    payments: [{ id: 'cash', method: 'cash', amountMinor: 0, paidBackMinor: 100, paidBackKind: 'cash_returned', tenderedMinor: 0, changeMinor: 0 },
      { id: 'card', method: 'external', amountMinor: 70 }], cashRoundings: [{ paymentId: 'cash', minor: 1 }] };
  expect(() => toOrderCreateEnvelope(order, 'dev-1')).toThrow('order.create: a cash rounding names a payment that is not sent');
});

it.each([undefined, 's-2'])('F41: refuses session %s before minting any id', (sessionId) => {
  const newId = vi.fn(uuidv7);
  expect(() => finalizeOrder(draft([cash, { ...external, sessionId }], 30), { newId })).toThrow('finalize: a pay-back leg is not in one session');
  expect(newId).not.toHaveBeenCalled();
});

it('F41b: refuses a pay-back whose only leg has no session', () => {
  expect(() => finalizeOrder(draft([{ ...cash, sessionId: undefined }], 30))).toThrow('finalize: a pay-back leg is not in one session');
});

it('F44: a second attempt changes only attempt', () => {
  const order = finalizeOrder(draft([cash, external], 130));
  assertEnvelope(order);
  const first = toOrderCreateEnvelope(order, 'dev-1', 1);
  expect(first.attempt).toBe(1);
  expect(toOrderCreateEnvelope(order, 'dev-1', 2)).toStrictEqual({ ...first, attempt: 2 });
});

it('F25: finalizing the successor replaces the refused row in needs attention', () => {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext });
  builder.addLine({ productId: 'keep', name: 'Keep', unitPrice: { amount: 70, currency: 'EUR' } });
  builder.addLine({ productId: 'gone', name: 'Gone', unitPrice: { amount: 30, currency: 'EUR' } });
  builder.addPayment({ ...cash, sessionId: 's-1' });
  const refused: PosOrder = { ...finalizeOrder(builder.getSnapshot()), syncStatus: 'rejected', error, reopenedAt: '2026-12-05T10:00:00Z' };
  const successor = finalizeOrder(draft([cash], 30, refused.id));
  expect(needsAttention([refused])).toContain(refused);
  expect(replacedOrderIds([refused, successor]).has(refused.id)).toBe(true);
  expect(needsAttention([refused, successor])).not.toContain(refused);
  assertEnvelope(successor);
});

it('F0: without the marker, cash still gives change and external cannot cover change', () => {
  const order = finalizeOrder({ ...draft([{ ...cash, reopened: undefined }], 30), reopenedFor: undefined });
  expect(order.payments[0]).toStrictEqual({ id: order.payments[0].id, sessionId: 's-1', method: 'cash', amountMinor: 70, tenderedMinor: 100, changeMinor: 30 });
  assertEnvelope(order);
  expect(() => finalizeOrder({ ...draft([{ ...external, reopened: undefined }], 30), reopenedFor: undefined })).toThrow('finalize: change exceeds cash');
});

it('F0x: an exactly paid marked draft stores the same payments as an unmarked draft', () => {
  const order = draft([cash, external], 0);
  let nextId = 0;
  const newId = () => `id-${++nextId}`;
  const marked = finalizeOrder(order, { newId });
  nextId = 0;
  const unmarked = finalizeOrder({ ...order, reopenedFor: undefined }, { newId });
  expect(marked).not.toHaveProperty('refundDueMinor');
  for (const leg of marked.payments) {
    expect(leg).not.toHaveProperty('paidBackMinor');
    expect(leg).not.toHaveProperty('paidBackKind');
  }
  expect(marked.payments).toStrictEqual(unmarked.payments);
});

it('E0: the envelope sends an ordinary zero-amount cash leg', () => {
  const order = finalizeOrder({ ...draft([{ ...external, reopened: undefined }, { ...cash, amountMinor: 20, reopened: undefined }], 20), reopenedFor: undefined });
  expect(order.payments[1]).not.toHaveProperty('paidBackMinor');
  expect(toOrderCreateEnvelope(order, 'dev-1').payload.payments).toContainEqual(expect.objectContaining({
    clientPaymentId: order.payments[1].id, method: 'cash', amountMinor: 0,
  }));
});

it.each<[string, Leg[], string | null]>([
  ['one session', [cash, external], null],
  ['no session on any payment', [{ ...external, sessionId: undefined }], null],
  ['one payment without a session', [{ ...cash, sessionId: undefined, tenderedMinor: 100, changeMinor: 0 }, external], null],
  ['two sessions', [cash, { ...external, sessionId: 's-2' }], 'finalize: a pay-back leg is not in one session'],
])('a sale of another code pays back with %s', (_name, legs, refusal) => {
  const order = { ...draft(legs, 30), reopenedFor: undefined };
  if (refusal) { expect(() => finalizeOrder(order)).toThrow(refusal); return; }
  const posOrder = finalizeOrder(order);
  expect(posOrder.refundDueMinor).toBe(30);
  expect(posOrder.payments.reduce((sum, leg) => sum + (leg.paidBackMinor ?? 0), 0)).toBe(30);
  assertEnvelope(posOrder);
});

it('never sends new cash given back whole as a payment of 0 beside a pay-back', () => {
  const order = { ...draft([external, { ...cash, amountMinor: 20, reopened: undefined }], 50), reopenedFor: undefined };
  expect(() => finalizeOrder(order)).toThrow('finalize: change exceeds cash');
});
