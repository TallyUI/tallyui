import { describe, it, expect } from 'vitest';
import { paymentMethodOf } from '@tallyui/core';
import type { PosOrder } from '../pos-order/types';
import { createOrderBuilder } from '../order/order-builder';
import { buildReceiptData } from './build-receipt-data';
import { buildReceiptDataFromPosOrder } from './reprint';
import { finalizeOrder } from '../pos-order/finalize';
import { roundMicrosToMinor } from '../tax/exact';
import type { Order } from '../order/types';
import type { ReceiptConfig, ReceiptData } from './types';
import { RECEIPT_SCHEMA_VERSION } from './types';

/** The receipt's invariants (ADR-063): the printed lines sum to the subtotal; their discount rows plus the order row
 *  to the discount; subtotal − discount plus tax (when exclusive) is the total, or minus nothing (when inclusive, since
 *  tax is already in the subtotal); tax lines sum to the tax. Every printed figure is at least 0. */
function expectReceiptAddsUp(receipt: ReceiptData) {
  const { totals } = receipt;
  expect(receipt.lineItems.reduce((sum, li) => sum + li.displayAmountMinor, 0)).toBe(totals.subtotalMinor);
  const rows = receipt.lineItems.flatMap((li) => li.displayDiscounts.map((row) => row.amountMinor));
  expect(rows.reduce((sum, amount) => sum + amount, 0) + receipt.orderDiscountMinor).toBe(totals.discountMinor);
  for (const amount of [...receipt.lineItems.map((li) => li.displayAmountMinor), ...rows, receipt.orderDiscountMinor]) {
    expect(amount).toBeGreaterThanOrEqual(0);
  }
  // lineTotalMinor, after every discount, is kept for existing readers; it still sums to subtotal − discount.
  const lineSum = receipt.lineItems.reduce((sum, li) => sum + li.lineTotalMinor, 0);
  expect(lineSum).toBe(totals.subtotalMinor - totals.discountMinor);
  expect(totals.subtotalMinor - totals.discountMinor + (totals.taxInclusive ? 0 : totals.taxMinor)).toBe(totals.totalMinor);
  expect(totals.taxLines.reduce((sum, line) => sum + line.amountMinor, 0)).toBe(totals.taxMinor);
}

const baseOrder: Order = {
  id: 'order-001',
  status: 'completed',
  lineItems: [
    {
      id: 'li1',
      productId: 'p1',
      name: 'Espresso',
      sku: 'ESP-001',
      unitPriceMinor: 450,
      quantity: 2,
      taxLines: [{ ratePpm: 100000, taxMicros: '90000000' }],
      taxMicros: '90000000',
      discounts: [],
      discountMinor: 0,
      orderDiscountMinor: 0,
      netMinor: 900,
      taxInclusive: false,
    },
    {
      id: 'li2',
      productId: 'p2',
      name: 'Muffin',
      sku: 'MUF-001',
      unitPriceMinor: 300,
      quantity: 1,
      taxLines: [{ ratePpm: 50000, taxMicros: '15000000' }],
      taxMicros: '15000000',
      discounts: [],
      discountMinor: 0,
      orderDiscountMinor: 0,
      netMinor: 300,
      taxInclusive: false,
    },
  ],
  discounts: [{ id: 'd1', type: 'fixed', value: 100, amountMinor: 100, label: 'Loyalty' }],
  payments: [{ id: 'pay1', method: 'cash', amountMinor: 1500 }],
  customer: { id: 'c1', name: 'Alice' },
  note: 'Extra hot',
  subtotalMinor: 1200,
  discountMinor: 100,
  taxMinor: 105,
  totalMinor: 1205,
  display: {
    taxInclusive: false, subtotalMinor: 1200, discountMinor: 100, taxMinor: 105, totalMinor: 1205, orderDiscountMinor: 100,
    lines: [{ lineId: 'li1', amountMinor: 900, discounts: [] }, { lineId: 'li2', amountMinor: 300, discounts: [] }],
  },
  balanceDueMinor: 0,
  changeDueMinor: 295,
  currency: 'USD',
  pricesIncludeTax: false,
  paidMinor: 1500,
  createdAt: '2026-02-26T10:00:00Z',
  updatedAt: '2026-02-26T10:05:00Z',
};

const config: ReceiptConfig = {
  storeName: 'Test Coffee Shop',
  storeAddress: '123 Main St',
  cashier: 'Bob',
  register: 'POS-1',
  taxLabels: { 100000: 'VAT 10%', 50000: 'Reduced VAT 5%' },
};

it('D2: live receipt rows show picked cash tender and change, with no change key on plain cash', () => {
  const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
  const lineId = builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 500, currency: 'USD' }, quantity: 4 });
  builder.addPayment({ method: 'cash', amountMinor: 500, tenderedMinor: 2000, changeMinor: 1500, units: { [lineId]: 1 } });
  builder.addPayment({ method: 'cash', amountMinor: 600 });
  const receipt = buildReceiptData(builder.getSnapshot(), config);
  expect(receipt.payments).toEqual([
    { method: 'cash', amountMinor: 2000, changeMinor: 1500, reference: undefined, tender: { paidMinor: 500, tenderedMinor: 2000, changeMinor: 1500 } },
    { method: 'cash', amountMinor: 600, reference: undefined, tender: { paidMinor: 600, tenderedMinor: 600, changeMinor: 0 } },
  ]);
  expect(receipt.payments[1]).not.toHaveProperty('changeMinor');
});

