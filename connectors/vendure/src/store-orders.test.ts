import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConnectorUnauthorizedError, UnsupportedOrderFilterError, UnsupportedOrderSortError, type StoreOrder } from '@tallyui/core';
import { createVendureConnector } from './index';
import type { VendureOrder } from './orders';
import { createVendureOrders, toVendureStoreOrder } from './store-orders';

const context = {
  connectorId: 'vendure', baseUrl: 'https://vendure.test',
  headers: { Authorization: 'Bearer admin-token', 'vendure-token': 'channel-token' },
  signal: new AbortController().signal,
};
const fixture: VendureOrder = {
  id: '12', code: 'ORDER-12', state: 'PaymentSettled', active: false,
  orderPlacedAt: '2026-01-02T11:00:00.000+01:00', updatedAt: '2026-01-02T10:01:00.000Z',
  currencyCode: 'USD', totalQuantity: 3, total: 1500, totalWithTax: 1749,
  customer: { id: '1', firstName: 'Ada', lastName: 'Lovelace', emailAddress: 'ada@example.com' },
  customFields: {
    tallyClientOrderId: 'client-12', tallySaleAt: '2026-01-02T10:00:00.000Z',
    tallyRegisterId: 'register-1', tallySessionId: 'session-1', tallyCashierRef: null,
    tallyRejected: false, tallyRejectedClientOrderId: null,
    tallyPayments: null, tallySnapshot: null, tallyShipping: null,
  },
  lines: [{
    id: 'line-1', quantity: 2, orderPlacedQuantity: 2, taxRate: 20,
    productVariant: { id: 'variant-1', name: 'Coffee', sku: 'COFFEE' },
    proratedUnitPrice: 450, proratedUnitPriceWithTax: 540, proratedLinePrice: 900, proratedLinePriceWithTax: 1080,
    unitPrice: 600, unitPriceWithTax: 720, linePrice: 1200, linePriceWithTax: 1440,
    discountedLinePrice: 1000, discountedLinePriceWithTax: 1200,
    discounts: [{ description: 'Line promotion', amount: -200, amountWithTax: -240 }],
    customFields: {
      tallyCustomName: 'Till coffee', tallyCustomSku: 'TILL-COFFEE', tallyUnitPrice: 600,
      tallyPriceIncludesTax: false, tallyClientLineId: 'client-line-1',
    },
  }, {
    id: 'line-2', quantity: 1, orderPlacedQuantity: 1, taxRate: 7.25,
    productVariant: { id: 'variant-2', name: 'Tea', sku: 'TEA' },
    proratedUnitPrice: 400, proratedUnitPriceWithTax: 429, proratedLinePrice: 400, proratedLinePriceWithTax: 429,
    unitPrice: 400, unitPriceWithTax: 429, linePrice: 400, linePriceWithTax: 429,
    discountedLinePrice: 400, discountedLinePriceWithTax: 429, discounts: [],
    customFields: {
      tallyCustomName: null, tallyCustomSku: null, tallyUnitPrice: null,
      tallyPriceIncludesTax: null, tallyClientLineId: 'client-line-2',
    },
  }],
  shippingLines: [{ shippingMethod: { name: 'Delivery' }, price: 200, priceWithTax: 240, discountedPrice: 100, discountedPriceWithTax: 120 }],
  surcharges: [{ id: 's1', description: 'Service', sku: 'SERVICE', price: 100, priceWithTax: 120 }],
  subTotal: 1300, subTotalWithTax: 1509, shipping: 100, shippingWithTax: 120,
  taxSummary: [
    { description: 'Standard', taxRate: 20, taxBase: 1100, taxTotal: 220 },
    { description: 'Reduced', taxRate: 7.25, taxBase: 400, taxTotal: 29 },
  ],
  discounts: [{ description: 'Promotion', amount: -400, amountWithTax: -480 }],
  couponCodes: ['COFFEE'],
  payments: [{
    id: 'payment-1', method: 'cash', amount: 1500, state: 'Settled', transactionId: '',
    createdAt: '2026-01-02T10:00:00.000Z', metadata: {},
    refunds: [
      { id: 'refund-1', createdAt: '2026-01-02T11:00:00.000Z', total: 600, items: 600, shipping: 0, adjustment: 0, state: 'Settled', reason: 'Return', metadata: {}, lines: [{ orderLineId: 'line-1', quantity: 1 }] },
      { id: 'refund-2', total: 120, items: 0, shipping: 120, adjustment: 0, state: 'Pending', reason: '', metadata: {}, lines: [] },
      { id: 'refund-3', total: 240, items: 240, shipping: 0, adjustment: 0, state: 'Failed', reason: 'Failed return', metadata: {}, lines: [] },
    ],
  }, {
    id: 'payment-2', method: 'card', amount: 249, state: 'Authorized', transactionId: 'card-1',
    createdAt: '2026-01-02T10:00:00.000Z', metadata: {}, refunds: [],
  }, {
    id: 'payment-3', method: 'declined-card', amount: 1749, state: 'Declined', transactionId: '',
    createdAt: '2026-01-02T10:00:00.000Z', metadata: {}, refunds: [],
  }],
};
const plainFixture: VendureOrder = {
  id: '20', code: 'ORDER-20', state: 'PaymentSettled', active: false,
  orderPlacedAt: '2026-01-03T10:00:00.000Z', updatedAt: '2026-01-03T10:01:00.000Z',
  currencyCode: 'USD', totalQuantity: 1, total: 100, totalWithTax: 120, customer: null,
  lines: [{
    id: 'line-20', quantity: 1, orderPlacedQuantity: 1, taxRate: 20,
    productVariant: { id: 'variant-20', name: 'Coffee', sku: '' },
    proratedUnitPrice: 100, proratedUnitPriceWithTax: 120, proratedLinePrice: 100, proratedLinePriceWithTax: 120,
    unitPrice: 100, unitPriceWithTax: 120, linePrice: 100, linePriceWithTax: 120,
    discountedLinePrice: 100, discountedLinePriceWithTax: 120, discounts: [],
  }],
  shippingLines: [], surcharges: [], subTotal: 100, subTotalWithTax: 120, shipping: 0, shippingWithTax: 0,
  taxSummary: [{ description: 'Standard', taxRate: 20, taxBase: 100, taxTotal: 20 }],
  discounts: [], couponCodes: [],
};

