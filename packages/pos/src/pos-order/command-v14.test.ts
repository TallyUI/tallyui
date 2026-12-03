// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import { expect, it } from 'vitest';
import type { ServerCapabilities } from '@tallyui/core';
import { payloadBoundErrors, payloadShapeErrors, precheckCommand } from '@tallyui/core/server';
import { createOrderBuilder } from '../order/order-builder';
import { CUSTOM_LINE_FACTS_ORDER_CREATE_VERSION, ORDER_CREATE_MAX_VERSION, toOrderCreateEnvelope, toOrderUpdateEnvelope } from './command';
import { finalizeOrder } from './finalize';
import type { PosOrder } from './types';

const fixture = (version: number) => fileURLToPath(new URL(`./__fixtures__/order-create-v${version}.json`, import.meta.url));
const both = { virtual: true, downloadable: true } as const;
const supported = { orderCreate: Array.from({ length: 14 }, (_, i) => i + 1), register: [1] };
const envelope = (order: PosOrder, maxVersion: number, customLineFacts?: ServerCapabilities['customLineFacts']) =>
  toOrderCreateEnvelope(order, 'device_golden', 1, { maxVersion, customLineFacts });
const facts = (json: unknown) => /"(virtual|downloadable)"/.test(JSON.stringify(json));

// A catalogue line and a custom line, taxed at 19%, paid in cash (and on a terminal for a two-leg sale).
function sale(fact: { virtual?: true; downloadable?: true } = {}, twoLeg = false) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 190000 } });
  builder.addLine({ productId: 'p', variantId: 'v', name: 'Coffee', unitPrice: { amount: 1000, currency: 'EUR' } });
  builder.addLine({ productId: 'custom:gift', custom: true, name: 'E-gift design', sku: 'GIFT', unitPrice: { amount: 500, currency: 'EUR' }, ...fact });
  const total = builder.getSnapshot().totalMinor;
  if (twoLeg) builder.addPayment({ method: 'external', amountMinor: 1000, reference: 'terminal' });
  builder.addPayment({ method: 'cash', amountMinor: twoLeg ? total - 1000 : total });
  let nextId = 0;
  return finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 14, customLineFacts: both },
    now: new Date('2026-12-03T10:00:00.000Z'), newId: () => `019fe2c4-7800-7000-8000-${String(++nextId).padStart(12, '0')}` });
}

it('V14-1 sends the golden order.create 14 bytes with both facts after taxStatus, and passes the server checks', () => {
  const order = sale(both);
  expect(order.lines[1].custom).toStrictEqual({ name: 'E-gift design', sku: 'GIFT', taxStatus: 'taxable', ...both });
  const sent = envelope(order, 14, both);
  expect(sent.version).toBe(14);
  expect(Object.keys(sent.payload.lines[1].custom!)).toStrictEqual(['name', 'sku', 'taxStatus', 'virtual', 'downloadable']);
  expect(JSON.stringify(sent, null, 2) + '\n').toBe(readFileSync(fixture(14), 'utf8'));
  expect(precheckCommand(sent, supported)).toBeUndefined();
  expect(payloadShapeErrors(sent.payload)).toEqual([]);
  expect(payloadBoundErrors(sent.payload)).toEqual([]);
  expect([ORDER_CREATE_MAX_VERSION, CUSTOM_LINE_FACTS_ORDER_CREATE_VERSION]).toStrictEqual([14, 14]);
});

it('V14-2 at cap 13 sends 13 or lower with no fact, byte for byte the sale without facts', () => {
  const sent = envelope(sale(both), 13, both);
  expect(sent.version).toBeLessThanOrEqual(13);
  expect(facts(sent)).toBe(false);
  expect(sent).toStrictEqual(envelope(sale(), 13, both));
});

it('V14-3 at cap 14 without the trait sends 13 or lower with no fact', () => {
  const sent = envelope(sale(both), 14);
  expect(sent.version).toBeLessThanOrEqual(13);
  expect(facts(sent)).toBe(false);
  expect(sent).toStrictEqual(envelope(sale(), 14));
});

it('V14-4 is all or nothing: a trait listing virtual only sends neither fact of a line with both', () => {
  const sent = envelope(sale(both), 14, { virtual: true });
  expect(sent.version).toBeLessThanOrEqual(13);
  expect(facts(sent)).toBe(false);
  expect(envelope(sale({ virtual: true }), 14, { virtual: true }).version).toBe(14);
});

it('V14-5 sends a sale without facts byte for byte the same at caps 13 and 14', () => {
  const order = sale();
  expect(JSON.stringify(envelope(order, 14, both))).toBe(JSON.stringify(envelope(order, 13, both)));
});

it('V14-6 keeps a two-leg sale\'s payments and figures byte-equal at 13 and 14', () => {
  const order = sale(both, true), at13 = envelope(order, 13, both).payload, at14 = envelope(order, 14, both).payload;
  expect(order.payments.map((payment) => payment.method)).toStrictEqual(['external', 'cash']);
  for (const field of ['payments', 'totalMinor', 'taxMinor', 'subtotalMinor'] as const) {
    expect(JSON.stringify(at14[field])).toBe(JSON.stringify(at13[field]));
  }
});

it('V14-7 resends an order sent at 14 with the same bytes when the trait is gone', () => {
  const order = sale(both), first = envelope(order, 14, both);
  expect(envelope({ ...order, sentVersion: 14 }, 14)).toStrictEqual(first);
});

it('V14-8 the v3 and v6–v13 goldens carry no fact (each byte check runs in its own command test)', () => {
  for (const version of [3, 6, 7, 8, 9, 10, 11, 12, 13]) {
    const golden = JSON.parse(readFileSync(fixture(version), 'utf8'));
    expect(golden.version).toBe(version);
    expect(facts(golden)).toBe(false);
  }
});

it('V14-9 sends a reopened sale\'s facts in its order.update at createVersion 14 (d8)', () => {
  const order = sale(both);
  const reopened: PosOrder = { ...order, storeOrderId: '4711',
    baseRevision: 'sha256:e9770195141c0459c5c766e9094d71e66766563f967c134c3a5449243749e298' };
  const sent = toOrderUpdateEnvelope(reopened, 'device_golden', 1, { maxVersion: 14, customLineFacts: both });
  expect(sent.payload.createVersion).toBe(14);
  expect(sent.payload.lines[1].custom).toStrictEqual({ name: 'E-gift design', sku: 'GIFT', taxStatus: 'taxable', ...both });
  expect(precheckCommand(sent, { ...supported, orderUpdate: [1] })).toBeUndefined();
  const without = toOrderUpdateEnvelope(reopened, 'device_golden', 1, { maxVersion: 14 });
  expect(without.payload.createVersion).toBeLessThanOrEqual(13);
  expect(facts(without)).toBe(false);
});
