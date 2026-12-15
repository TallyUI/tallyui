// @vitest-environment node
import { expect, it } from 'vitest';
import type { ServerCapabilities } from '@tallyui/core';
import { commandFingerprint, payloadBoundErrors, payloadShapeErrors, precheckCommand } from '@tallyui/core/server';
import { createOrderBuilder } from '../order/order-builder';
import { CASHIER_CHECK_ID_ORDER_CREATE_VERSION, ORDER_CREATE_MAX_VERSION, toOrderCreateEnvelope, toOrderUpdateEnvelope } from './command';
import { finalizeOrder } from './finalize';
import { posOrderCollection } from './schema';
import type { PosOrder } from './types';

const id = 'chk_019fe2c4';
const both = { virtual: true, downloadable: true } as const;
const supported = { orderCreate: Array.from({ length: 15 }, (_, index) => index + 1), register: [1] };
const envelope = (order: PosOrder, maxVersion: number, customLineFacts?: ServerCapabilities['customLineFacts']) =>
  toOrderCreateEnvelope(order, 'device_golden', 1, { maxVersion, customLineFacts });

// A catalogue line and a custom line, taxed at 19%, paid in cash (and on a terminal for a two-leg sale).
function sale(fact: { virtual?: true; downloadable?: true } = {}, twoLeg = false, checkId?: string) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 190000 } });
  builder.addLine({ productId: 'p', variantId: 'v', name: 'Coffee', unitPrice: { amount: 1000, currency: 'EUR' } });
  builder.addLine({ productId: 'custom:gift', custom: true, name: 'E-gift design', sku: 'GIFT', unitPrice: { amount: 500, currency: 'EUR' }, ...fact });
  const total = builder.getSnapshot().totalMinor;
  if (twoLeg) builder.addPayment({ method: 'external', amountMinor: 1000, reference: 'terminal' });
  builder.addPayment({ method: 'cash', amountMinor: twoLeg ? total - 1000 : total });
  let nextId = 0;
  return finalizeOrder(builder.getSnapshot(), { cashierCheckId: checkId, capabilities: { orderCreate: 15, customLineFacts: both },
    now: new Date('2026-12-03T10:00:00.000Z'), newId: () => `019fe2c4-7800-7000-8000-${String(++nextId).padStart(12, '0')}` });
}

it('V15-1 sends the v14 payload plus the check id and passes server validation', () => {
  const at15 = envelope(sale(both, false, id), 15, both), { cashierCheckId, ...rest } = at15.payload;
  expect(at15.version).toBe(15);
  expect(cashierCheckId).toBe(id);
  expect(rest).toStrictEqual(envelope(sale(both), 14, both).payload);
  expect(precheckCommand(at15, supported)).toBeUndefined();
  expect(payloadShapeErrors(at15.payload)).toEqual([]);
  expect(payloadBoundErrors(at15.payload)).toEqual([]);
  const { properties } = posOrderCollection().schema;
  expect([ORDER_CREATE_MAX_VERSION, CASHIER_CHECK_ID_ORDER_CREATE_VERSION, properties.sentVersion.maximum, properties.downgradedFrom.maximum]).toStrictEqual([15, 15, 15, 15]);
});

it('V15-1b keeps the guest customer null at 15 without custom-line facts', () => {
  const sent = envelope(sale({}, false, id), 15), { cashierCheckId, ...rest } = sent.payload;
  expect(sent).toMatchObject({ version: 15, payload: { customer: null } });
  expect(cashierCheckId).toBe(id);
  expect(rest).toStrictEqual(envelope(sale(), 15).payload);
  expect(precheckCommand(sent, supported)).toBeUndefined();
});

it('V15-2 leaves the bytes unchanged without a check id', () => {
  const sent = envelope(sale(both), 15, both);
  expect(JSON.stringify(sent)).toBe(JSON.stringify(envelope(sale(both), 14, both)));
  expect('cashierCheckId' in sent.payload).toBe(false);
  expect(JSON.stringify(envelope(sale(), 15))).toBe(JSON.stringify(envelope(sale(), 13)));
});

it('V15-3 drops the id at cap 14 without changing the bytes', () => {
  const sent = envelope(sale(both, false, id), 14, both);
  expect('cashierCheckId' in sent.payload).toBe(false);
  expect(JSON.stringify(sent)).toBe(JSON.stringify(envelope(sale(both), 14, both)));
});

it('V15-4 drops the id when the sale has facts the store does not list', () => {
  const sent = envelope(sale(both, false, id), 15);
  expect(sent.version).toBeLessThanOrEqual(13);
  expect('cashierCheckId' in sent.payload).toBe(false);
  expect(JSON.stringify(sent)).toBe(JSON.stringify(envelope(sale(both), 15)));
  expect(envelope(sale({}, false, id), 15).version).toBe(15);
});

it('V15-5 resends the original facts and id after the trait disappears', () => {
  const order = sale(both, false, id), first = envelope(order, 15, both);
  expect(envelope({ ...order, sentVersion: 15 }, 15)).toStrictEqual(first);
});

it('V15-6 wraps the id only at createVersion 15 on a reopened sale', () => {
  const reopened = { ...sale(both, false, id), storeOrderId: '4711', baseRevision: 'sha256:e9770195141c0459c5c766e9094d71e66766563f967c134c3a5449243749e298' };
  const sent = toOrderUpdateEnvelope(reopened, 'device_golden', 1, { maxVersion: 15, customLineFacts: both });
  expect(sent.payload).toMatchObject({ createVersion: 15, cashierCheckId: id });
  expect(precheckCommand(sent, { ...supported, orderUpdate: [1] })).toBeUndefined();
  const sent14 = toOrderUpdateEnvelope(reopened, 'device_golden', 1, { maxVersion: 14, customLineFacts: both });
  const supported14 = { ...supported, orderCreate: supported.orderCreate.slice(0, 14), orderUpdate: [1] };
  expect(sent14.payload.createVersion).toBe(14);
  expect('cashierCheckId' in sent14.payload).toBe(false);
  expect(precheckCommand(sent14, supported14)).toBeUndefined();
  expect(precheckCommand({ ...sent14, payload: { ...sent14.payload, cashierCheckId: id } }, supported14)?.error?.message).toContain('cashierCheckId');
});

it('V15-7 downgrades to v14 bytes and keeps the lower fingerprint on resend', () => {
  const order = { ...sale(both, false, id), sentVersion: 15 as const };
  const down = toOrderCreateEnvelope(order, 'device_golden', 1, { maxVersion: 14, customLineFacts: both });
  expect(down.version).toBe(14);
  expect('cashierCheckId' in down.payload).toBe(false);
  expect(JSON.stringify(down)).toBe(JSON.stringify(envelope(sale(both), 14, both)));
  const again = toOrderCreateEnvelope({ ...order, sentVersion: down.version, downgradedFrom: 15 }, 'device_golden', 2, { customLineFacts: both });
  expect(commandFingerprint(again)).toBe(commandFingerprint(down));
  expect(again.version).toBe(down.version);
  expect('cashierCheckId' in again.payload).toBe(false);
});

it('V15-8 keeps both payment legs and all figures byte-equal to v14', () => {
  const order = sale(both, true, id), at15 = envelope(order, 15, both).payload, at14 = envelope(order, 14, both).payload;
  expect(order.payments.map(payment => payment.method)).toStrictEqual(['external', 'cash']);
  for (const field of ['payments', 'totalMinor', 'taxMinor', 'subtotalMinor'] as const) {
    expect(JSON.stringify(at15[field])).toBe(JSON.stringify(at14[field]));
  }
});