describe('live receipt refund-due', () => {
  const cash = { id: 'cash', method: 'cash', amountMinor: 70, tenderedMinor: 70, changeMinor: 0, paidBackMinor: 30, paidBackKind: 'cash_returned' } as const;
  const card = { id: 'card', method: 'external', methodId: 'reader', amountMinor: 70, paidBackMinor: 30, paidBackKind: 'terminal_refund_owed' } as const;
  const zeroCash = { ...cash, amountMinor: 0, tenderedMinor: 50, changeMinor: 50 };
  const uncut = { id: 'cash0', method: 'cash', amountMinor: 100, tenderedMinor: 120, changeMinor: 20 } as const;
  const mixedCash = [uncut, { ...cash, id: 'cash2', amountMinor: 20, tenderedMinor: 50, changeMinor: 30, paidBackMinor: 10 }];
  const keptCardThenZeroCard: PosOrder['payments'] = [{ id: 'card1', method: 'external', methodId: 'reader', amountMinor: 50 }, { ...card, id: 'card2', amountMinor: 0, paidBackMinor: 100 }];
  function payBackSale(payments: PosOrder['payments']) {
    const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
    const totalMinor = payments.reduce((sum, leg) => sum + leg.amountMinor, 0);
    builder.addLine({ productId: 'kept', name: 'Kept', unitPrice: { amount: totalMinor, currency: 'USD' } });
    for (const leg of payments) builder.addPayment({ method: leg.method, methodId: leg.methodId, reopened: true, amountMinor: leg.amountMinor + (leg.paidBackMinor ?? 0) });
    const order: Order = { ...builder.getSnapshot(), reopenedFor: 'unknown_variant' };
    const stored: PosOrder = { id: order.id, createdAt: order.createdAt, updatedAt: order.updatedAt, commandId: 'cmd', syncStatus: 'pending',
      lines: [], customer: null, currency: 'USD', pricesIncludeTax: false, taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' },
      discountMinor: 0, subtotalMinor: totalMinor, taxMinor: 0, totalMinor, payments, refundDueMinor: order.paidMinor - totalMinor };
    return { order, stored };
  }

  // The zero leg was tendered 50 for 30, so its original change of 20 is still handed back.
  it.each<[string, PosOrder['payments'], number[], number, number, number[]]>([
    ['V1', [cash], [100], 0, 0, [30]],
    ['V5', [{ ...cash, amountMinor: 0, tenderedMinor: 0 }, card], [30, 70], 0, 30, [30, 30]],
    ['F2T', [{ ...cash, amountMinor: 20, tenderedMinor: 50, changeMinor: 30, paidBackMinor: 10 }], [50], 20, 0, [10]],
    ['F2T0', [zeroCash], [50], 20, 0, [30]],
    ['F2T2/V26', [{ ...cash, amountMinor: 90, tenderedMinor: 90, paidBackMinor: 10 }, { ...zeroCash, id: 'cash2' }], [100, 50], 20, 0, [10, 30]],
  ])('%s: live and reprint show each payment as handed over, the original change and the separate leg cuts', (_row, payments, amounts, change, owed, cuts) => {
    const { order, stored } = payBackSale(payments);
    for (const receipt of [buildReceiptData(order, config, stored), buildReceiptDataFromPosOrder(stored, config)]) {
      expect(receipt.payments.map((leg) => leg.amountMinor)).toEqual(amounts);
      expect(receipt.changeDueMinor).toBe(change);
      if (owed) expect(receipt.refundDueMinor).toBe(owed);
      else expect(receipt).not.toHaveProperty('refundDueMinor');
      expect(receipt.paidBack).toStrictEqual(cuts.map((amountMinor, index) => ({ method: payments[index].method, amountMinor, kind: payments[index].paidBackKind })));
    }
  });

  it("T1: the live receipt keeps each cash leg's own change, the reprint carries the same total change", () => {
    const { order, stored } = payBackSale(mixedCash);
    const live = buildReceiptData(order, config, stored);
    expect(live.payments.map((leg) => leg.changeMinor)).toStrictEqual([20, 20]);
    const reprint = buildReceiptDataFromPosOrder(stored, config);
    for (const receipt of [live, reprint]) {
      expect(receipt.payments.map((leg) => leg.amountMinor)).toStrictEqual([120, 50]);
      expect(receipt.changeDueMinor).toBe(40);
      expect(receipt.paidBack).toStrictEqual([{ method: 'cash', amountMinor: 10, kind: 'cash_returned' }]);
      expect(receipt).not.toHaveProperty('refundDueMinor');
    }
    for (const leg of reprint.payments) expect(leg).not.toHaveProperty('changeMinor');
  });

  it('T2: a later card cut to 0 next to an earlier kept card: one card row and the refund owed, live and reprint', () => {
    const { order, stored } = payBackSale(keptCardThenZeroCard);
    for (const receipt of [buildReceiptData(order, config, stored), buildReceiptDataFromPosOrder(stored, config)]) {
      expect(receipt.payments.map(({ method, amountMinor }) => ({ method, amountMinor }))).toStrictEqual([{ method: 'external', amountMinor: 50 }]);
      expect(receipt.changeDueMinor).toBe(0);
      expect(receipt.refundDueMinor).toBe(100);
      expect(receipt.paidBack).toStrictEqual([{ method: 'external', amountMinor: 100, kind: 'terminal_refund_owed' }]);
    }
  });

  it.each(['Card', ''])('V3/V3N: the live receipt carries only a non-empty descriptor title (%s)', (title) => {
    const { order, stored } = payBackSale([card]);
    const receipt = buildReceiptData(order, { ...config, paymentMethods: [{ ...paymentMethodOf('external'), id: 'reader', title }] }, stored);
    expect(receipt.paidBack).toStrictEqual([{ method: 'external', amountMinor: 30, kind: 'terminal_refund_owed', ...(title ? { methodTitle: title } : {}) }]);
    expect(receipt.refundDueMinor).toBe(30);
    expect(receipt.changeDueMinor).toBe(0);
  });

  it('a payment whose method the till does not know is named by its methodId, else its method, live and reprint (#3215)', () => {
    const { order, stored } = payBackSale([card, { ...card, id: 'card2', methodId: undefined }]);
    const known = { ...config, paymentMethods: [paymentMethodOf('cash')] };
    for (const receipt of [buildReceiptData(order, known, stored), buildReceiptDataFromPosOrder(stored, known)]) {
      expect(receipt.paidBack?.map((cut) => cut.methodTitle)).toStrictEqual(['reader', 'external']);
    }
  });

  it.each(['ordinary', 'store', 'resend'])('V0: no cut leaves the %s receipt byte for byte unchanged', (kind) => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false },
      ...(kind === 'store' ? { storeOrder: { id: '41', revision: 'r1' } } : {}) });
    builder.addLine({ productId: 'kept', name: 'Kept', unitPrice: { amount: 100, currency: 'USD' } });
    builder.addPayment({ method: 'cash', amountMinor: 120, ...(kind === 'store' ? { locked: true } : kind === 'resend' ? { reopened: true } : {}) });
    const order = builder.getSnapshot();
    const stored = { payments: [{ id: 'stored', method: 'cash' as const, amountMinor: 100, tenderedMinor: 120, changeMinor: 20 }] };
    const original = buildReceiptData(order, config);
    expect(JSON.stringify(buildReceiptData(order, config, stored))).toBe(JSON.stringify(original));
    expect(buildReceiptData(order, { ...config, paymentMethods: [paymentMethodOf('cash')] }, stored)).toStrictEqual(original);
    expect(original).not.toHaveProperty('paidBack');
    expect(original.changeDueMinor).toBe(kind === 'store' ? 0 : 20);
  });
  it('shows refund-due on a live reopened sale paid beyond its new total by locked legs, and no change', () => {
    const receipt = buildReceiptData({
      ...baseOrder, payments: [{ id: 'p1', method: 'external', amountMinor: 5000, locked: true }],
      totalMinor: 4200, display: { ...baseOrder.display, totalMinor: 4200 }, changeDueMinor: 800,
    }, config);
    expect(receipt.refundDueMinor).toBe(800);
    expect(receipt.changeDueMinor).toBe(0);
  });

  it('keeps a cash overpayment on a reopened sale as change, with no refund-due', () => {
    const receipt = buildReceiptData({
      ...baseOrder, payments: [{ id: 'p1', method: 'external', amountMinor: 3000, locked: true }, { id: 'p2', method: 'cash', amountMinor: 2000 }],
      totalMinor: 4200, display: { ...baseOrder.display, totalMinor: 4200 }, changeDueMinor: 800,
    }, config);
    expect(receipt.changeDueMinor).toBe(800);
    expect(receipt).not.toHaveProperty('refundDueMinor');
  });
});

