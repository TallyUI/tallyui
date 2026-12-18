import { describe, expect, it } from 'vitest';
import type { Order, ParkedOrderSummary } from '../order';
import { openSales } from './open-sales';

describe('openSales', () => {
  it('trims the current guest billing name and copies a parked billing name', () => {
    const order = { id: '2', customer: null, lineItems: [{ name: 'Beanie' }],
      addresses: { billing: { firstName: ' Jane ', lastName: 'Doe' } } } as unknown as Order;
    const [parked, current] = openSales(order, [
      { id: '1', itemCount: 1, totalMinor: 1800, parkedAt: '', source: 'local', billingName: 'Priya Shah' },
    ]);
    expect(current.billingName).toBe('Jane Doe');
    expect(current.customerName).toBeUndefined();
    expect(parked.billingName).toBe('Priya Shah');
  });

  it.each([
    { billing: { firstName: ' ', lastName: '  ' } },
    { shipping: { firstName: 'Jane', lastName: 'Doe' } },
  ])('omits billingName for %j', (addresses) => {
    const order = { id: '1', customer: null, lineItems: [{ name: 'Beanie' }], addresses } as unknown as Order;
    expect(openSales(order, [])[0]).not.toHaveProperty('billingName');
  });

  it("carries a parked draft's parkedAt and none on the current sale", () => {
    const order = {
      id: '3', lineItems: [{ name: 'Beanie' }], totalMinor: 1800,
      paidMinor: 0, balanceDueMinor: 1800, customer: null,
    } as unknown as Order;
    const parked: ParkedOrderSummary[] = [
      { id: '1', itemCount: 1, totalMinor: 2250, parkedAt: '2026-11-17T08:00:00.000Z', source: 'local' },
      { id: '2', itemCount: 1, totalMinor: 1800, parkedAt: '', source: 'local' },
    ];

    const sales = openSales(order, parked);
    expect(sales[0].parkedAt).toBe('2026-11-17T08:00:00.000Z');
    expect(sales[1].parkedAt).toBeUndefined();
    expect(sales[2].parkedAt).toBeUndefined();
  });

  it("T10: carries a draft's parkedBy; an unstamped draft and the current sale have none", () => {
    const order = { id: '3', lineItems: [{ name: 'Beanie' }], totalMinor: 1800, paidMinor: 0, balanceDueMinor: 1800, customer: null } as unknown as Order;
    const parked: ParkedOrderSummary[] = [
      { id: '1', itemCount: 1, totalMinor: 2250, parkedAt: '', source: 'local', parkedBy: 'cashier-7' },
      { id: '2', itemCount: 1, totalMinor: 1800, parkedAt: '', source: 'local' },
    ];
    const [stamped, unstamped, current] = openSales(order, parked);
    expect(stamped.parkedBy).toBe('cashier-7');
    expect(unstamped).not.toHaveProperty('parkedBy');
    expect(current).toMatchObject({ id: '3', current: true });
    expect(current).not.toHaveProperty('parkedBy');
  });
});
