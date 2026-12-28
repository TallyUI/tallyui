import { expect, it } from 'vitest';
import type { OrderCreateEnvelope } from '@tallyui/core';
import { toWooOrderPayload } from './transport';

const uuid = (n: number) => `019965af-0000-7000-8000-00000000000${n}`;
const createdAt = '2026-12-21T10:00:00.000Z';
const envelope: OrderCreateEnvelope = {
  id: uuid(1), type: 'order.create', version: 1, createdAt, deviceId: uuid(2), attempt: 1,
  payload: { clientOrderId: uuid(3), createdAt, currency: 'EUR', pricesIncludeTax: false,
    subtotalMinor: 300, taxMinor: 0, totalMinor: 300, payments: [],
    lines: [{ clientLineId: uuid(4), variantId: '80', quantity: 1, unitPriceMinor: 300 }] },
};

it('the push form carries no money', () => {
  const local = { lines: [{ id: uuid(4) }] };
  const options = { ledger: true, forPush: true };
  const result = toWooOrderPayload(envelope, local, options);
  expect(result).toMatchObject({ payload: { status: 'pending', currency: 'EUR' } });
  expect(result).not.toHaveProperty('money');
  const error = { code: 'invalid_payload', message: 'The push form is a ledger order with no payments.' };
  const payments = [{ clientPaymentId: uuid(5), method: 'cash' as const, amountMinor: 300 }];
  expect(toWooOrderPayload({ ...envelope, payload: { ...envelope.payload, payments } }, local, options)).toEqual({ error });
  expect(toWooOrderPayload(envelope, local, { forPush: true })).toEqual({ error });
  expect(toWooOrderPayload(envelope, local, { ledger: true })).toEqual({ error: { code: 'invalid_payload', message: 'WooCommerce orders take one payment.' } });
  expect(toWooOrderPayload(envelope, local)).toEqual({ error: { code: 'invalid_payload', message: 'WooCommerce orders take one payment.' } });
});

it('Z9: the push form of a sale of 0 is pending and carries no money', () => {
  const free = { ...envelope, payload: { ...envelope.payload, subtotalMinor: 0, totalMinor: 0, lines: [{ ...envelope.payload.lines[0], unitPriceMinor: 0 }] } };
  expect(toWooOrderPayload(free, undefined, { ledger: true, forPush: true })).toStrictEqual({ payload: { status: 'pending', currency: 'EUR',
    line_items: [{ product_id: 80, quantity: 1, subtotal: '0.00', total: '0.00' }], meta_data: [{ key: '_woocommerce_pos_uuid', value: uuid(3) }] } });
});