afterEach(() => vi.restoreAllMocks());

describe('Vendure order addresses', () => {
  it('V1 maps all nine parts of each address and uses the country code', () => {
    const billingAddress = {
      fullName: 'Bob Smith', company: 'Books', streetLine1: '1 Markt', streetLine2: 'Floor 2',
      city: 'Leipzig', province: 'Saxony', postalCode: '04109', countryCode: 'DE', country: 'Germany', phoneNumber: '+49 123',
    };
    const shippingAddress = {
      fullName: 'Sam Lee', company: 'Coffee', streetLine1: '2 Main St', streetLine2: 'Unit 3',
      city: 'Portland', province: 'OR', postalCode: '97201', countryCode: 'US', country: 'United States', phoneNumber: '+1 456',
    };
    const order = toVendureStoreOrder({ ...fixture, billingAddress, shippingAddress }, false);
    expect(order.billingAddress).toStrictEqual({
      firstName: 'Bob Smith', company: 'Books', address1: '1 Markt', address2: 'Floor 2',
      city: 'Leipzig', state: 'Saxony', postcode: '04109', country: 'DE', phone: '+49 123',
    });
    expect(order.shippingAddress).toStrictEqual({
      firstName: 'Sam Lee', company: 'Coffee', address1: '2 Main St', address2: 'Unit 3',
      city: 'Portland', state: 'OR', postcode: '97201', country: 'US', phone: '+1 456',
    });
  });

  it('V2 omits addresses with only null parts', () => {
    const empty = {
      fullName: null, company: null, streetLine1: null, streetLine2: null, city: null,
      province: null, postalCode: null, countryCode: null, phoneNumber: null,
    };
    const order = toVendureStoreOrder({ ...fixture, billingAddress: empty, shippingAddress: empty }, false);
    expect(order).not.toHaveProperty('billingAddress');
    expect(order).not.toHaveProperty('shippingAddress');
  });

  it('V3 omits null addresses', () => {
    const order = toVendureStoreOrder({ ...fixture, billingAddress: null, shippingAddress: null }, false);
    expect(order).not.toHaveProperty('billingAddress');
    expect(order).not.toHaveProperty('shippingAddress');
  });

  it('V4 leaves missing addresses absent', () => {
    const order = toVendureStoreOrder(fixture, false);
    expect(order).not.toHaveProperty('billingAddress');
    expect(order).not.toHaveProperty('shippingAddress');
  });

  it('V5 keeps only the billing city when every other part is an empty string', () => {
    const billingAddress = {
      fullName: '', company: '', streetLine1: '', streetLine2: '', city: 'Leipzig',
      province: '', postalCode: '', countryCode: '', phoneNumber: '',
    };
    const order = toVendureStoreOrder({ ...fixture, billingAddress, shippingAddress: null }, false);
    expect(order.billingAddress).toStrictEqual({ city: 'Leipzig' });
    expect(order).not.toHaveProperty('shippingAddress');
  });
});