describe('receipt change on a reopened sale with locked legs', () => {
  it('locked 50 above a new total of 30, no cash: change 0, refund-due 20', () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
    builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 3000, currency: 'USD' }, taxRates: [] });
    builder.addPayment({ method: 'external', amountMinor: 5000, locked: true });
    const receipt = buildReceiptData(builder.getSnapshot(), { storeName: 'Shop' });
    expect(receipt.changeDueMinor).toBe(0);
    expect(receipt.refundDueMinor).toBe(2000);
  });

  it('locked 20 below a new total of 30, cash 20: change 10, no refund-due', () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
    builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 3000, currency: 'USD' }, taxRates: [] });
    builder.addPayment({ method: 'external', amountMinor: 2000, locked: true });
    builder.addPayment({ method: 'cash', amountMinor: 2000 });
    const receipt = buildReceiptData(builder.getSnapshot(), { storeName: 'Shop' });
    expect(receipt.changeDueMinor).toBe(1000);
    expect(receipt).not.toHaveProperty('refundDueMinor');
  });

  it('locked 50 above a new total of 30, cash 10: change 10, refund-due 20', () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
    builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 3000, currency: 'USD' }, taxRates: [] });
    builder.addPayment({ method: 'external', amountMinor: 5000, locked: true });
    builder.addPayment({ method: 'cash', amountMinor: 1000 });
    const receipt = buildReceiptData(builder.getSnapshot(), { storeName: 'Shop' });
    expect(receipt.changeDueMinor).toBe(1000);
    expect(receipt.refundDueMinor).toBe(2000);
  });

  it('change is never negative and equals the cash change over a grid', () => {
    const total = 3000;
    for (const locked of [0, 1000, 2000, 3000, 5000]) {
      for (const cash of [0, 500, 1000, 2000, 4000]) {
        const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
        builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: total, currency: 'USD' }, taxRates: [] });
        if (locked > 0) builder.addPayment({ method: 'external', amountMinor: locked, locked: true });
        if (cash > 0) builder.addPayment({ method: 'cash', amountMinor: cash });
        const receipt = buildReceiptData(builder.getSnapshot(), { storeName: 'Shop' });
        expect(receipt.changeDueMinor, `locked ${locked} cash ${cash}`).toBeGreaterThanOrEqual(0);
        expect(receipt.changeDueMinor, `locked ${locked} cash ${cash}`).toBe(Math.max(0, cash - Math.max(0, total - locked)));
        expect(receipt.refundDueMinor ?? 0, `locked ${locked} cash ${cash}`).toBe(Math.max(0, locked - total));
      }
    }
  });
});

