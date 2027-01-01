import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConnectorUnauthorizedError, CustomerServiceError, ORDER_SORT_KEYS, UnsupportedOrderFilterError, type ListOrdersQuery } from '@tallyui/core';
import { createWooOrders, toWooStoreOrder, WOO_ORDER_SORTS } from './orders';
import { createWooCommerceConnector } from './index';
// Order 136 recorded from WCPOS 1.10.20's push response; order 137 derived from it by hand.
import list from './__tests__/fixtures/orders-1.10.20/list.json';

const context = {
  connectorId: 'woocommerce', baseUrl: 'https://woo.test/wp-json/wcpos/v2',
  headers: { Authorization: 'Bearer woo-token' }, signal: new AbortController().signal,
};
const orders = createWooOrders();
const request = { method: 'GET', headers: context.headers, signal: context.signal };

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('WooCommerce orders', () => {
  it('A1 carries the recorded VAT exemption', () => {
    expect(toWooStoreOrder({ ...list[0], meta_data: [{ key: 'is_vat_exempt', value: 'yes' }] }).taxExempt).toBe(true);
  });

  it.each(['no', '', true, 1, undefined])('A2 omits the exemption for %j', value => {
    const meta_data = value === undefined ? [] : [{ key: 'is_vat_exempt', value }];
    expect('taxExempt' in toWooStoreOrder({ ...list[0], meta_data })).toBe(false);
  });

  it('maps the recorded WCPOS order', () => {
    const order = toWooStoreOrder(list[0]);
    expect(order).toMatchObject({
      id: '136', reference: '136', clientOrderId: '3f7fa644-9d6d-40d5-800f-3eb18eea2203', status: 'completed',
      placedAt: '2026-10-06T04:54:03.000Z', currency: 'USD', pricesIncludeTax: false,
      totalMinor: 3291, taxMinor: 116, discountMinor: 0, discountTaxMinor: 0,
      fees: [], shipping: [], coupons: [],
      payments: [{ method: 'pos_cash', title: 'Cash', kind: 'cash', amountMinor: 3291 }], refunds: [], needsPayment: false,
      createdVia: 'woocommerce-pos', cashierId: '2', paidAt: '2026-10-06T04:54:03.000Z',
    });
    expect(order).not.toHaveProperty('storeId');
    expect(order).not.toHaveProperty('registerId');
    expect(order.customer).toBeNull();
    expect(order.lines).toHaveLength(4);
    expect(order.lines[0]).toStrictEqual({
      id: '20', clientLineId: '0d652d8c-ce3b-40c4-b1cf-a747261b5eb8', productId: '80', variantId: '80', name: 'Espresso',
      sku: 'COF-ESP', quantity: 3, subtotalMinor: 900, subtotalTaxMinor: 97, totalMinor: 900, taxMinor: 97,
    });
    expect(order.lines.map((line) => line.id)).toStrictEqual(['20', '21', '22', '23']);
    expect(order.taxLines[0]).toStrictEqual({ label: 'CA State', code: 'US-CA-CA STATE-1', ratePpm: 72500, amountMinor: 65 });
    expect(order.taxLines.map((tax) => tax.ratePpm)).toStrictEqual([72500, 13750, 20000, 55000, 0]);
  });

  it('maps customer, coupon, negative fee, shipping, card payment and refunds', () => {
    const order = toWooStoreOrder(list[1]);
    expect(order).toMatchObject({
      id: '137', reference: '137', clientOrderId: '00000000-0000-4000-8000-000000000137',
      customer: { id: '5', name: 'Ada Lovelace', email: 'ada@example.com' },
      coupons: [{ code: 'save5', discountMinor: 500, discountTaxMinor: 0 }],
      fees: [{ name: 'Loyalty', totalMinor: -100, taxMinor: 0 }],
      shipping: [{ name: 'Delivery', totalMinor: 400, taxMinor: 0 }],
      payments: [{ method: 'pos_card', title: 'Card', kind: 'external', amountMinor: 3291 }],
      refunds: [{ id: '140', amountMinor: 350, reason: 'Damaged' }],
    });
    expect(order.fees).toStrictEqual([{ id: '31', name: 'Loyalty', totalMinor: -100, taxMinor: 0, taxStatus: 'none' }]);
    expect(order.shipping).toStrictEqual([{ id: '32', name: 'Delivery', totalMinor: 400, taxMinor: 0, methodId: 'flat_rate' }]);
    expect(order.payments[0]).not.toHaveProperty('id');
    expect(order.lines[0]!.clientLineId).toBe('00000000-0000-4000-8000-000000001370');
  });

  const vat = { type: 'eu_vat', value: 'DE123456789', country: 'DE' };
  const guest = { ...list[1], customer_id: 0, billing: {} };

  it('OT1 reads the tax IDs the store keeps on the order', () => {
    const tax_ids = [vat, { type: 'other', value: '99', label: 'Club' }];
    expect(toWooStoreOrder({ ...list[1], tax_ids }).customer)
      .toStrictEqual({ id: '5', name: 'Ada Lovelace', email: 'ada@example.com', taxIds: tax_ids });
  });

  it('OT2 reads the tax IDs of a guest order without a name', () => {
    expect(toWooStoreOrder({ ...guest, tax_ids: [vat] }).customer).toStrictEqual({ taxIds: [vat] });
  });

  it.each([
    ['absent', undefined], ['empty', []], ['no list', 'DE123456789'], ['without a usable entry', [{ type: 'eu_vat', value: ' ' }, null]],
  ])('OT3 gives no tax IDs when the list is %s', (_name, tax_ids) => {
    expect(toWooStoreOrder({ ...list[1], tax_ids }).customer).not.toHaveProperty('taxIds');
    expect(toWooStoreOrder({ ...guest, tax_ids }).customer).toBeNull();
  });

  it('OT4 leaves out only the entry that cannot be used', () => {
    expect(toWooStoreOrder({ ...list[1], tax_ids: [{ type: 'eu_vat' }, vat] }).customer?.taxIds).toStrictEqual([vat]);
  });

  it('OT5 reads the listed tax IDs only, not the numbers in the order meta', () => {
    const meta_data = [
      { key: '_wcpos_tax_ids_owned_keys', value: ['_billing_vat_number'] }, { key: '_billing_vat_number', value: 'FR12345678901' },
    ];
    expect(toWooStoreOrder({ ...list[1], meta_data, tax_ids: [vat] }).customer?.taxIds).toStrictEqual([vat]);
  });

  const leg = (id: string, method_id: string, amount: string, more: object = {}) =>
    ({ id, method_id, amount, currency: 'USD', status: 'captured', ...more });
  const paid = (payment_method: string, payment_method_title: string, ...payments: object[]) => toWooStoreOrder({
    ...list[0], payment_method, payment_method_title, meta_data: [{ key: '_wcpos_payments', value: { schema: 1, payments } }],
  }).payments;
  const cash = leg('a1', 'pos_cash', '10.00');
  const toCard = [leg('m1', 'pos_cash', '-10.00', { reverses: 'a1' }), leg('p1', 'pos_card', '10.00', { corrects: 'a1' })];

  it('CP1 lists only the payment that stands after its method was corrected', () => {
    expect(paid('pos_card', 'Card', { ...cash, corrected_by: 'p1' }, ...toCard))
      .toStrictEqual([{ id: 'p1', method: 'pos_card', title: 'Card', kind: 'external', amountMinor: 1000 }]);
  });

  it('CP2 lists one payment after two corrections', () => {
    expect(paid('cheque', 'Cheque', cash, ...toCard,
      leg('m2', 'pos_card', '-10.00', { reverses: 'p1' }), leg('p2', 'cheque', '10.00', { corrects: 'p1' })))
      .toStrictEqual([{ id: 'p2', method: 'cheque', title: 'Cheque', amountMinor: 1000 }]);
  });

  it('CP3 changes only the corrected part of a split payment', () => {
    expect(paid('cheque', 'Cheque', leg('a1', 'pos_cash', '4.00'), leg('b1', 'pos_card', '6.00'),
      leg('m1', 'pos_cash', '-4.00', { reverses: 'a1' }), leg('p1', 'cheque', '4.00', { corrects: 'a1' })))
      .toStrictEqual([
        { id: 'b1', method: 'pos_card', kind: 'external', amountMinor: 600 }, { id: 'p1', method: 'cheque', amountMinor: 400 },
      ]);
  });

  it('CP4 finds the corrected payment when the letter case of the ids differs', () => {
    expect(paid('pos_card', 'Card', { ...cash, id: 'A1b' }, { ...toCard[0], reverses: 'a1B' }, toCard[1]).map(({ id }) => id)).toStrictEqual(['p1']);
  });

  it('CP5 keeps the payment when the row that names it is not captured', () => {
    expect(paid('pos_cash', 'Cash', cash, { ...toCard[0], status: 'voided' }))
      .toStrictEqual([{ id: 'a1', method: 'pos_cash', title: 'Cash', kind: 'cash', amountMinor: 1000 }]);
  });

  it.each([['null', null], ['empty', '']])('CP6 keeps every payment when reverses is %s', (_name, reverses) => {
    expect(paid('pos_cash', 'Cash', { ...cash, reverses }, leg('b1', 'pos_cash', '5.00', { reverses })).map(({ id }) => id)).toStrictEqual(['a1', 'b1']);
  });

  it('CP7 lists no payment, not the whole total, when the new payment is missing', () => {
    expect(list[0].date_paid_gmt).toBeTruthy();
    expect(paid('pos_cash', 'Cash', cash, toCard[0])).toStrictEqual([]);
  });

  it('leaves out unset keys and maps a variation, an unknown method and missing arrays', () => {
    const order = toWooStoreOrder({
      id: 9, status: 'processing', currency: 'USD', date_created_gmt: '2026-10-06T04:54:03+00:00', customer_id: 0,
      billing: { first_name: '', last_name: '', email: 'guest@example.com' },
      line_items: [{ id: 1, name: 'Shirt', product_id: 5, variation_id: 7, quantity: 1, sku: '',
        subtotal: '1.00', subtotal_tax: '0.00', total: '1.00', total_tax: '0.00', meta_data: [] }],
      tax_lines: [{ label: 'Tax', rate_code: '', rate_percent: 'x', tax_total: '0.10', shipping_tax_total: '0.05' }],
      discount_total: '0', discount_tax: '0', total_tax: '0.15', total: '1.15',
      payment_method: 'bacs', payment_method_title: '',
      date_paid_gmt: '2026-10-06T04:54:03',
    });
    expect(order.reference).toBe('9');
    expect(order).not.toHaveProperty('clientOrderId');
    expect(order.customer).toStrictEqual({ email: 'guest@example.com' });
    expect(order.lines[0]).toStrictEqual({
      id: '1', productId: '5', variantId: '7', name: 'Shirt', quantity: 1,
      subtotalMinor: 100, subtotalTaxMinor: 0, totalMinor: 100, taxMinor: 0,
    });
    expect(order.taxLines).toStrictEqual([{ label: 'Tax', ratePpm: 0, amountMinor: 15 }]);
    expect(order.payments).toStrictEqual([{ method: 'bacs', amountMinor: 115 }]);
    expect(order).toMatchObject({ fees: [], shipping: [], coupons: [], refunds: [] });
  });

  describe('the addresses of an order (WOO-ORDER-ADDRESSES-READ)', () => {
    const { billing: _billing, shipping: _shipping, ...bare } = list[0]!;
    const blank = {
      first_name: '', last_name: '', company: '', address_1: '', address_2: '', city: '', state: '', postcode: '', country: '', phone: '',
    };

    it('A1 reads every part of both addresses', () => {
      const order = toWooStoreOrder({
        ...bare,
        billing: {
          first_name: 'Ann', last_name: 'Bell', company: 'Bell Ltd', address_1: '1 High St', address_2: 'Flat 2', city: 'Leeds',
          state: 'WYK', postcode: 'LS1 1AA', country: 'GB', email: 'ann@example.com', phone: '0113 1',
        },
        shipping: {
          first_name: 'Sam', last_name: 'Lee', company: 'Lee Ltd', address_1: '9 Low Rd', address_2: 'Unit 4', city: 'York',
          state: 'NYK', postcode: 'YO1 2BB', country: 'IE', phone: '01904 2',
        },
      });
      expect(order.billingAddress).toStrictEqual({
        firstName: 'Ann', lastName: 'Bell', company: 'Bell Ltd', address1: '1 High St', address2: 'Flat 2', city: 'Leeds',
        state: 'WYK', postcode: 'LS1 1AA', country: 'GB', email: 'ann@example.com', phone: '0113 1',
      });
      expect(order.shippingAddress).toStrictEqual({
        firstName: 'Sam', lastName: 'Lee', company: 'Lee Ltd', address1: '9 Low Rd', address2: 'Unit 4', city: 'York',
        state: 'NYK', postcode: 'YO1 2BB', country: 'IE', phone: '01904 2',
      });
    });

    it('A2 leaves out an address whose every part is empty', () => {
      const order = toWooStoreOrder({ ...bare, billing: { ...blank, email: '' }, shipping: blank });
      expect(order).not.toHaveProperty('billingAddress');
      expect(order).not.toHaveProperty('shippingAddress');
    });

    it('A3 keeps a billing address that has only an email', () => {
      const order = toWooStoreOrder({ ...bare, billing: { first_name: '', last_name: '', email: 'guest@example.com' } });
      expect(order.billingAddress).toStrictEqual({ email: 'guest@example.com' });
      expect(order).not.toHaveProperty('shippingAddress');
      expect(order.customer).toStrictEqual({ email: 'guest@example.com' });
    });

    it('A4 reads a billing or shipping that is not a row as none', () => {
      const order = toWooStoreOrder({ ...bare, customer_id: 0, billing: null, shipping: [] });
      expect(order).not.toHaveProperty('billingAddress');
      expect(order).not.toHaveProperty('shippingAddress');
      expect(order.customer).toBeNull();
    });

    it('A5 leaves an email out of the shipping address', () => {
      const order = toWooStoreOrder({ ...bare, shipping: { ...blank, city: 'York', email: 'sam@example.com' } });
      expect(order.shippingAddress).toStrictEqual({ city: 'York' });
    });
  });

  it('reports no payments for an unpaid order', () => {
    const raw = {
      id: 9, status: 'pending', currency: 'USD', date_created_gmt: '2026-10-06T04:54:03',
      discount_total: '0', discount_tax: '0', total_tax: '0', total: '15.10', payment_method: 'cod',
    };
    expect(toWooStoreOrder(raw).payments).toStrictEqual([]);
    expect(toWooStoreOrder({ ...raw, date_paid: null, date_paid_gmt: '' }).payments).toStrictEqual([]);
    expect(toWooStoreOrder(raw)).not.toHaveProperty('paidAt');
    expect(toWooStoreOrder({ ...raw, date_paid: null, date_paid_gmt: '' })).not.toHaveProperty('paidAt');
  });

  it('reads date_paid_gmt as a UTC instant only when it parses', () => {
    const raw = {
      id: 9, status: 'completed', currency: 'USD', date_created_gmt: '2026-10-06T04:54:03',
      discount_total: '0', discount_tax: '0', total_tax: '0', total: '15.10', payment_method: 'pos_cash',
    };
    expect(toWooStoreOrder({ ...raw, date_paid_gmt: '2026-10-06T04:54:03' }).paidAt).toBe('2026-10-06T04:54:03.000Z');
    expect(toWooStoreOrder({ ...raw, date_paid_gmt: '2026-10-06T06:54:03+02:00' }).paidAt).toBe('2026-10-06T04:54:03.000Z');
    for (const paid of [{ date_paid_gmt: 'not a date' }, { date_paid_gmt: null }, { date_paid_gmt: 7 }, { date_paid: '2026-10-06T04:54:03' }]) {
      expect(() => toWooStoreOrder({ ...raw, ...paid })).not.toThrow();
      expect(toWooStoreOrder({ ...raw, ...paid })).not.toHaveProperty('paidAt');
    }
  });

  it('F1 reads the note, the last change and the completion date', () => {
    expect(toWooStoreOrder({
      ...list[0], customer_note: 'Ring twice', date_modified_gmt: '2026-10-08T01:02:03', date_completed_gmt: '2026-10-07T04:05:06',
    })).toMatchObject({ customerNote: 'Ring twice', modifiedAt: '2026-10-08T01:02:03.000Z', completedAt: '2026-10-07T04:05:06.000Z' });
  });

  describe.each([['date_modified_gmt', 'modifiedAt'], ['date_completed_gmt', 'completedAt']] as const)('%s', (field, key) => {
    it.each([null, '', 'not a date'])('F2 is left out for %j and the order is still read', (value) => {
      const order = toWooStoreOrder({ ...list[0], [field]: value });
      expect(order.id).toBe('136');
      expect(order).not.toHaveProperty(key);
    });

    it.each(['2026-10-06T04:54:03Z', '2026-10-06T06:54:03+02:00'])('F5 reads %s as its UTC instant', (value) => {
      expect(toWooStoreOrder({ ...list[0], [field]: value })[key]).toBe('2026-10-06T04:54:03.000Z');
    });
  });

  it.each([null, '', undefined, 7])('F3 leaves out the note for %j', (customer_note) => {
    const { customer_note: _omitted, ...withoutNote } = list[0]!;
    const raw = customer_note === undefined ? withoutNote : { ...withoutNote, customer_note };
    expect(toWooStoreOrder(raw)).not.toHaveProperty('customerNote');
  });

  it.each(['  Leave at the door\nRing twice \n', '   '])('F4 keeps the note %j as the store holds it', (customer_note) => {
    expect(toWooStoreOrder({ ...list[0], customer_note }).customerNote).toBe(customer_note);
  });

  it('reads needs_payment only when it is a boolean', () => {
    const raw = {
      id: 9, status: 'pending', currency: 'USD', date_created_gmt: '2026-10-06T04:54:03',
      discount_total: '0', discount_tax: '0', total_tax: '0', total: '15.10', payment_method: 'cod',
    };
    expect(toWooStoreOrder({ ...raw, needs_payment: true }).needsPayment).toBe(true);
    expect(toWooStoreOrder({ ...raw, needs_payment: false }).needsPayment).toBe(false);
    for (const needsPayment of [{}, { needs_payment: 'yes' }, { needs_payment: 1 }, { needs_payment: null }]) {
      expect(toWooStoreOrder({ ...raw, ...needsPayment })).not.toHaveProperty('needsPayment');
    }
  });

  it('reads created_via only when it is a non-empty string', () => {
    const raw = {
      id: 9, status: 'pending', currency: 'USD', date_created_gmt: '2026-10-06T04:54:03',
      discount_total: '0', discount_tax: '0', total_tax: '0', total: '15.10', payment_method: 'cod',
    };
    expect(toWooStoreOrder({ ...raw, created_via: 'checkout' }).createdVia).toBe('checkout');
    for (const createdVia of [{}, { created_via: '' }, { created_via: null }, { created_via: 7 }]) {
      expect(toWooStoreOrder({ ...raw, ...createdVia })).not.toHaveProperty('createdVia');
    }
  });

  it('reads cashier, store and register from order meta', () => {
    const raw = {
      id: 9, status: 'pending', currency: 'USD', date_created_gmt: '2026-10-06T04:54:03',
      discount_total: '0', discount_tax: '0', total_tax: '0', total: '15.10', payment_method: 'cod',
    };
    const meta = (key: string, value: unknown) => ({ ...raw, meta_data: [{ key, value }] });
    expect(toWooStoreOrder({ ...raw, meta_data: [
      { key: '_pos_user', value: '7' }, { key: '_pos_store', value: '3' }, { key: '_wcpos_register', value: 'reg-a1' },
    ] })).toMatchObject({ cashierId: '7', storeId: '3', registerId: 'reg-a1' });
    for (const value of ['0', '', 'abc', 3]) expect(toWooStoreOrder(meta('_pos_store', value))).not.toHaveProperty('storeId');
    expect(toWooStoreOrder(meta('_pos_user', '0'))).not.toHaveProperty('cashierId');
    expect(toWooStoreOrder(meta('_wcpos_register', ''))).not.toHaveProperty('registerId');
    const bare = toWooStoreOrder(raw);
    for (const field of ['cashierId', 'storeId', 'registerId']) expect(bare).not.toHaveProperty(field);
  });

  it('reports the captured rows of a payment ledger in order', () => {
    const order = toWooStoreOrder({
      id: 9, status: 'processing', currency: 'USD', date_created_gmt: '2026-10-06T04:54:03',
      discount_total: '0', discount_tax: '0', total_tax: '0', total: '15.10',
      payment_method: 'pos_card', payment_method_title: 'Cash + Card', date_paid_gmt: '2026-10-06T04:54:03',
      meta_data: [{ key: '_wcpos_payments', value: { schema: 1, payments: [
        { id: '1', method_id: 'pos_cash', amount: '5.00', currency: 'USD', status: 'captured' },
        { id: '2', method_id: 'pos_card', amount: '7.10', currency: 'USD', status: 'captured' },
        { id: '3', method_id: 'pos_card', amount: '3.00', currency: 'USD', status: 'authorized' },
        { id: '4', method_id: 'pos_cash', amount: '1.00', currency: 'USD', status: 'voided' },
        { id: '5', method_id: 'stripe', amount: '2.00', currency: 'USD', status: 'failed' },
      ] } }],
    });
    expect(order.payments).toStrictEqual([
      { id: '1', method: 'pos_cash', kind: 'cash', amountMinor: 500 },
      { id: '2', method: 'pos_card', kind: 'external', amountMinor: 710 },
    ]);
  });

  it('falls back to the paid rule for a ledger with no captured row', () => {
    const raw = {
      id: 9, status: 'processing', currency: 'USD', date_created_gmt: '2026-10-06T04:54:03',
      discount_total: '0', discount_tax: '0', total_tax: '0', total: '15.10',
      payment_method: 'pos_card', payment_method_title: 'Card', date_paid_gmt: '2026-10-06T04:54:03',
      meta_data: [{ key: '_wcpos_payments', value: { schema: 1, payments: [
        { id: '1', method_id: 'pos_card', amount: '15.10', currency: 'USD', status: 'pending' },
      ] } }],
    };
    expect(toWooStoreOrder(raw).payments).toStrictEqual([{ method: 'pos_card', title: 'Card', kind: 'external', amountMinor: 1510 }]);
    expect(toWooStoreOrder({ ...raw, date_paid_gmt: undefined }).payments).toStrictEqual([]);
  });

  it('gives the title to ledger rows that all share the order method', () => {
    const order = toWooStoreOrder({
      id: 9, status: 'processing', currency: 'USD', date_created_gmt: '2026-10-06T04:54:03',
      discount_total: '0', discount_tax: '0', total_tax: '0', total: '10.00',
      payment_method: 'pos_card', payment_method_title: 'Card',
      meta_data: [{ key: '_wcpos_payments', value: { schema: 1, payments: [
        { method_id: 'pos_card', amount: '4.00', currency: 'USD', status: 'captured' },
        { method_id: 'pos_card', amount: '6.00', currency: 'USD', status: 'captured' },
      ] } }],
    });
    expect(order.payments).toStrictEqual([
      { method: 'pos_card', title: 'Card', kind: 'external', amountMinor: 400 },
      { method: 'pos_card', title: 'Card', kind: 'external', amountMinor: 600 },
    ]);
  });

  it('Cod title T1 reads a captured cod ledger row as cash', () => {
    const order = toWooStoreOrder({
      id: 9, status: 'processing', currency: 'USD', date_created_gmt: '2026-10-06T04:54:03',
      discount_total: '0', discount_tax: '0', total_tax: '0', total: '10.00',
      payment_method: 'cod', payment_method_title: 'Cash on delivery',
      meta_data: [{ key: '_wcpos_payments', value: { schema: 1, payments: [
        { method_id: 'cod', amount: '10.00', currency: 'USD', status: 'captured' },
      ] } }],
    });
    expect(order.payments).toStrictEqual([{ method: 'cod', title: 'Cash on delivery', printTitle: true, kind: 'cash', amountMinor: 1000 }]);
  });

  it.each([
    ['T2', 'cod', 'Cash on delivery', { method: 'cod', title: 'Cash on delivery', printTitle: true, kind: 'cash' }],
    ['T3', 'cod', '', { method: 'cod', kind: 'cash' }],
    ['T4', 'pos_cash', 'Cash', { method: 'pos_cash', title: 'Cash', kind: 'cash' }],
    ['T5', 'pos_card', 'Card', { method: 'pos_card', title: 'Card', kind: 'external' }],
    ['T6', 'bacs', 'Direct bank transfer', { method: 'bacs', title: 'Direct bank transfer' }],
  ])('Cod title %s reads a paid order without a ledger', (_, payment_method, payment_method_title, expected) => {
    const order = toWooStoreOrder({ ...list[0], payment_method, payment_method_title, meta_data: [] });
    expect(order.payments).toStrictEqual([{ ...expected, amountMinor: 3291 }]);
  });

  it('Cod title T7 omits the order title on both legs of a split sale', () => {
    const order = toWooStoreOrder({
      ...list[0], payment_method: 'cod', payment_method_title: 'Cash on delivery',
      meta_data: [{ key: '_wcpos_payments', value: { schema: 1, payments: [
        { method_id: 'cod', amount: '10.00', currency: 'USD', status: 'captured' },
        { method_id: 'pos_card', amount: '22.91', currency: 'USD', status: 'captured' },
      ] } }],
    });
    expect(order.payments).toStrictEqual([
      { method: 'cod', kind: 'cash', amountMinor: 1000 },
      { method: 'pos_card', kind: 'external', amountMinor: 2291 },
    ]);
  });

  it('names a page payment by its gateway title, never by its transaction id', () => {
    const raw = {
      id: 151, status: 'completed', currency: 'USD', date_created_gmt: '2026-12-21T10:43:00',
      discount_total: '0', discount_tax: '0', total_tax: '0', total: '22.00',
      payment_method: 'soak_sim_terminal', payment_method_title: 'Soak simulated terminal', transaction_id: 'txn_proof_151',
      meta_data: [{ key: '_wcpos_payments', value: { schema: 1, payments: [
        { id: '91abc554-0088-42f5-92d0-1e0a749270b9', source: 'webview', method_id: 'soak_sim_terminal', kind: 'other',
          amount: '22.00', currency: 'USD', status: 'captured', provider_refs: { transaction_id: 'txn_proof_151' } },
      ] } }],
    };
    const payment = { id: '91abc554-0088-42f5-92d0-1e0a749270b9', method: 'soak_sim_terminal', amountMinor: 2200 };
    expect(toWooStoreOrder(raw).payments).toStrictEqual([{ ...payment, title: 'Soak simulated terminal' }]);
    expect(toWooStoreOrder({ ...raw, payment_method_title: '' }).payments).toStrictEqual([payment]);
  });

  it('leaves a captured bacs ledger row without a kind', () => {
    const order = toWooStoreOrder({
      id: 9, status: 'processing', currency: 'USD', date_created_gmt: '2026-10-06T04:54:03',
      discount_total: '0', discount_tax: '0', total_tax: '0', total: '10.00',
      payment_method: 'bacs', payment_method_title: 'Direct bank transfer',
      meta_data: [{ key: '_wcpos_payments', value: { schema: 1, payments: [
        { method_id: 'bacs', amount: '10.00', currency: 'USD', status: 'captured' },
      ] } }],
    });
    expect(order.payments).toStrictEqual([{ method: 'bacs', title: 'Direct bank transfer', amountMinor: 1000 }]);
  });

  it('treats date_paid alone as paid', () => {
    const order = toWooStoreOrder({
      id: 9, status: 'processing', currency: 'USD', date_created_gmt: '2026-10-06T04:54:03',
      discount_total: '0', discount_tax: '0', total_tax: '0', total: '15.10',
      payment_method: 'cod', date_paid: '2026-10-06T04:54:03',
    });
    expect(order.payments).toStrictEqual([{ method: 'cod', kind: 'cash', amountMinor: 1510 }]);
  });

  it('throws a server error for a captured ledger row without a method', () => {
    const call = () => toWooStoreOrder({
      id: 9, status: 'processing', currency: 'USD', date_created_gmt: '2026-10-06T04:54:03',
      discount_total: '0', discount_tax: '0', total_tax: '0', total: '15.10',
      meta_data: [{ key: '_wcpos_payments', value: { schema: 1, payments: [
        { method_id: '', amount: '5.00', currency: 'USD', status: 'captured' },
      ] } }],
    });
    expect(call).toThrow(CustomerServiceError);
    expect(call).toThrow(expect.objectContaining({ code: 'server', message: 'unexpected response' }));
  });

  it('reads a 2.0 order with a 6dp total and 2dp ledger amounts', () => {
    const order = toWooStoreOrder({
      id: 9, status: 'processing', currency: 'USD', date_created_gmt: '2026-10-06T04:54:03',
      discount_total: '0', discount_tax: '0', total_tax: '0', total: '9.900000',
      meta_data: [{ key: '_wcpos_payments', value: { schema: 1, payments: [
        { method_id: 'pos_cash', amount: '9.90', currency: 'USD', status: 'captured' },
      ] } }],
    });
    expect(order.payments).toStrictEqual([{ method: 'pos_cash', kind: 'cash', amountMinor: 990 }]);
  });

  it('throws a server error for a captured ledger row in another currency', () => {
    const call = () => toWooStoreOrder({
      id: 9, status: 'processing', currency: 'USD', date_created_gmt: '2026-10-06T04:54:03',
      discount_total: '0', discount_tax: '0', total_tax: '0', total: '15.10',
      meta_data: [{ key: '_wcpos_payments', value: { schema: 1, payments: [
        { id: '1', method_id: 'pos_cash', amount: '5.00', currency: 'EUR', status: 'captured' },
      ] } }],
    });
    expect(call).toThrow(CustomerServiceError);
    expect(call).toThrow(expect.objectContaining({ code: 'server', message: 'unexpected response' }));
  });

  it('falls back to a payment of the total for a paid order with a schema 2 ledger', () => {
    const order = toWooStoreOrder({
      id: 9, status: 'processing', currency: 'USD', date_created_gmt: '2026-10-06T04:54:03',
      discount_total: '0', discount_tax: '0', total_tax: '0', total: '15.10',
      payment_method: 'pos_card', payment_method_title: 'Card', date_paid_gmt: '2026-10-06T04:54:03',
      meta_data: [{ key: '_wcpos_payments', value: { schema: 2, payments: [
        { id: '1', method_id: 'pos_cash', amount: '5.00', currency: 'USD', status: 'captured' },
      ] } }],
    });
    expect(order.payments).toStrictEqual([{ method: 'pos_card', title: 'Card', kind: 'external', amountMinor: 1510 }]);
  });

  it.each([
    { schema: 2, payments: [] }, { schema: 1 }, { schema: 1, payments: 'x' }, 'x', null,
  ])('flags an unreadable payment ledger %j while keeping the paid-state fallback', (value) => {
    const order = toWooStoreOrder({
      id: 9, currency: 'USD', date_created_gmt: '2026-10-06T04:54:03',
      discount_total: '0', discount_tax: '0', total_tax: '0', total: '15.10',
      date_paid_gmt: '2026-10-06T04:54:03', payment_method: 'pos_cash',
      meta_data: [{ key: '_wcpos_payments', value }],
    });
    expect(order.paymentRecordUnreadable).toBe(true);
    expect(order.payments).toStrictEqual([{ method: 'pos_cash', kind: 'cash', amountMinor: 1510 }]);
  });

  it('leaves out the unreadable flag for absent or readable payment ledgers', () => {
    for (const meta_data of [
      [],
      [{ key: '_wcpos_payments', value: { schema: 1, payments: [] } }],
      [{ key: '_wcpos_payments', value: { schema: 1, payments: [
        { method_id: 'pos_cash', amount: '15.10', currency: 'USD', status: 'captured' },
      ] } }],
      [{ key: '_wcpos_payments', value: { schema: 1, payments: [
        { method_id: 'pos_cash', amount: '15.10', currency: 'USD', status: 'pending' },
      ] } }],
    ]) {
      const order = toWooStoreOrder({
        id: 9, currency: 'USD', date_created_gmt: '2026-10-06T04:54:03',
        discount_total: '0', discount_tax: '0', total_tax: '0', total: '15.10',
        date_paid_gmt: '2026-10-06T04:54:03', payment_method: 'pos_cash', meta_data,
      });
      expect(order).not.toHaveProperty('paymentRecordUnreadable');
    }
  });

  it('reads the store revision only when it is a non-empty string', () => {
    const raw = {
      id: 9, currency: 'USD', date_created_gmt: '2026-10-06T04:54:03',
      discount_total: '0', discount_tax: '0', total_tax: '0', total: '0',
    };
    expect(toWooStoreOrder({ ...raw, _rxdb_revision: 'sha256:e9770195141c0459c5c766e9094d71e66766563f967c134c3a5449243749e298' }).revision).toBe('sha256:e9770195141c0459c5c766e9094d71e66766563f967c134c3a5449243749e298');
    for (const revision of [{}, { _rxdb_revision: '' }, { _rxdb_revision: 7 }]) {
      expect(toWooStoreOrder({ ...raw, ...revision })).not.toHaveProperty('revision');
    }
  });

  it('reads the recorded fee id, tax status and tax class only when defined', () => {
    const order = toWooStoreOrder({
      id: 9, currency: 'USD', date_created_gmt: '2026-10-06T04:54:03',
      discount_total: '0', discount_tax: '0', total_tax: '0', total: '2.00',
      fee_lines: [
        { id: 7, name: 'Fee', total: '1.00', total_tax: '0', tax_status: 'taxable', tax_class: 'reduced-rate' },
        { id: 0, name: 'Fee', total: '1.00', total_tax: '0', tax_status: 'shipping', tax_class: '' },
      ],
    });
    expect(order.fees).toStrictEqual([
      { id: '7', name: 'Fee', totalMinor: 100, taxMinor: 0, taxStatus: 'taxable', taxClass: 'reduced-rate' },
      { name: 'Fee', totalMinor: 100, taxMinor: 0 },
    ]);
  });

  it('reads the recorded shipping id, method and tax status', () => {
    const order = toWooStoreOrder({
      id: 9, currency: 'USD', date_created_gmt: '2026-10-06T04:54:03',
      discount_total: '0', discount_tax: '0', total_tax: '0', total: '2.00',
      shipping_lines: [
        { id: 9, method_title: 'Delivery', method_id: 'pos', total: '1.00', total_tax: '0', tax_status: 'taxable' },
        { method_title: 'Delivery', method_id: '', total: '1.00', total_tax: '0', tax_status: 'shipping' },
        { method_title: 'Delivery', total: '1.00', total_tax: '0', tax_status: 'none', tax_class: 'reduced-rate' },
      ],
    });
    expect(order.shipping).toStrictEqual([
      { id: '9', name: 'Delivery', totalMinor: 100, taxMinor: 0, methodId: 'pos', taxStatus: 'taxable' },
      { name: 'Delivery', totalMinor: 100, taxMinor: 0 },
      { name: 'Delivery', totalMinor: 100, taxMinor: 0, taxStatus: 'none' },
    ]);
  });

  it('leaves out absent or empty captured payment ids', () => {
    const order = toWooStoreOrder({
      id: 9, currency: 'USD', date_created_gmt: '2026-10-06T04:54:03',
      discount_total: '0', discount_tax: '0', total_tax: '0', total: '2.00',
      meta_data: [{ key: '_wcpos_payments', value: { schema: 1, payments: [
        { method_id: 'pos_cash', amount: '1.00', status: 'captured' },
        { id: '', method_id: 'pos_cash', amount: '1.00', status: 'captured' },
      ] } }],
    });
    expect(order.payments).toHaveLength(2);
    for (const payment of order.payments) expect(payment).not.toHaveProperty('id');
  });

  it('maps a "-0.00" fee to a positive zero', () => {
    const fee = toWooStoreOrder({ ...list[1], fee_lines: [{ ...list[1]!.fee_lines[0]!, total: '-0.00' }] }).fees[0]!;
    expect(fee.totalMinor).toBe(0);
    expect(Object.is(fee.totalMinor, 0)).toBe(true);
  });

  it('maps 6dp tax so that net + tax is the gross rounded once (inclusive GBP, 20 % VAT)', () => {
    const [line] = list[1]!.line_items;
    // Rounded on its own, each figure gives one minor unit too many: 13 + 3, 63 + 13, 43 + 9, 33 + 7, 129 + 26, 29 + 6.
    const order = toWooStoreOrder({
      ...list[1], currency: 'GBP', prices_include_tax: true, total: '2.590000',
      line_items: [
        { ...line, quantity: 1, subtotal: '0.125000', subtotal_tax: '0.025000', total: '0.125000', total_tax: '0.025000' },
        { ...line, id: 21, quantity: 1, subtotal: '0.625000', subtotal_tax: '0.125000', total: '0.427517', total_tax: '0.085503' },
      ],
      fee_lines: [{ ...list[1]!.fee_lines[0], tax_status: 'taxable', total: '0.326667', total_tax: '0.065333' }],
      shipping_lines: [{ ...list[1]!.shipping_lines[0], total: '1.286000', total_tax: '0.257200' }],
      coupon_lines: [{ ...list[1]!.coupon_lines[0], discount: '0.286000', discount_tax: '0.057200' }],
    });
    const gross = (net: number, tax: number) => net + tax;
    expect(order.lines.map((l) => [gross(l.subtotalMinor, l.subtotalTaxMinor), gross(l.totalMinor, l.taxMinor)])).toStrictEqual([[15, 15], [75, 51]]);
    expect(order.lines[0]).toMatchObject({ subtotalMinor: 13, subtotalTaxMinor: 2, totalMinor: 13, taxMinor: 2 });
    expect(order.fees.map((fee) => gross(fee.totalMinor, fee.taxMinor))).toStrictEqual([39]);
    expect(order.shipping.map((ship) => gross(ship.totalMinor, ship.taxMinor))).toStrictEqual([154]);
    expect(order.coupons.map((coupon) => gross(coupon.discountMinor, coupon.discountTaxMinor))).toStrictEqual([34]);
    const charges = [...order.fees, ...order.shipping];
    expect(order.lines.reduce((sum, l) => sum + l.totalMinor + l.taxMinor, 0) + charges.reduce((sum, c) => sum + c.totalMinor + c.taxMinor, 0))
      .toBe(order.totalMinor);
    expect(order.totalMinor).toBe(259);
  });

  it('rounds exact half-cent gross amounts away from zero on an inclusive GBP order', () => {
    const order = toWooStoreOrder({
      ...list[1], currency: 'GBP', prices_include_tax: true,
      line_items: [{ ...list[1]!.line_items[0], total: '0.125000', total_tax: '0.020000' }],
      fee_lines: [
        { name: 'Fee', total: '1.000000', total_tax: '0.005000' },
        { name: 'Negative fee', total: '-0.125000', total_tax: '-0.020000' },
      ],
    });
    expect(order.lines[0]!.totalMinor).toBe(13);
    expect(order.lines[0]!.totalMinor + order.lines[0]!.taxMinor).toBe(15);
    expect(order.fees.map((fee) => fee.totalMinor + fee.taxMinor)).toStrictEqual([101, -15]);
  });

  it.each([
    ['JPY', '1', '0.500000', 2],
    ['KWD', '-1.000', '-0.000500', -1001],
  ])('rounds an exact half-minor-unit gross away from zero in %s', (currency, total, total_tax, expected) => {
    const order = toWooStoreOrder({
      ...list[1], currency, prices_include_tax: true,
      fee_lines: [{ name: 'Fee', total, total_tax }],
    });
    expect(order.fees[0]!.totalMinor + order.fees[0]!.taxMinor).toBe(expected);
  });

  describe('a net that ends on half a cent (#3427)', () => {
    const lineOf = (total: string, total_tax: string) => ({ ...list[1]!.line_items[0]!, total, total_tax });
    const nets = (order: ReturnType<typeof toWooStoreOrder>) => order.lines.map((line) => [line.totalMinor, line.taxMinor]);

    // toStrictEqual tells 0 from -0.
    it.each([
      ['O1', '5.015000', '0.000000', 502, 0],
      ['O2', '-5.015000', '0', -502, 0],
      ['O3', '5.015000', '1.003000', 502, 100],
    ])('%s reads net %s with tax %s as %s and %s', (_, total, total_tax, totalMinor, taxMinor) => {
      expect(nets(toWooStoreOrder({ ...list[1], currency: 'USD', line_items: [lineOf(total, total_tax)] }))).toStrictEqual([[totalMinor, taxMinor]]);
    });

    it.each(['fee', 'shipping', 'coupon'])('O4 reads no tax on an untaxed %s', (kind) => {
      const order = toWooStoreOrder({
        ...list[1], currency: 'USD',
        fee_lines: [{ name: 'Fee', total: '5.015000', total_tax: '0.000000' }],
        shipping_lines: [{ method_title: 'Post', total: '5.015000', total_tax: '0.000000' }],
        coupon_lines: [{ code: 'half', discount: '5.015000', discount_tax: '0.000000' }],
      });
      expect({ fee: order.fees[0]!.taxMinor, shipping: order.shipping[0]!.taxMinor, coupon: order.coupons[0]!.discountTaxMinor }[kind]).toBe(0);
    });

    it('O5 reads no tax on any untaxed net from 0.005 to 9.995', () => {
      const cents = Array.from({ length: 1000 }, (_, i) => i);
      const line_items = cents.map((i) => lineOf(`${Math.floor(i / 100)}.${String(i % 100).padStart(2, '0')}5000`, '0.000000'));
      expect(nets(toWooStoreOrder({ ...list[1], currency: 'USD', line_items }))).toStrictEqual(cents.map((i) => [i + 1, 0]));
    });
  });

  it('maps a negative 6dp fee symmetrically', () => {
    const fee = toWooStoreOrder({ ...list[1], fee_lines: [{ ...list[1]!.fee_lines[0]!, total: '-0.125000', total_tax: '-0.025000' }] }).fees[0]!;
    expect(fee).toStrictEqual({ id: '31', name: 'Loyalty', totalMinor: -13, taxMinor: -2, taxStatus: 'none' });
  });

  it('throws a server error on an unparseable tax amount', () => {
    for (const total_tax of ['abc', 0.5, '1e3', '--1', undefined]) {
      expect(() => toWooStoreOrder({ ...list[1], fee_lines: [{ ...list[1]!.fee_lines[0]!, total_tax }] }))
        .toThrow(expect.objectContaining({ code: 'server', message: 'unexpected response' }));
    }
  });

  it('throws a server error on an unparseable amount', () => {
    for (const total of ['abc', 32.91, '1e3', '--1']) {
      const call = () => toWooStoreOrder({ ...list[0], total });
      expect(call).toThrow(CustomerServiceError);
      expect(call).toThrow(expect.objectContaining({ code: 'server', message: 'unexpected response' }));
    }
  });

  it('throws a server error on a row without date_created_gmt', () => {
    const { date_created_gmt: _omitted, ...withoutDate } = list[0]!;
    for (const row of [withoutDate, { ...list[0], date_created_gmt: 'not a date' }, { ...list[0], id: undefined }, null, 'order']) {
      expect(() => toWooStoreOrder(row)).toThrow(expect.objectContaining({ code: 'server', message: 'unexpected response' }));
    }
  });

  it('lists a page newest first', async () => {
    const spy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json(list, { headers: { 'X-WP-TotalPages': '3' } }))
      .mockResolvedValueOnce(Response.json(list, { headers: { 'X-WP-TotalPages': '2' } }));
    const first = await orders.listOrders(context, { page: 2, perPage: 10, search: '  ada ' });
    expect(spy).toHaveBeenNthCalledWith(1, `${context.baseUrl}/orders?page=2&per_page=10&orderby=date&order=desc&search=ada`, request);
    expect(first.orders.map((order) => order.id)).toStrictEqual(['136', '137']);
    expect(first.hasMore).toBe(true);
    await expect(orders.listOrders(context, { page: 2, perPage: 10, search: ' ' })).resolves.toMatchObject({ hasMore: false });
    expect(spy).toHaveBeenNthCalledWith(2, `${context.baseUrl}/orders?page=2&per_page=10&orderby=date&order=desc`, request);
  });

  it('leaves out and counts an unreadable order without ending paging early', async () => {
    const badRow = { ...list[1], meta_data: [{ key: '_wcpos_payments', value: { schema: 1, payments: [
      { method_id: 'pos_cash', amount: '5.00', currency: 'EUR', status: 'captured' },
    ] } }] };
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json([list[0], badRow]));
    const result = await orders.listOrders(context, { perPage: 2 });
    expect(result.orders.map((order) => order.id)).toStrictEqual(['136']);
    expect(result).toMatchObject({ unreadable: 1, hasMore: true });
  });

  it('leaves out unreadable when every order on the page is readable', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(list));
    await expect(orders.listOrders(context)).resolves.not.toHaveProperty('unreadable');
  });

  it('rejects a non-data error while reading a row instead of counting it as unreadable', async () => {
    const error = new TypeError('boom');
    const row = { ...list[0], get status() { throw error; } };
    const response = new Response();
    vi.spyOn(response, 'json').mockResolvedValueOnce([row]);
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response);
    await expect(orders.listOrders(context)).rejects.toBe(error);
  });

  it('rejects a lookup of an unreadable order', async () => {
    const badRow = { ...list[1], meta_data: [{ key: '_wcpos_payments', value: { schema: 1, payments: [
      { method_id: 'pos_cash', amount: '5.00', currency: 'EUR', status: 'captured' },
    ] } }] };
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json([badRow]));
    await expect(orders.getOrders(context, ['137'])).rejects.toEqual(expect.objectContaining({ code: 'server' }));
  });

  describe('getOrders onUnreadable', () => {
    const bad = (row: object) => ({ ...row, meta_data: [{ key: '_wcpos_payments', value: { schema: 1, payments: [
      { method_id: 'pos_cash', amount: '5.00', currency: 'EUR', status: 'captured' },
    ] } }] });
    const answer = (...rows: unknown[]) => vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(rows));

    it('GO1 names an unreadable order and returns the others in the order asked', async () => {
      answer({ ...list[0], id: 5 }, bad({ ...list[1], id: 6 }), { ...list[0], id: 7 });
      const told: string[] = [];
      const result = await orders.getOrders(context, ['7', '6', '999', '5'], { onUnreadable: (id) => told.push(id) });
      expect(result.map((order) => order.id)).toStrictEqual(['7', '5']);
      // 999 is an order the store does not have, so it is not named.
      expect(told).toStrictEqual(['6']);
    });

    it('GO2 rejects as before without onUnreadable, with other good orders in the answer', async () => {
      for (const options of [undefined, {}]) {
        answer({ ...list[0], id: 5 }, bad({ ...list[1], id: 6 }));
        await expect(orders.getOrders(context, ['5', '6'], options)).rejects.toMatchObject({ code: 'server' });
      }
    });

    it('GO3 rejects when it cannot tell which asked order the unreadable row is', async () => {
      for (const row of [{ ...list[1], id: undefined }, { ...list[1], id: null }, null, bad({ ...list[1], id: 8 })]) {
        answer({ ...list[0], id: 5 }, row);
        const told = vi.fn();
        await expect(orders.getOrders(context, ['5', '6'], { onUnreadable: told })).rejects.toMatchObject({ code: 'server' });
        expect(told).not.toHaveBeenCalled();
      }
    });

    it('GO4 still rejects for credentials, a server failure and an answer that is no list', async () => {
      const told = vi.fn();
      const fetched = vi.spyOn(globalThis, 'fetch');
      fetched.mockResolvedValueOnce(Response.json({}, { status: 401 }));
      await expect(orders.getOrders(context, ['5'], { onUnreadable: told })).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
      fetched.mockResolvedValueOnce(Response.json({}, { status: 500 }));
      await expect(orders.getOrders(context, ['5'], { onUnreadable: told })).rejects.toMatchObject({ message: 'HTTP 500' });
      fetched.mockResolvedValueOnce(Response.json({ id: 5 }));
      await expect(orders.getOrders(context, ['5'], { onUnreadable: told })).rejects.toMatchObject({ code: 'server' });
      expect(told).not.toHaveBeenCalled();
    });

    it('GO5 rejects with an error that is not about the data', async () => {
      const error = new TypeError('boom');
      const response = new Response();
      vi.spyOn(response, 'json').mockResolvedValueOnce([{ ...list[0], id: 5, get status() { throw error; } }]);
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response);
      await expect(orders.getOrders(context, ['5'], { onUnreadable: vi.fn() })).rejects.toBe(error);
    });

    it('GO6 names an unreadable order of a later chunk', async () => {
      const ids = Array.from({ length: 101 }, (_, index) => String(index + 1));
      vi.spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(Response.json([bad({ ...list[1], id: 1 }), { ...list[0], id: 2 }]))
        .mockResolvedValueOnce(Response.json([bad({ ...list[1], id: 101 })]));
      const told: string[] = [];
      const result = await orders.getOrders(context, ids, { onUnreadable: (id) => told.push(id) });
      expect(result.map((order) => order.id)).toStrictEqual(['2']);
      expect(told).toStrictEqual(['1', '101']);
    });
  });

  describe('listOrders total', () => {
    it('includes the store total alongside hasMore', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(list, {
        headers: { 'X-WP-Total': '137', 'X-WP-TotalPages': '6' },
      }));
      await expect(orders.listOrders(context, { page: 2, perPage: 25 })).resolves.toMatchObject({ total: 137, hasMore: true });
    });

    it.each([['missing', undefined], ['empty', ''], ['non-numeric', 'abc'], ['negative', '-1'], ['fractional', '1.5']])(
      'has no total key for a %s X-WP-Total', async (_name, total) => {
        vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(list, total === undefined ? {} : { headers: { 'X-WP-Total': total } }));
        const result = await orders.listOrders(context);
        expect('total' in result).toBe(false);
        expect(result.orders.map((order) => order.id)).toStrictEqual(['136', '137']);
      },
    );
  });

  it('falls back to a full page for hasMore', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json(list))
      .mockResolvedValueOnce(Response.json(list));
    await expect(orders.listOrders(context, { perPage: 2 })).resolves.toMatchObject({ hasMore: true });
    await expect(orders.listOrders(context, { perPage: 3 })).resolves.toMatchObject({ hasMore: false });
  });

  it('clamps page and perPage', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json([]));
    await orders.listOrders(context, { page: 0, perPage: 500 });
    await orders.listOrders(context, { page: 2.7, perPage: 0 });
    await orders.listOrders(context);
    const params = spy.mock.calls.map(([url]) => {
      const search = new URL(url as string).searchParams;
      return [search.get('page'), search.get('per_page')];
    });
    expect(params).toStrictEqual([['1', '100'], ['2', '1'], ['1', '25']]);
  });

  it('rejects a list body that is not an array', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({}));
    await expect(orders.listOrders(context)).rejects.toMatchObject({ code: 'server', message: 'unexpected response' });
  });

  it('gets orders in the order asked, skipping unknown and malformed ids', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(list));
    const result = await orders.getOrders(context, ['137', 'abc', '136', '999', '137']);
    expect(spy).toHaveBeenCalledExactlyOnceWith(`${context.baseUrl}/orders?include=137,136,999&per_page=3`, request);
    expect(result.map((order) => order.id)).toStrictEqual(['137', '136']);
  });

  it('gets more than 100 ids in chunks', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json([]));
    const ids = Array.from({ length: 101 }, (_, index) => String(index + 1));
    await expect(orders.getOrders(context, ids)).resolves.toStrictEqual([]);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy.mock.calls[0]![0]).toBe(`${context.baseUrl}/orders?include=${ids.slice(0, 100).join(',')}&per_page=100`);
    expect(spy.mock.calls[1]![0]).toBe(`${context.baseUrl}/orders?include=101&per_page=1`);
  });

  it('makes no request for no valid ids', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    await expect(orders.getOrders(context, ['0', '01', 'x', '-1', ''])).resolves.toStrictEqual([]);
    await expect(orders.getOrders(context, [])).resolves.toStrictEqual([]);
    expect(spy).not.toHaveBeenCalled();
  });

  it('maps 401 to ConnectorUnauthorizedError and 500 to a server CustomerServiceError', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({}, { status: 401 }))
      .mockResolvedValueOnce(Response.json({}, { status: 500 }))
      .mockResolvedValueOnce(Response.json({}, { status: 401 }))
      .mockResolvedValueOnce(Response.json({}, { status: 500 }));
    await expect(orders.listOrders(context)).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
    await expect(orders.listOrders(context)).rejects.toMatchObject({ name: 'CustomerServiceError', code: 'server', message: 'HTTP 500' });
    await expect(orders.getOrders(context, ['136'])).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
    await expect(orders.getOrders(context, ['136'])).rejects.toMatchObject({ name: 'CustomerServiceError', code: 'server', message: 'HTTP 500' });
  });

  describe('listOrders filters (#721)', () => {
    const emptyList = () => vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json([]));
    // The params a call sent beyond the page and order ones every list request carries.
    const filterParams = (url: unknown) => {
      const params = new URL(url as string).searchParams;
      for (const key of ['page', 'per_page', 'orderby', 'order']) params.delete(key);
      return [...params.entries()];
    };

    it.each([
      [{ status: 'cancelled' }, [['status', 'cancelled']]],
      [{ customerId: '3' }, [['customer', '3']]],
      [{ cashierId: '2' }, [['pos_cashier', '2']]],
      [{ storeId: '1' }, [['pos_store', '1']]],
      [{ createdVia: 'woocommerce-pos' }, [['created_via', 'woocommerce-pos']]],
      [{ paymentMethod: 'pos_cash' }, [['payment_method', 'pos_cash']]],
      [{ customerId: '0' }, [['customer', '0']]],
      [{}, []],
    ])('sends %o as exactly its own param', async (query, expected) => {
      const spy = emptyList();
      await expect(orders.listOrders(context, query)).resolves.toStrictEqual({ orders: [], hasMore: false });
      expect(spy).toHaveBeenCalledOnce();
      expect(filterParams(spy.mock.calls[0]![0])).toStrictEqual(expected);
    });

    it('sends every filter with the page and search params in one request', async () => {
      const spy = emptyList();
      await orders.listOrders(context, {
        page: 2, perPage: 10, search: 'ada', status: 'cancelled', customerId: '3', cashierId: '2', storeId: '1',
        createdVia: 'woocommerce-pos', paymentMethod: 'pos_cash', dateRange: { after: '2026-11-10T00:00:00.000Z', before: '2026-11-11T00:00:00.000Z' },
        modifiedAfter: '2026-11-01T00:00:00.000Z',
      });
      expect(spy).toHaveBeenCalledExactlyOnceWith(
        `${context.baseUrl}/orders?page=2&per_page=10&orderby=date&order=desc&search=ada&status=cancelled&customer=3&pos_cashier=2`
          + '&pos_store=1&created_via=woocommerce-pos&payment_method=pos_cash&dates_are_gmt=true&after=2026-11-09T23%3A59%3A59&before=2026-11-11T00%3A00%3A00&modified_after=2026-10-31T23%3A59%3A59',
        request,
      );
    });

    it('sends a non-numeric gateway id as it is', async () => {
      const spy = emptyList();
      await orders.listOrders(context, { paymentMethod: 'Stripe_CC' });
      expect(filterParams(spy.mock.calls[0]![0])).toStrictEqual([['payment_method', 'Stripe_CC']]);
    });

    it.each(([
      ['date', 'date'], ['modified', 'modified'], ['number', 'id'], ['status', 'status'],
      ['customer', 'customer_id'], ['total', 'total'], ['paymentMethod', 'payment_method'],
    ] as const).flatMap(([key, orderby]) => [[key, 'asc', orderby], [key, 'desc', orderby]] as const))('S1 sends the sort %s %s as orderby %s', async (key, direction, orderby) => {
      const spy = emptyList();
      await orders.listOrders(context, { sort: { key, direction } });
      expect(spy).toHaveBeenCalledExactlyOnceWith(`${context.baseUrl}/orders?page=1&per_page=25&orderby=${orderby}&order=${direction}`, request);
    });

    it('S2 sends newest first by date without a sort', async () => {
      const spy = emptyList();
      await orders.listOrders(context);
      expect(spy).toHaveBeenCalledExactlyOnceWith(`${context.baseUrl}/orders?page=1&per_page=25&orderby=date&order=desc`, request);
    });

    it('S3 sends a sort with the search, the filters and the page', async () => {
      const spy = emptyList();
      await orders.listOrders(context, {
        sort: { key: 'total', direction: 'asc' }, search: 'ada', status: 'completed', customerId: '3', page: 3, perPage: 10,
        dateRange: { after: '2026-11-10T00:00:00.000Z', before: '2026-11-11T00:00:00.000Z' },
      });
      expect(spy).toHaveBeenCalledExactlyOnceWith(
        `${context.baseUrl}/orders?page=3&per_page=10&orderby=total&order=asc&search=ada&status=completed&customer=3`
          + '&dates_are_gmt=true&after=2026-11-09T23%3A59%3A59&before=2026-11-11T00%3A00%3A00',
        request,
      );
    });

    it('S4 resolves no orders without a request for a sort with an empty status', async () => {
      const spy = emptyList();
      await expect(orders.listOrders(context, { status: '', sort: { key: 'total', direction: 'asc' } })).resolves.toStrictEqual({ orders: [], hasMore: false });
      expect(spy).not.toHaveBeenCalled();
    });

    it.each([{ key: 'cashier', direction: 'asc' }, { key: 'date', direction: 'up' }, 'date'])('S5 refuses the malformed sort %j before any request', async (sort) => {
      const spy = emptyList();
      // An empty status too: the sort is checked before the early empty page.
      for (const query of [{ sort }, { sort, status: '' }]) {
        await expect(orders.listOrders(context, query as unknown as ListOrdersQuery)).rejects.toBeInstanceOf(TypeError);
      }
      expect(spy).not.toHaveBeenCalled();
    });

    it('S6 lists every core sort key once in each direction', () => {
      const pairs = WOO_ORDER_SORTS.map(({ key, direction }) => `${key} ${direction}`);
      expect(pairs.sort()).toStrictEqual(ORDER_SORT_KEYS.flatMap((key) => [`${key} asc`, `${key} desc`]).sort());
    });

    it.each(['registerId'] as const)('refuses %s before any request', async (field) => {
      const spy = emptyList();
      const result = orders.listOrders(context, { status: 'cancelled', [field]: '1' });
      await expect(result).rejects.toBeInstanceOf(UnsupportedOrderFilterError);
      await expect(result).rejects.toMatchObject({ code: 'unsupported_order_filter', fields: [field] });
      expect(spy).not.toHaveBeenCalled();
    });

    it('refuses registerId even when paymentMethod is empty', async () => {
      const spy = emptyList();
      const result = orders.listOrders(context, { registerId: '1', paymentMethod: '' });
      await expect(result).rejects.toBeInstanceOf(UnsupportedOrderFilterError);
      await expect(result).rejects.toMatchObject({ code: 'unsupported_order_filter', fields: ['registerId'] });
      expect(spy).not.toHaveBeenCalled();
    });

    // No WooCommerce order has an empty status or created_via, so '' matches nothing and is never sent.
    it.each([{ status: '' }, { createdVia: '' }, { paymentMethod: '' }])('resolves no orders without a request for %o', async (query) => {
      const spy = emptyList();
      await expect(orders.listOrders(context, query)).resolves.toStrictEqual({ orders: [], hasMore: false });
      expect(spy).not.toHaveBeenCalled();
    });

    it.each([
      ['customerId', 'abc'], ['cashierId', 'abc'], ['storeId', 'abc'], ['cashierId', ''], ['storeId', '-1'], ['customerId', '1.5'],
    ] as const)('resolves no orders without a request for %s %o', async (field, value) => {
      const spy = emptyList();
      await expect(orders.listOrders(context, { status: 'cancelled', [field]: value })).resolves.toStrictEqual({ orders: [], hasMore: false });
      expect(spy).not.toHaveBeenCalled();
    });

    it.each([
      [{ after: '2026-11-10T09:36:28.000Z' }, [['dates_are_gmt', 'true'], ['after', '2026-11-10T09:36:27']]],
      [{ after: '2026-11-10T09:36:28.400Z' }, [['dates_are_gmt', 'true'], ['after', '2026-11-10T09:36:28']]],
      [{ after: '2026-11-10T00:00:00Z' }, [['dates_are_gmt', 'true'], ['after', '2026-11-09T23:59:59']]],
      [{ before: '2026-11-10T09:36:28.400Z' }, [['dates_are_gmt', 'true'], ['before', '2026-11-10T09:36:29']]],
      [{ before: '2026-11-10T09:36:29.000Z' }, [['dates_are_gmt', 'true'], ['before', '2026-11-10T09:36:29']]],
      [{ after: '2026-11-10T09:36:28.000Z', before: '2026-11-10T09:36:29.000Z' },
        [['dates_are_gmt', 'true'], ['after', '2026-11-10T09:36:27'], ['before', '2026-11-10T09:36:29']]],
    ])('sends dateRange %o as GMT whole seconds', async (dateRange, expected) => {
      const spy = emptyList();
      await orders.listOrders(context, { dateRange });
      expect(filterParams(spy.mock.calls[0]![0])).toStrictEqual(expected);
    });

    it.each([
      [{ modifiedAfter: '2026-11-10T00:00:00.000Z' }, [['dates_are_gmt', 'true'], ['modified_after', '2026-11-09T23:59:59']]],
      [{ modifiedAfter: '2026-11-10T09:36:28.400Z' }, [['dates_are_gmt', 'true'], ['modified_after', '2026-11-10T09:36:28']]],
      [{ modifiedAfter: '2026-11-10T00:00:00.000Z', dateRange: { before: '2026-11-11T00:00:00.000Z' } },
        [['dates_are_gmt', 'true'], ['before', '2026-11-11T00:00:00'], ['modified_after', '2026-11-09T23:59:59']]],
    ])('sends modifiedAfter %o as GMT whole seconds', async (query, expected) => {
      const spy = emptyList();
      await orders.listOrders(context, query);
      expect(filterParams(spy.mock.calls[0]![0])).toStrictEqual(expected);
    });

    it.each([{ after: '2026-11-10T09:36:28' }, { before: '2026-11-10T09:36:28+00:00' }])('refuses dateRange %o before any request', async (dateRange) => {
      const spy = emptyList();
      await expect(orders.listOrders(context, { dateRange })).rejects.toBeInstanceOf(TypeError);
      expect(spy).not.toHaveBeenCalled();
    });

    it('refuses a modifiedAfter without a Z before any request', async () => {
      const spy = emptyList();
      await expect(orders.listOrders(context, { modifiedAfter: '2026-11-10T09:36:28' })).rejects.toBeInstanceOf(TypeError);
      expect(spy).not.toHaveBeenCalled();
    });
  });

  it('S7 createWooCommerceConnector lists the order sorts', () => {
    expect(createWooCommerceConnector().orderSorts).toBe(WOO_ORDER_SORTS);
  });

  it('createWooCommerceConnector exposes listOrders, getOrders and its order filters', async () => {
    const connector = createWooCommerceConnector();
    expect(connector.listOrders).toBeTypeOf('function');
    expect(connector.getOrders).toBeTypeOf('function');
    expect(connector.orderFilters).toStrictEqual(['status', 'customerId', 'cashierId', 'storeId', 'createdVia', 'paymentMethod', 'dateRange', 'modifiedAfter']);
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json([list[0]]));
    await expect(connector.getOrders!(context, ['136'])).resolves.toMatchObject([{ id: '136' }]);
  });
});