describe('Vendure order money precision', () => {
  const yen = { ...fixture, currencyCode: 'JPY' };

  it('reads the order total independently of the rounded line totals', () => {
    const lines = yen.lines.map((line) => ({ ...line, linePrice: 19950, linePriceWithTax: 19950, proratedLinePrice: 19950, proratedLinePriceWithTax: 19950 }));
    const order = toVendureStoreOrder({ ...yen, lines, total: 39900, totalWithTax: 39900 }, false);
    expect(order.lines.map((line) => line.totalMinor)).toEqual([200, 200]);
    expect(order.totalMinor).toBe(399);
  });

  it('rounds the gross and the net once each for line tax', () => {
    const lines = [{ ...yen.lines[0], linePrice: 39950, linePriceWithTax: 43945, proratedLinePrice: 39950, proratedLinePriceWithTax: 43945 }];
    const line = toVendureStoreOrder({ ...yen, lines }, false).lines[0];
    expect(line.subtotalTaxMinor).toBe(39);
    expect(line.subtotalMinor + line.subtotalTaxMinor).toBe(439);
    expect(line.taxMinor).toBe(39);
    expect(line.totalMinor + line.taxMinor).toBe(439);
  });

  it('keeps shipping and fee gross rounded once', () => {
    const shippingLines = [{ ...yen.shippingLines[0], price: 19950, priceWithTax: 21945, discountedPrice: 19950, discountedPriceWithTax: 21945 }];
    const surcharges = [{ ...yen.surcharges[0], price: 19950, priceWithTax: 21945 }];
    const order = toVendureStoreOrder({ ...yen, shippingLines, surcharges }, false);
    for (const charge of [order.shipping[0], order.fees[0]]) {
      expect(charge.totalMinor).toBe(200);
      expect(charge.taxMinor).toBe(19);
      expect(charge.totalMinor + charge.taxMinor).toBe(219);
    }
  });

  it("reads the order net as Vendure's total", () => {
    const order = toVendureStoreOrder({ ...yen, total: 19950, totalWithTax: 21945 }, false);
    expect(order.totalMinor).toBe(219);
    expect(order.taxMinor).toBe(19);
    expect(order.totalMinor - order.taxMinor).toBe(200);
  });

  it('rounds the discount gross once', () => {
    for (const [amount, amountWithTax, expectedTax] of [[-150, -165, 0], [-150, -180, 1], [-125, -170, 0]]) {
      const discount = { description: 'Promotion', amount, amountWithTax };
      const order = toVendureStoreOrder({ ...yen, discounts: [discount, discount] }, false);
      expect(order.discountMinor).toBe(3);
      expect(order.discountTaxMinor).toBe(expectedTax);
    }
  });

  it('sums raw discounts before rounding', () => {
    const discount = { description: 'Promotion', amount: -150, amountWithTax: -150 };
    expect(toVendureStoreOrder({ ...yen, discounts: [discount, discount] }, false).discountMinor).toBe(3);
  });

  it('rescales both payments and refunds', () => {
    const payment = yen.payments![0];
    const payments = [{ ...payment, amount: 39900, refunds: [{ ...payment.refunds[0], total: 19950 }] }];
    const order = toVendureStoreOrder({ ...yen, payments }, false);
    expect(order.payments[0].amountMinor).toBe(399);
    expect(order.refunds[0].amountMinor).toBe(200);
  });

  it('uses the connector precision in getOrders', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ data: { order: { ...fixture, totalWithTax: 17490 } } }));
    const orders = await createVendureConnector({ moneyPrecision: 3 }).getOrders!(context, [fixture.id]);
    expect(orders[0].totalMinor).toBe(1749);
  });
});