describe('receipt schema 1.4 blocks', () => {
  it("software.name defaults to TallyUI and takes the host's name", () => {
    expect(buildReceiptData(baseOrder, config).software.name).toBe('TallyUI');
    expect(buildReceiptData(baseOrder, { ...config, software: { name: 'WCPOS' } }).software.name).toBe('WCPOS');
  });

  it('fills the 1.4 defaults', () => {
    const receipt = buildReceiptData(baseOrder, config);
    expect(receipt.schemaVersion).toBe('1.4.0');
    expect(receipt.schemaVersion).toBe(RECEIPT_SCHEMA_VERSION);
    expect(receipt.software).toStrictEqual({ name: 'TallyUI', plugin_version: '', app_version: '', app_build: '', platform: '' });
    expect(receipt.register).toStrictEqual({ id: 'POS-1', name: '' });
    expect(receipt.fiscal).toStrictEqual({ document_type: 'sale', is_reprint: false, reprint_count: 0, qr_payload: '' });
  });

  it('has an empty register block without a register', () => {
    const { register, ...withoutRegister } = config;
    expect(buildReceiptData(baseOrder, withoutRegister).register).toStrictEqual({ id: '', name: '' });
  });

  it('takes the register name, software and fiscal inputs', () => {
    const receipt = buildReceiptData(baseOrder, {
      ...config, registerName: 'Front till',
      software: { app_version: '3.5.3', platform: 'web' },
      fiscal: { is_reprint: true, reprint_count: 2 },
    });
    expect(receipt.register.name).toBe('Front till');
    expect(receipt.software).toStrictEqual({ name: 'TallyUI', plugin_version: '', app_version: '3.5.3', app_build: '', platform: 'web' });
    expect(receipt.fiscal).toStrictEqual({ document_type: 'sale', is_reprint: true, reprint_count: 2, qr_payload: '' });
  });

  it('keeps the header unchanged', () => {
    const { header } = buildReceiptData(baseOrder, { ...config, registerName: 'Front till' });
    expect(header.register).toBe('POS-1');
    expect(header).not.toHaveProperty('registerName');
  });
});