describe('Vendure store orders', () => {
  it.each(['{"version":1,"taxExempt":true}', '{"taxExempt":true}'])('maps the exempt marker from %j', (tallySnapshot) => {
    const customFields = { ...fixture.customFields!, tallySnapshot };
    expect(toVendureStoreOrder({ ...fixture, customFields }, false).taxExempt).toBe(true);
  });

  it.each([
    null, '{"version":1}', '{"taxExempt":false}', '{"taxExempt":"true"}', '{"taxExempt":1}',
    'not json', 'true', '[{"taxExempt":true}]', 'null', '{"display":{"taxExempt":true}}',
    { taxExempt: true } as unknown as string,
  ])('omits taxExempt for snapshot %j', (tallySnapshot) => {
    const customFields = { ...fixture.customFields!, tallySnapshot };
    expect(toVendureStoreOrder({ ...fixture, customFields }, false)).not.toHaveProperty('taxExempt');
  });

  it.each([{}, null])('omits taxExempt for customFields %j', (fields) => {
    const customFields = fields as unknown as NonNullable<VendureOrder['customFields']>;
    expect(toVendureStoreOrder({ ...fixture, customFields }, false)).not.toHaveProperty('taxExempt');
  });

  it('omits taxExempt when customFields is absent', () => {
    const order = { ...fixture };
    delete order.customFields;
    expect(toVendureStoreOrder(order, false)).not.toHaveProperty('taxExempt');
  });

  it('maps a till order with plugin fields', () => {
    const expected: StoreOrder = {
      id: '12', reference: 'ORDER-12', clientOrderId: 'client-12', status: 'PaymentSettled',
      placedAt: '2026-01-02T10:00:00.000Z', currency: 'USD', pricesIncludeTax: false,
      customer: { id: '1', name: 'Ada Lovelace', email: 'ada@example.com' },
      lines: [{
        id: 'line-1', clientLineId: 'client-line-1', variantId: 'variant-1', name: 'Till coffee', sku: 'TILL-COFFEE',
        quantity: 2, subtotalMinor: 1200, subtotalTaxMinor: 240, totalMinor: 900, taxMinor: 180,
      }, {
        id: 'line-2', clientLineId: 'client-line-2', variantId: 'variant-2', name: 'Tea', sku: 'TEA',
        quantity: 1, subtotalMinor: 400, subtotalTaxMinor: 29, totalMinor: 400, taxMinor: 29,
      }],
      fees: [{ name: 'Service', totalMinor: 100, taxMinor: 20 }],
      shipping: [{ name: 'Delivery', totalMinor: 100, taxMinor: 20 }],
      coupons: [],
      taxLines: [
        { label: 'Standard', ratePpm: 200000, amountMinor: 220 },
        { label: 'Reduced', ratePpm: 72500, amountMinor: 29 },
      ],
      discountMinor: 400, discountTaxMinor: 80, taxMinor: 249, totalMinor: 1749,
      payments: [{ method: 'cash', amountMinor: 1500 }, { method: 'card', amountMinor: 249 }],
      refunds: [{ id: 'refund-1', amountMinor: 600, reason: 'Return', refundedAt: '2026-01-02T11:00:00.000Z' }, { id: 'refund-2', amountMinor: 120 }],
    };
    expect(toVendureStoreOrder(fixture, false)).toStrictEqual(expected);
  });

  it('RA3: a refund with an unreadable createdAt has no refundedAt', () => {
    const order = structuredClone(fixture);
    order.payments![0]!.refunds[0]!.createdAt = 'nope';
    const refund = toVendureStoreOrder(order, false).refunds[0];
    expect(refund?.id).toBe('refund-1');
    expect(refund).not.toHaveProperty('refundedAt');
  });

  it('maps an order without plugin fields', () => {
    const result = toVendureStoreOrder(plainFixture, false);
    expect(result).not.toHaveProperty('clientOrderId');
    expect(result.lines[0]).not.toHaveProperty('clientLineId');
    expect(result.lines[0]).not.toHaveProperty('sku');
    expect(result.customer).toBeNull();
    expect(result.payments).toStrictEqual([]);
    expect(result.refunds).toStrictEqual([]);
    expect(Object.is(result.discountMinor, 0)).toBe(true);
    expect(Object.is(result.discountTaxMinor, 0)).toBe(true);
  });

  it('rejects an order that was never placed or has a bad date', () => {
    for (const orderPlacedAt of [null, 'not a date']) {
      expect(() => toVendureStoreOrder({ ...fixture, orderPlacedAt }, false)).toThrow('Vendure sent an unexpected order response');
    }
  });

  it('lists the first page newest first with detail fields', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ data: { orders: { items: [fixture], totalItems: 10 } } }));
    await expect(createVendureOrders().listOrders(context)).resolves.toStrictEqual({ orders: [toVendureStoreOrder(fixture, false)], hasMore: true, total: 10 });
    const sent = JSON.parse(spy.mock.calls[0]![1]!.body as string);
    expect(sent.variables).toStrictEqual({ options: {
      skip: 0, take: 25, sort: { orderPlacedAt: 'DESC', id: 'DESC' }, filter: { orderPlacedAt: { isNull: false } },
    } });
    expect(sent.query).toContain('proratedLinePrice');
    expect(sent.query).toMatch(/refunds \{ id createdAt /);
    expect(sent.query).toContain('tallyClientOrderId');
  });

  it('pages, clamps and searches', async () => {
    const spy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ data: { orders: { items: [fixture], totalItems: 21 } } }))
      .mockResolvedValueOnce(Response.json({ data: { orders: { items: Array.from({ length: 10 }, () => fixture), totalItems: 21 } } }))
      .mockResolvedValueOnce(Response.json({ data: { orders: { items: Array.from({ length: 10 }, () => fixture), totalItems: 21 } } }));
    const { listOrders } = createVendureOrders();
    await expect(listOrders(context, { page: 3, perPage: 10 })).resolves.toStrictEqual({ orders: [toVendureStoreOrder(fixture, false)], hasMore: false, total: 21 });
    expect(JSON.parse(spy.mock.calls[0]![1]!.body as string).variables.options).toMatchObject({ skip: 20, take: 10 });
    expect((await listOrders(context, { page: 2, perPage: 10 })).hasMore).toBe(true);
    expect((await listOrders(context, { page: 2, perPage: 10 })).total).toBe(21);
    expect(JSON.parse(spy.mock.calls[1]![1]!.body as string).variables.options).toMatchObject({ skip: 10, take: 10 });
    for (const [perPage, take] of [[500, 100], [0, 1], [2.7, 2]]) {
      spy.mockResolvedValueOnce(Response.json({ data: { orders: { items: [], totalItems: 0 } } }));
      await listOrders(context, { perPage });
      expect(JSON.parse(spy.mock.calls.at(-1)![1]!.body as string).variables.options.take).toBe(take);
    }
    for (const page of [0, -2, NaN]) {
      spy.mockResolvedValueOnce(Response.json({ data: { orders: { items: [], totalItems: 0 } } }));
      await listOrders(context, { page });
      expect(JSON.parse(spy.mock.calls.at(-1)![1]!.body as string).variables.options.skip).toBe(0);
    }
    spy.mockResolvedValueOnce(Response.json({ data: { orders: { items: [], totalItems: 0 } } }));
    await listOrders(context, { search: '  ORD ' });
    expect(JSON.parse(spy.mock.calls.at(-1)![1]!.body as string).variables.options.filter._or).toStrictEqual([
      { code: { contains: 'ORD' } }, { customerLastName: { contains: 'ORD' } },
    ]);
    spy.mockResolvedValueOnce(Response.json({ data: { orders: { items: [], totalItems: 0 } } }));
    await listOrders(context, { search: ' ' });
    expect(JSON.parse(spy.mock.calls.at(-1)![1]!.body as string).variables.options.filter).not.toHaveProperty('_or');
  });

  it('sends every filter in the query', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ data: { orders: { items: [fixture], totalItems: 21 } } }));
    await expect(createVendureOrders().listOrders(context, {
      status: 'PaymentSettled', cashierId: 'cashier-1', registerId: 'register-1',
      dateRange: { after: '2026-11-11T13:00:00.000Z', before: '2026-11-12T13:00:00.000Z' },
      page: 2, perPage: 10,
    })).resolves.toStrictEqual({ orders: [toVendureStoreOrder(fixture, false)], hasMore: true, total: 21 });
    expect(JSON.parse(spy.mock.calls[0]![1]!.body as string).variables.options).toStrictEqual({
      skip: 10, take: 10, sort: { orderPlacedAt: 'DESC', id: 'DESC' },
      filter: {
        orderPlacedAt: { after: '2026-11-11T12:59:59.999Z', before: '2026-11-12T13:00:00.000Z' },
        state: { in: ['PaymentSettled'] },
        tallyRegisterId: { eq: 'register-1' }, tallyCashierRef: { eq: 'cashier-1' },
      },
    });
  });

  it('sends an after-only range as after less 1 ms', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ data: { orders: { items: [], totalItems: 0 } } }));
    await createVendureOrders().listOrders(context, { dateRange: { after: '2026-11-11T13:00:00.000Z' } });
    const sent = JSON.parse(spy.mock.calls[0]![1]!.body as string);
    expect(sent.variables.options.filter.orderPlacedAt).toStrictEqual({ after: '2026-11-11T12:59:59.999Z' });
  });

  it('normalises a before without seconds', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ data: { orders: { items: [], totalItems: 0 } } }));
    await createVendureOrders().listOrders(context, { dateRange: { before: '2026-11-12T13:00Z' } });
    const sent = JSON.parse(spy.mock.calls[0]![1]!.body as string);
    expect(sent.variables.options.filter.orderPlacedAt).toStrictEqual({ before: '2026-11-12T13:00:00.000Z' });
  });

  it('sends a before-only date range through the customer orders route', async () => {
    const orders = { items: [plainFixture], totalItems: 1 };
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ data: { customer: { orders } } }));
    await createVendureOrders({ tallyFields: false }).listOrders(context, {
      customerId: '7', dateRange: { before: '2026-11-12T13:00:00.000Z' },
    });
    const sent = JSON.parse(spy.mock.calls[0]![1]!.body as string);
    expect(sent.variables.customerId).toBe('7');
    expect(sent.query).toContain('customer(id: $customerId)');
    expect(sent.variables.options.filter.orderPlacedAt).toStrictEqual({ before: '2026-11-12T13:00:00.000Z' });
  });

  it("searches only the order code within one customer's orders", async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ data: { customer: { orders: { items: [], totalItems: 0 } } } }));
    const result = await createVendureOrders().listOrders(context, { customerId: '7', search: ' ORD ' });
    const sent = JSON.parse(spy.mock.calls[0]![1]!.body as string);
    expect(sent.variables.customerId).toBe('7');
    expect(sent.variables.options.filter.code).toStrictEqual({ contains: 'ORD' });
    expect(sent.variables.options.filter).not.toHaveProperty('_or');
    expect(result).toStrictEqual({ orders: [], hasMore: false, total: 0 });
  });

  it('rejects a reversed date range without a request', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no request expected'));
    await expect(createVendureOrders().listOrders(context, {
      dateRange: { after: '2026-11-12T00:00:00.000Z', before: '2026-11-11T00:00:00.000Z' },
    })).rejects.toBeInstanceOf(TypeError);
    expect(spy).not.toHaveBeenCalled();
  });

  it.each([
    ['paymentMethod', { paymentMethod: 'cash' }],
    ['storeId', { storeId: 's1' }],
    ['createdVia', { createdVia: 'pos' }],
    ['modifiedAfter', { modifiedAfter: '2026-11-01T00:00:00.000Z' }],
  ] as const)('refuses a %s filter without a request', async (field, query) => {
    const spy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no request expected'));
    const refusal = createVendureOrders().listOrders(context, query);
    await expect(refusal).rejects.toBeInstanceOf(UnsupportedOrderFilterError);
    await expect(refusal).rejects.toMatchObject({ fields: [field] });
    expect(spy).not.toHaveBeenCalled();
  });

  it.each([
    ['cashierId', { cashierId: 'u1' }],
    ['registerId', { registerId: 'r1' }],
  ] as const)('refuses a %s filter without a request when tallyFields is false', async (field, query) => {
    const spy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no request expected'));
    const refusal = createVendureOrders({ tallyFields: false }).listOrders(context, query);
    await expect(refusal).rejects.toBeInstanceOf(UnsupportedOrderFilterError);
    await expect(refusal).rejects.toMatchObject({ fields: [field] });
    expect(spy).not.toHaveBeenCalled();
  });

  it('refuses a sort without a request', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no request expected'));
    const refusal = createVendureOrders().listOrders(context, { sort: { key: 'date', direction: 'asc' } });
    await expect(refusal).rejects.toBeInstanceOf(UnsupportedOrderSortError);
    expect(spy).not.toHaveBeenCalled();
  });

  it.each([
    { status: '' }, { customerId: '' }, { cashierId: '' }, { registerId: '' },
  ])('returns an empty page without a request for %j', async (query) => {
    const spy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no request expected'));
    await expect(createVendureOrders().listOrders(context, query)).resolves.toStrictEqual({ orders: [], hasMore: false, total: 0 });
    expect(spy).not.toHaveBeenCalled();
  });

  it('reads without plugin fields and applies the channel tax setting', async () => {
    const spy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ data: { orders: { items: [plainFixture], totalItems: 1 } } }))
      .mockResolvedValueOnce(Response.json({ data: { order: plainFixture } }))
      .mockResolvedValueOnce(Response.json({ data: { orders: { items: [fixture], totalItems: 1 } } }));
    const orders = createVendureOrders({ tallyFields: false, pricesIncludeTax: true });
    expect((await orders.listOrders(context)).orders[0]!.pricesIncludeTax).toBe(true);
    expect((await orders.getOrders(context, ['20']))[0]!.pricesIncludeTax).toBe(true);
    for (const call of spy.mock.calls) expect(JSON.parse(call[1]!.body as string).query).not.toContain('customFields');
    expect((await createVendureOrders().listOrders(context)).orders[0]!.pricesIncludeTax).toBe(false);
  });

  it('gets orders one by one in the order asked', async () => {
    const order13: VendureOrder = { ...fixture, id: '13', code: 'ORDER-13' };
    const spy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ data: { order: order13 } }))
      .mockResolvedValueOnce(Response.json({ data: { order: fixture } }))
      .mockResolvedValueOnce(Response.json({ data: { order: null } }))
      .mockResolvedValueOnce(Response.json({ data: { order: { ...fixture, id: 'cart', orderPlacedAt: null } } }));
    const { getOrders } = createVendureOrders();
    await expect(getOrders(context, ['13', '12', 'missing', '13', '', 'cart'])).resolves.toStrictEqual([
      toVendureStoreOrder(order13, false), toVendureStoreOrder(fixture, false),
    ]);
    expect(spy).toHaveBeenCalledTimes(4);
    expect(spy.mock.calls.map((call) => JSON.parse(call[1]!.body as string).variables)).toStrictEqual([
      { id: '13' }, { id: '12' }, { id: 'missing' }, { id: 'cart' },
    ]);
    spy.mockClear();
    await expect(getOrders(context, [])).resolves.toStrictEqual([]);
    expect(spy).not.toHaveBeenCalled();
  });

  it('GO9 getOrders names an unreadable order to onUnreadable and returns the others', async () => {
    const unreadable: VendureOrder = { ...fixture, id: '13', orderPlacedAt: 'never' };
    const answers = () => vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ data: { order: unreadable } }))
      .mockResolvedValueOnce(Response.json({ data: { order: null } }))
      .mockResolvedValueOnce(Response.json({ data: { order: { ...fixture, id: 'cart', orderPlacedAt: null } } }))
      .mockResolvedValueOnce(Response.json({ data: { order: fixture } }));
    const asked = ['13', 'missing', 'cart', fixture.id];
    const { getOrders } = createVendureOrders();
    answers();
    const told: string[] = [];
    await expect(getOrders(context, asked, { onUnreadable: (id) => told.push(id) })).resolves
      .toStrictEqual([toVendureStoreOrder(fixture, false)]);
    expect(told).toStrictEqual(['13']);
    vi.restoreAllMocks();
    answers();
    await expect(getOrders(context, asked)).rejects.toThrow('Vendure sent an unexpected order response');
  });

  it('GO10 getOrders still rejects for a failed request with onUnreadable', async () => {
    const told = vi.fn();
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({}, { status: 500 }));
    await expect(createVendureOrders().getOrders(context, ['13'], { onUnreadable: told })).rejects.toThrow();
    expect(told).not.toHaveBeenCalled();
  });

  it('propagates FORBIDDEN as ConnectorUnauthorizedError', async () => {
    const spy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ errors: [{ message: 'Forbidden', path: ['orders'], extensions: { code: 'FORBIDDEN' } }] }))
      .mockResolvedValueOnce(Response.json({ data: { activeAdministrator: { id: '1' } } }));
    const result = createVendureOrders().listOrders(context);
    await expect(result).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
    await expect(result).rejects.toMatchObject({ status: 403 });
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('wires order history into the connector', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ data: { orders: { items: [plainFixture], totalItems: 1 } } }));
    const connector = createVendureConnector({ pricesIncludeTax: true, tallyFields: false });
    expect(connector.listOrders).toBeTypeOf('function');
    expect(connector.getOrders).toBeTypeOf('function');
    expect(connector.orderFilters).toStrictEqual(['status', 'customerId', 'dateRange']);
    expect(createVendureConnector().orderFilters).toStrictEqual(['status', 'customerId', 'cashierId', 'registerId', 'dateRange']);
    expect((await connector.listOrders!(context)).orders[0]!.pricesIncludeTax).toBe(true);
    expect(JSON.parse(spy.mock.calls[0]![1]!.body as string).query).not.toContain('customFields');
  });

  it('gives the store count of an empty search as total 0', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ data: { orders: { items: [], totalItems: 0 } } }));
    await expect(createVendureOrders().listOrders(context, { search: 'nothing' })).resolves.toStrictEqual({ orders: [], hasMore: false, total: 0 });
  });
});