describe('buildReceiptData', () => {
  const gb = { type: 'gb_vat', value: 'GB123456789' };
  const z9 = { type: 'zz_unknown', value: 'Z9' };

  it("T1: the header carries the customer's tax IDs with resolved labels", () => {
    const guestHeader = {
      storeName: 'Test Coffee Shop', storeAddress: '123 Main St', orderNumber: 'order-001',
      date: '2026-02-26T10:00:00Z', cashier: 'Bob', register: 'POS-1',
    };
    const eu = { type: 'eu_vat', value: 'DE123456789', country: 'DE' };
    const custom = { type: 'zz_custom', value: 'A1', label: 'Company reg' };
    const customer = { id: 'c1', name: 'Alice', taxIds: [gb, eu, custom, z9] };
    expect(buildReceiptData({ ...baseOrder, customer }, config).header).toStrictEqual({
      ...guestHeader, customer: 'Alice', customerTaxIds: [
        { ...gb, label: 'VAT No.' }, { ...eu, label: 'VAT ID' }, custom, { ...z9, label: 'Tax ID' },
      ],
    });
  });

  it('T1b: an own label beats the built-in label, and a prototype key is no type', () => {
    const custom = { type: 'gb_vat', value: 'X1', label: 'Company reg' };
    const prototypeKey = { type: 'constructor', value: 'Y1' };
    const customer = { id: 'c1', name: 'Alice', taxIds: [custom, prototypeKey] };
    expect(buildReceiptData({ ...baseOrder, customer }, config).header.customerTaxIds).toStrictEqual([custom, { ...prototypeKey, label: 'Tax ID' }]);
  });

  it('T2: no tax IDs, no key; a blank own label uses the built-in label', () => {
    const alice = { id: 'c1', name: 'Alice' };
    for (const customer of [{ ...alice, taxIds: [] }, alice, null]) {
      expect(buildReceiptData({ ...baseOrder, customer }, config).header).not.toHaveProperty('customerTaxIds');
    }
    const customer = { ...alice, taxIds: [{ ...gb, label: '  ' }] };
    expect(buildReceiptData({ ...baseOrder, customer }, config).header.customerTaxIds).toStrictEqual([{ ...gb, label: 'VAT No.' }]);
  });

  it("passes a line's attributes through and leaves them out when it has none", () => {
    const attributes = { Size: 'M', Color: 'Black' };
    const order = { ...baseOrder, lineItems: [{ ...baseOrder.lineItems[0], attributes }, { ...baseOrder.lineItems[1], attributes: {} }] };
    const [first, second] = buildReceiptData(order, config).lineItems;
    expect(first.attributes).toEqual(attributes);
    expect(first.attributes).not.toBe(attributes);
    expect(second).not.toHaveProperty('attributes');
    expect(buildReceiptData(baseOrder, config).lineItems[0]).not.toHaveProperty('attributes');
  });

  it("puts the customer's name, or else email, in the header, and nothing for a guest", () => {
    const guestHeader = {
      storeName: 'Test Coffee Shop', storeAddress: '123 Main St', orderNumber: 'order-001',
      date: '2026-02-26T10:00:00Z', cashier: 'Bob', register: 'POS-1',
    };
    expect(buildReceiptData({ ...baseOrder, customer: null }, config).header).toStrictEqual(guestHeader);
    expect(buildReceiptData({ ...baseOrder, customer: { id: 'c1', name: '', email: '' } }, config).header).toStrictEqual(guestHeader);
    expect(buildReceiptData({ ...baseOrder, customer: { id: 'c1', name: 'Alice', email: 'alice@test.com' } }, config).header)
      .toStrictEqual({ ...guestHeader, customer: 'Alice' });
    expect(buildReceiptData({ ...baseOrder, customer: { id: 'c1', name: '', email: 'alice@test.com' } }, config).header)
      .toStrictEqual({ ...guestHeader, customer: 'alice@test.com' });
  });

  it("uses the sale's billing person for customers and guests, inheriting billing only when addresses are absent", () => {
    const billing = { firstName: 'Grace', lastName: 'Hopper' };
    const addresses = { billing };
    expect(buildReceiptData({ ...baseOrder, addresses }, config).header.customer).toBe('Grace Hopper');
    expect(buildReceiptData({ ...baseOrder, customer: null, addresses }, config).header.customer).toBe('Grace Hopper');
    const customer = { id: 'c1', name: 'Alice', billing };
    expect(buildReceiptData({ ...baseOrder, customer, addresses: {} }, config).header.customer).toBe('Alice');
    expect(buildReceiptData({ ...baseOrder, customer }, config).header.customer).toBe('Grace Hopper');
  });

  it.each([
    { rates: [190000, 70000], amount: 1000, expected: [190, 70] },
    { rates: [190000, 70000, 50000], amount: 5, expected: [1, 1, 0] },
    { rates: [50000, 150000], amount: 10, expected: [0, 2] },
  ])('apportions tax by largest remainder: $rates', ({ rates, amount, expected }) => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
    rates.forEach((ratePpm, index) => builder.addLine({
      productId: `p${index}`, name: 'Item', unitPrice: { amount, currency: 'USD' }, taxRates: [{ ratePpm }],
    }));
    const order = builder.getSnapshot();
    const receipt = buildReceiptData(order, { storeName: 'Shop' });
    expect(receipt.totals.taxLines.map((line) => line.amountMinor)).toEqual(expected);
    expect(receipt.totals.taxLines.reduce((sum, line) => sum + line.amountMinor, 0)).toBe(order.taxMinor);
  });

  it('groups stacked taxes by code and rate across lines', () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
    const input = {
      productId: 'p1', name: 'Item', unitPrice: { amount: 1000, currency: 'USD' },
      taxRates: [{ code: 'STATE', ratePpm: 60000 }, { code: 'CITY', ratePpm: 25000 }],
    };
    builder.addLine(input);
    expect(buildReceiptData(builder.getSnapshot(), config).totals.taxLines).toEqual([
      { label: 'Tax 6%', code: 'STATE', ratePpm: 60000, amountMinor: 60 },
      { label: 'Tax 2.5%', code: 'CITY', ratePpm: 25000, amountMinor: 25 },
    ]);
    builder.addLine({ ...input, productId: 'p2' });
    builder.addLine({ ...input, productId: 'p3', taxRates: [{ code: 'CITY', ratePpm: 60000 }] });
    expect(buildReceiptData(builder.getSnapshot(), config).totals.taxLines).toEqual([
      { label: 'Tax 6%', code: 'STATE', ratePpm: 60000, amountMinor: 120 },
      { label: 'Tax 2.5%', code: 'CITY', ratePpm: 25000, amountMinor: 50 },
      { label: 'Tax 6%', code: 'CITY', ratePpm: 60000, amountMinor: 60 },
    ]);
  });

  it('keeps fractional percentages in default tax labels', () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 72500, pricesIncludeTax: false } });
    builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 1000, currency: 'USD' } });
    expect(buildReceiptData(builder.getSnapshot(), config).totals.taxLines[0].label).toBe('Tax 7.25%');
  });

  it('builds receipt header from config and order', () => {
    const receipt = buildReceiptData(baseOrder, config);
    expect(receipt.header.storeName).toBe('Test Coffee Shop');
    expect(receipt.header.storeAddress).toBe('123 Main St');
    expect(receipt.header.orderNumber).toBe('order-001');
    expect(receipt.header.cashier).toBe('Bob');
    expect(receipt.header.register).toBe('POS-1');
    expect(receipt.header.date).toBe('2026-02-26T10:00:00Z');
  });

  it('maps line items', () => {
    const receipt = buildReceiptData(baseOrder, config);
    expect(receipt.lineItems).toHaveLength(2);
    expect(receipt.lineItems[0]).toEqual({
      name: 'Espresso',
      sku: 'ESP-001',
      quantity: 2,
      unitPriceMinor: 450,
      lineTotalMinor: 900,
      displayAmountMinor: 900,
      displayDiscounts: [],
    });
  });

  it('maps discounts', () => {
    const receipt = buildReceiptData(baseOrder, config);
    expect(receipt.discounts).toHaveLength(1);
    expect(receipt.discounts[0]).toEqual({ label: 'Loyalty', amountMinor: 100 });
  });

  it('groups tax lines by rate with labels', () => {
    const receipt = buildReceiptData(baseOrder, config);
    expect(receipt.totals.taxLines).toHaveLength(2);
    expect(receipt.totals.taxLines).toContainEqual({
      label: 'VAT 10%',
      ratePpm: 100000,
      amountMinor: 90,
    });
    expect(receipt.totals.taxLines).toContainEqual({
      label: 'Reduced VAT 5%',
      ratePpm: 50000,
      amountMinor: 15,
    });
  });

  it('uses default tax label when not configured', () => {
    const receipt = buildReceiptData(baseOrder, { storeName: 'Shop' });
    const labels = receipt.totals.taxLines.map((t) => t.label);
    expect(labels).toContain('Tax 10%');
    expect(labels).toContain('Tax 5%');
  });

  it('calculates totals from order.display (ADR-063)', () => {
    const receipt = buildReceiptData(baseOrder, config);
    expect(receipt.totals.taxInclusive).toBe(false);
    expect(receipt.totals.subtotalMinor).toBe(1200);
    expect(receipt.totals.discountMinor).toBe(100);
    expect(receipt.totals.taxMinor).toBe(105);
    expect(receipt.totals.totalMinor).toBe(1205);
  });

  it('maps payments', () => {
    const receipt = buildReceiptData(baseOrder, config);
    expect(receipt.payments).toHaveLength(1);
    expect(receipt.payments[0]).toEqual({ method: 'cash', amountMinor: 1500, tender: { paidMinor: 1205, tenderedMinor: 1500, changeMinor: 295 } });
  });

  it('includes change due and footer', () => {
    const receipt = buildReceiptData(baseOrder, config);
    expect(receipt.changeDueMinor).toBe(295);
    expect(receipt.footer.note).toBe('Extra hot');
    expect(receipt.footer.barcode).toBe('order-001');
  });

  it('includes currency', () => {
    const receipt = buildReceiptData(baseOrder, config);
    expect(receipt.currency).toBe('USD');
  });

  it('marks a sale as awaiting the store only when requested', () => {
    expect(buildReceiptData(baseOrder, { ...config, awaitingStore: true }).awaitingStore).toBe(true);
    expect('awaitingStore' in buildReceiptData(baseOrder, { ...config, awaitingStore: false })).toBe(false);
    expect('awaitingStore' in buildReceiptData(baseOrder, config)).toBe(false);
  });

  it('handles empty order with no line items', () => {
    const emptyOrder: Order = {
      ...baseOrder,
      lineItems: [],
      discounts: [],
      payments: [],
      paidMinor: 0,
      subtotalMinor: 0,
      discountMinor: 0,
      taxMinor: 0,
      totalMinor: 0,
      display: { taxInclusive: false, subtotalMinor: 0, discountMinor: 0, taxMinor: 0, totalMinor: 0, lines: [], orderDiscountMinor: 0 },
      balanceDueMinor: 0,
      changeDueMinor: 0,
    };
    const receipt = buildReceiptData(emptyOrder, config);
    expect(receipt.lineItems).toHaveLength(0);
    expect(receipt.totals.taxLines).toHaveLength(0);
    expect(receipt.totals.totalMinor).toBe(0);
  });

  it('uses fallback label for discount without label or couponCode', () => {
    const orderWithUnlabeledDiscount: Order = {
      ...baseOrder,
      discounts: [
        { id: 'd1', type: 'percentage', value: 10, amountMinor: 120 },
      ],
    };
    const receipt = buildReceiptData(orderWithUnlabeledDiscount, config);
    expect(receipt.discounts[0].label).toBe('percentage discount');
  });

  // A: the line whose price has the other mode, converted; B: a line in the store's mode.
  it.each([
    { name: 'inclusive price, exclusive store', storeInclusive: false, ratePpm: 190000, a: 1000, aQty: 3, b: 1000,
      lineTotals: [2521, 1000], subtotalMinor: 3521, taxMinor: 669, totalMinor: 4190 },
    // Inclusive display's subtotal is before discounts, in the inclusive mode; with none, it equals the total.
    { name: 'exclusive price, inclusive store', storeInclusive: true, ratePpm: 190000, a: 1000, aQty: 3, b: 1000,
      lineTotals: [3570, 1000], subtotalMinor: 4570, taxMinor: 730, totalMinor: 4570 },
    // Per-line rounding would show A as 4 (tax 0.36¢ rounds to 0), but the order's one rounding of 0.76¢ gives 1¢.
    { name: 'sub-cent taxes, exclusive store', storeInclusive: false, ratePpm: 100000, a: 4, aQty: 1, b: 4,
      lineTotals: [3, 4], subtotalMinor: 7, taxMinor: 1, totalMinor: 8 },
  ])('shows a mixed-mode order\'s lines in the order\'s mode: $name', (row) => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => row.ratePpm, pricesIncludeTax: row.storeInclusive } });
    builder.addLine({ productId: 'a', name: 'A', unitPrice: { amount: row.a, currency: 'EUR', taxInclusive: !row.storeInclusive }, quantity: row.aQty });
    builder.addLine({ productId: 'b', name: 'B', unitPrice: { amount: row.b, currency: 'EUR' } });
    const receipt = buildReceiptData(builder.getSnapshot(), config);
    const lineTotals = receipt.lineItems.map((line) => line.lineTotalMinor);
    expect(lineTotals).toEqual(row.lineTotals);
    expect(receipt.totals).toMatchObject({ taxInclusive: row.storeInclusive, subtotalMinor: row.subtotalMinor, taxMinor: row.taxMinor, totalMinor: row.totalMinor });
    expectReceiptAddsUp(receipt);
    // The customer still pays each shelf amount in full: A's gross, or A's net plus its exact tax, plus B in the store's mode.
    const exclusiveTax = (amount: number) => roundMicrosToMinor(BigInt(amount * row.ratePpm));
    const shelfA = row.storeInclusive ? row.a * row.aQty + exclusiveTax(row.a * row.aQty) : row.a * row.aQty;
    const shelfB = row.storeInclusive ? row.b : row.b + exclusiveTax(row.b);
    expect(receipt.totals.totalMinor).toBe(shelfA + shelfB);
  });

  it.each([false, true])('shows line and order discounts, and its totals still add up (ADR-062; inclusive store: %s)', (storeInclusive) => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 190000, pricesIncludeTax: storeInclusive } });
    const lineId = builder.addLine({ productId: 'a', name: 'A', unitPrice: { amount: 1000, currency: 'EUR', taxInclusive: !storeInclusive }, quantity: 3 });
    builder.addLine({ productId: 'b', name: 'B', unitPrice: { amount: 999, currency: 'EUR' } });
    builder.addLine({ productId: 'c', name: 'C', unitPrice: { amount: 500, currency: 'EUR' } });
    builder.applyLineDiscount(lineId, { type: 'fixed', value: 250 });
    builder.applyOrderDiscount({ type: 'percentage', value: 15, label: 'Staff' });
    const order = builder.getSnapshot();
    const receipt = buildReceiptData(order, config);
    const orderDiscount = order.discounts[0].amountMinor;
    expect(orderDiscount).toBe(Math.round((2750 + 999 + 500) * 0.15));
    expect(receipt.discounts).toEqual([{ label: 'Staff', amountMinor: orderDiscount }]);
    // Each line still shows its own discount, in its own mode (ADR-062); unlike before ADR-063, A's mode differs
    // from the store's, so these no longer sum to totals.discountMinor (that's the display figure; see backlog 48).
    const lineDiscounts = receipt.lineItems.map((line) => line.discountMinor ?? 0);
    expect(lineDiscounts).toEqual(order.lineItems.map((li) => li.discountMinor));
    expect(lineDiscounts.every((amount) => amount > 0)).toBe(true);
    expect(receipt.totals.discountMinor).toBe(order.display.discountMinor);
    expectReceiptAddsUp(receipt);
  });

  it('has no discount shown when the order has none', () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 100000, pricesIncludeTax: false } });
    builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 1000, currency: 'USD' } });
    const receipt = buildReceiptData(builder.getSnapshot(), config);
    expect(receipt.totals.discountMinor).toBe(0);
    expectReceiptAddsUp(receipt);
  });

  it.each([
    { taxInclusive: false, display: { subtotalMinor: 1000, discountMinor: 200, taxMinor: 80, totalMinor: 880 } },
    { taxInclusive: true, display: { subtotalMinor: 1000, discountMinor: 200, taxMinor: 73, totalMinor: 800 } },
  ])('single-mode store with a line and an order discount: totals come from order.display exactly (inclusive: $taxInclusive)', (row) => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 100000, pricesIncludeTax: row.taxInclusive } });
    const lineId = builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 1000, currency: 'USD' } });
    builder.applyLineDiscount(lineId, { type: 'percentage', value: 10 });
    builder.applyOrderDiscount({ type: 'fixed', value: 100 });
    const receipt = buildReceiptData(builder.getSnapshot(), config);
    expect(receipt.totals).toMatchObject({ taxInclusive: row.taxInclusive, ...row.display });
    expectReceiptAddsUp(receipt);
  });

  it.each([
    { taxInclusive: false, display: { subtotalMinor: 3521, discountMinor: 88, taxMinor: 652, totalMinor: 4085 } },
    { taxInclusive: true, display: { subtotalMinor: 4190, discountMinor: 105, taxMinor: 652, totalMinor: 4085 } },
  ])('mixed cart (one inclusive line, one exclusive line) with an order discount, in each display mode (inclusive: $taxInclusive)', (row) => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 190000, pricesIncludeTax: row.taxInclusive } });
    builder.addLine({ productId: 'a', name: 'Inclusive', unitPrice: { amount: 1000, currency: 'EUR', taxInclusive: true }, quantity: 3 });
    builder.addLine({ productId: 'b', name: 'Exclusive', unitPrice: { amount: 1000, currency: 'EUR', taxInclusive: false } });
    builder.applyOrderDiscount({ type: 'fixed', value: 100 });
    const receipt = buildReceiptData(builder.getSnapshot(), config);
    expect(receipt.totals).toMatchObject({ taxInclusive: row.taxInclusive, ...row.display });
    expectReceiptAddsUp(receipt);
  });

  it('the medusapos receipt prints the line at 400 above Subtotal 400 and a Discount row of 90, not 310', () => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 250000, pricesIncludeTax: false } });
    builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 400, currency: 'EUR' } });
    builder.applyOrderDiscount({ type: 'fixed', value: 90, label: 'Promo' });
    const receipt = buildReceiptData(builder.getSnapshot(), config);
    expect(receipt.lineItems[0]).toMatchObject({ displayAmountMinor: 400, displayDiscounts: [], lineTotalMinor: 310 });
    expect(receipt.orderDiscountMinor).toBe(90);
    expect(receipt.totals).toMatchObject({ subtotalMinor: 400, discountMinor: 90, taxMinor: 78, totalMinor: 388 });
    expectReceiptAddsUp(receipt);
  });

  it.each([false, true])('prints each line before discounts, its own discounts as labelled rows, and the order row (inclusive store: %s)', (storeInclusive) => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 190000, pricesIncludeTax: storeInclusive } });
    const a = builder.addLine({ productId: 'a', name: 'A', quantity: 3, unitPrice: { amount: 1000, currency: 'EUR', taxInclusive: true } });
    const b = builder.addLine({ productId: 'b', name: 'B', unitPrice: { amount: 999, currency: 'EUR', taxInclusive: false } });
    builder.applyLineDiscount(a, { type: 'percentage', value: 10, label: 'Ten' });
    builder.applyLineDiscount(a, { type: 'fixed', value: 150, couponCode: 'SAVE' });
    builder.applyLineDiscount(b, { type: 'fixed', value: 99 });
    builder.applyOrderDiscount({ type: 'percentage', value: 15 });
    const order = builder.getSnapshot();
    const receipt = buildReceiptData(order, config);
    expect(receipt.lineItems.map((li) => [li.displayAmountMinor, li.displayDiscounts])).toEqual(storeInclusive
      ? [[3000, [{ label: 'Ten', amountMinor: 300 }, { label: 'SAVE', amountMinor: 150 }]], [1189, [{ label: 'fixed discount', amountMinor: 118 }]]]
      : [[2521, [{ label: 'Ten', amountMinor: 252 }, { label: 'SAVE', amountMinor: 126 }]], [999, [{ label: 'fixed discount', amountMinor: 99 }]]]);
    expect(receipt.orderDiscountMinor).toBe(order.display.orderDiscountMinor);
    expectReceiptAddsUp(receipt);
  });
});

it('C15 (ADR-094 carry): two cash picks of 3.33, at 3.35 (+0.02) and 3.30 (-0.03), print a Rounding row of -0.01 and a total of 6.65', () => {
  const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
  const a = builder.addLine({ productId: 'p1', name: 'Item A', unitPrice: { amount: 333, currency: 'USD' }, taxRates: [] });
  const b = builder.addLine({ productId: 'p2', name: 'Item B', unitPrice: { amount: 333, currency: 'USD' }, taxRates: [] });
  builder.addPayment({ method: 'cash', amountMinor: 335, tenderedMinor: 335, changeMinor: 0, units: { [a]: 1 } }, { minor: 2 });
  builder.addPayment({ method: 'cash', amountMinor: 330, tenderedMinor: 330, changeMinor: 0, units: { [b]: 1 } }, { minor: -3 });
  const live = buildReceiptData(builder.getSnapshot(), config);
  expect(live.payments.map((leg) => leg.amountMinor)).toEqual([335, 330]);
  expect(live.rounding).toEqual({ name: 'Rounding', amountMinor: -1 });
  // The finalized sale's total counts the rounding (ADR-094 detail 5): 6.66 of goods less 0.01.
  const receipt = buildReceiptDataFromPosOrder(finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 12, cashRounding: true } }), config);
  expect(receipt.payments.map((leg) => leg.amountMinor)).toEqual([335, 330]);
  expect(receipt.rounding).toEqual({ name: 'Rounding', amountMinor: -1 });
  expect(receipt.totals.totalMinor).toBe(665);
});

describe('tax exemption on the live receipt', () => {
  const item = { productId: 'p', name: 'Item', taxClass: 'standard', unitPrice: { amount: 1000, currency: 'EUR' } }; // 1 × €10
  const taxContext = { pricesIncludeTax: false, rounding: { granularity: 'per_line_items', mode: 'half_up' }, getTaxRatePpm: () => 190000 } as const;

  it('R1 marks the exempt per-line sale and leaves the item net unchanged', () => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext });
    builder.addLine(item);
    builder.setTaxExempt(true);
    const { totals } = buildReceiptData(builder.getSnapshot(), config);
    expect(totals.taxExempt).toBe(true);
    expect(totals.taxMinor).toBe(0); // 1000 × 0% = 0
    expect(totals.totalMinor).toBe(1000); // 1000 + 0 tax
  });

  it('R2 leaves the exemption key off the same item sold with tax', () => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext });
    builder.addLine(item);
    const { totals } = buildReceiptData(builder.getSnapshot(), config);
    expect('taxExempt' in totals).toBe(false);
    expect(totals.totalMinor).toBe(1190); // 1000 + (1000 × 19%) = 1190
  });

  it('R3 marks the exempt Woo sale even with no line tax rows', () => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false,
      rounding: { granularity: 'woocommerce', roundAtSubtotal: false }, getTaxRatePpm: () => { throw new Error('Woo uses the rate list'); },
      getTaxRates: () => [{ id: 1, code: 'standard', label: 'VAT', rate: '19.0000', priority: 1, compound: false, shipping: true }] } });
    builder.addLine(item);
    builder.setTaxExempt(true);
    const order = builder.getSnapshot();
    expect(order.lineItems[0].taxLines).toEqual([]);
    expect(buildReceiptData(order, config).totals.taxExempt).toBe(true);
  });

  it('G1 leaves the exemption key off a non-exempt zero-rate sale', () => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { ...taxContext, getTaxRatePpm: () => 0 } });
    builder.addLine(item);
    const { totals } = buildReceiptData(builder.getSnapshot(), config);
    expect('taxExempt' in totals).toBe(false);
    expect(totals.taxMinor).toBe(0); // 1000 × 0% = 0
    expect(totals.totalMinor).toBe(1000); // 1000 + 0 tax
  });

  it('G2 leaves the exemption key off a snapshot with charged tax despite its flag', () => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext });
    builder.addLine(item);
    const { totals } = buildReceiptData({ ...builder.getSnapshot(), taxExempt: true as const }, config);
    expect('taxExempt' in totals).toBe(false);
    expect(totals.taxMinor).toBe(190); // 1000 × 19% = 190
  });
});

describe('receipt paper gaps (#2051, #2052)', () => {
  it('BR-G1a: config.orderNumber, trimmed, is the Order row; the barcode keeps the local id', () => {
    const receipt = buildReceiptData(baseOrder, { ...config, orderNumber: ' DEMO-12 ' });
    expect(receipt.header.orderNumber).toBe('DEMO-12');
    expect(receipt.footer.barcode).toBe(baseOrder.id);
  });

  it("BR-G1b: the stored order's displayId is next, then the local id", () => {
    const serverRefs = { orderId: 's13', displayId: 'DEMO-13', totalMinor: baseOrder.totalMinor };
    expect(buildReceiptData(baseOrder, config, { payments: [], serverRefs }).header.orderNumber).toBe('DEMO-13');
    expect(buildReceiptData(baseOrder, config).header.orderNumber).toBe(baseOrder.id);
  });

  it("BR-G2a: a leg other than cash or external takes its descriptor's trimmed title", () => {
    const gift = { ...paymentMethodOf('external'), id: 'gift', title: ' Gift card ' };
    const receipt = buildReceiptData({ ...baseOrder, payments: [
      { id: 'a', method: 'card', amountMinor: 500 },
      { id: 'b', method: 'external', methodId: 'gift', amountMinor: 500 },
      { id: 'c', method: 'voucher', methodId: 'gift', amountMinor: 500 },
    ] }, { ...config, paymentMethods: [gift] });
    expect(receipt.payments[2]).toMatchObject({ method: 'voucher', methodTitle: 'Gift card' });
    expect('methodTitle' in receipt.payments[0]).toBe(false);
    expect('methodTitle' in receipt.payments[1]).toBe(false);
  });

  it('BR-G2b: cash and external legs never take a title, even with matching descriptors', () => {
    const receipt = buildReceiptData({ ...baseOrder, payments: [
      { id: 'a', method: 'cash', amountMinor: 700 },
      { id: 'b', method: 'external', amountMinor: 800 },
    ] }, { ...config, paymentMethods: [{ ...paymentMethodOf('cash'), title: 'Notes' }, { ...paymentMethodOf('external'), title: 'Reader' }] });
    for (const row of receipt.payments) expect('methodTitle' in row).toBe(false);
  });
});

it('#2055: cashierKind till reaches the header; staff and unset leave no cashierKind key', () => {
  expect(buildReceiptData(baseOrder, { ...config, cashier: 'Front till', cashierKind: 'till' }).header.cashierKind).toBe('till');
  for (const staff of [config, { ...config, cashierKind: 'staff' as const }]) {
    const data = buildReceiptData(baseOrder, staff);
    expect('cashierKind' in data.header).toBe(false);
    expect(data.header.cashier).toBe('Bob');
  }
});
