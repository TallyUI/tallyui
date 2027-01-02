import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { formatMoney } from '@tallyui/core';
import { salesFigures, type ReportRefund, type SalesFigures } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { SalesCardPanel, SalesCards } from '../reports';

const day = { from: '2026-11-11', to: '2026-11-11' };
const at = '2026-11-11T09:00:00Z';
const order = { id: 'o', at, totalMinor: 10000, taxMinor: 0, discountMinor: 0, payments: [], taxes: [], refunds: [], lines: [] };
const refund = { id: 'r', orderId: 'o', at, amountMinor: 1000 };
const correction: ReportRefund = { ...refund, id: 'c', kind: 'correction', amountMinor: -1000 };
const invalid = { ...refund, id: 'bad', amountMinor: -1000 };
const future = { ...refund, kind: 'future' as 'correction' };
const money = (amount: number) => formatMoney({ amount, currency: 'EUR' })!;

afterEach(cleanup);

const period = { range: day, timezone: 'UTC' };
const sale = { ...order, totalMinor: 1500, refunds: [{ id: 'r', amountMinor: 500 }] };
const sales = [
  { ...order, id: 'A', refunds: [{ id: 'r1', amountMinor: 1000 }, { id: 'r2', amountMinor: 500 }] },
  { ...sale, id: 'B', totalMinor: 5000 }, { ...order, id: 'C', totalMinor: 5000 },
];
const host: SalesFigures = {
  range: day, products: [], categories: [], brands: [], taxes: [], cashiers: [], series: [],
  payments: { rows: [], takenMinor: 0 }, whereSold: { channel: [] },
  refunds: { count: 0, orders: 0, amountMinor: 0 },
  totals: {
    grossMinor: 1500, netMinor: 1500, taxMinor: 0, discountMinor: 0, roundingMinor: 0, items: 1,
    orderCount: 1, averageMinor: 1500, refundBasis: 'embedded', embeddedRefundsMinor: 500,
    refundsMinor: 0, grossAfterRefundsMinor: 1000,
    margin: { costedNetMinor: 0, costMinor: 0, profitMinor: 0, marginPct: null, missingLines: 1, missingQuantity: 1 },
  },
};
const note = "Refunded on this period's sales, on any day";
const none = "None on this period's sales";

it.each([
  ['R1', salesFigures({ ...period, orders: [sale] }), 500, '1 of 1', '66.7%', note, undefined],
  ['R2', salesFigures({ ...period, orders: sales }), 2000, '2 of 3', '90.0%', note, undefined],
  ['R3', salesFigures({ ...period, orders: [order] }), 0, undefined, undefined, undefined, none],
  ['R4', salesFigures({ ...period, orders: [sale], refunds: [] }), 0, undefined, undefined, undefined, 'None in this period'],
  ['R5', salesFigures({ ...period, orders: [sale], refunds: [{ ...refund, amountMinor: 700 }] }), 700, '1 of 1', '53.3%', undefined, undefined],
  ['R6', salesFigures({ ...period, orders: [{ ...sale, id: 'old', at: '2026-11-10T09:00:00Z' }, order] }), 0, undefined, undefined, undefined, none],
  ['R7', host, 500, '—', '66.7%', note, undefined],
  ['P4', salesFigures({ ...period, orders: [{ ...order, refunds: [{ id: 'r', amountMinor: 0 }] }] }), 0, '1 of 1', '100.0%', note, undefined],
  ['zero gross', salesFigures({ ...period, orders: [{ ...sale, totalMinor: 0 }] }), 500, '1 of 1', '—', note, undefined],
] as const)('%s shows the amount, orders, kept and words for the refund basis', (_, figures, amount, orders, kept, basis, empty) => {
  render(<SalesCards figures={figures} currency="EUR" />);
  const card = within(screen.getByTestId('card-refunds'));
  expect(card.getByTestId('card-refunds-figure').textContent).toBe(money(amount));
  expect(card.getAllByText(money(amount))).toHaveLength(empty ? 1 : 2);
  expect(card.queryByText('Orders')?.nextElementSibling?.textContent).toBe(orders);
  expect(card.queryByTestId('card-refunds-kept')?.textContent).toBe(kept);
  expect(card.queryByTestId('card-refunds-basis')?.textContent).toBe(basis);
  expect(card.queryByTestId('card-refunds-none')?.textContent).toBe(empty);
});

it.each([
  ['T2', [refund, correction], 0, '100.0%', null],
  ['T3', [correction], -1000, '110.0%', null],
  ['T7', [invalid], 0, '100.0%', '1 refund could not be read and is not counted'],
  ['unknown kind', [future], 0, '100.0%', '1 refund could not be read and is not counted'],
  ['two unreadable', [invalid, future], 0, '100.0%', '2 refunds could not be read and are not counted'],
  ['zero correction', [{ ...correction, amountMinor: 0 }], 0, '100.0%', null],
] as const)('12 %s shows figures and explains any uncounted rows', (_, refunds, amount, kept, warning) => {
  const figures = salesFigures({ orders: [order], range: day, timezone: 'UTC', refunds });
  render(<SalesCards figures={figures} currency="EUR" />);
  const card = within(screen.getByTestId('card-refunds'));
  expect(card.queryByText('None in this period')).toBeNull();
  expect(card.getByTestId('card-refunds-figure').textContent).toBe(money(amount));
  expect(card.getAllByText(money(amount))).toHaveLength(2);
  expect(card.getByTestId('card-refunds-kept').textContent).toBe(kept);
  if (warning) expect(card.getByTestId('card-refunds-uncounted').textContent).toBe(warning);
  else expect(card.queryByTestId('card-refunds-uncounted')).toBeNull();
});

it('12 T8 shows None in this period when there are no refunds', () => {
  const figures = salesFigures({ orders: [order], range: day, timezone: 'UTC', refunds: [] });
  render(<SalesCards figures={figures} currency="EUR" />);
  expect(screen.getByTestId('card-refunds-none').textContent).toBe('None in this period');
  expect(screen.queryByTestId('card-refunds-kept')).toBeNull();
});

it.each([
  [-1000, 0, '110.0%'],
  [1000, 1, '90.0%'],
] as const)('13 keeps finished totals of %s without rows on the card and panel', (amountMinor, count, kept) => {
  const finished: SalesFigures = {
    range: day, products: [], categories: [], brands: [], taxes: [], cashiers: [], series: [],
    payments: { rows: [], takenMinor: 0 }, whereSold: { channel: [] },
    refunds: { count, orders: count, amountMinor },
    totals: {
      grossMinor: 10000, netMinor: 10000, taxMinor: 0, discountMinor: 0, roundingMinor: 0, items: 1,
      orderCount: 1, averageMinor: 10000, refundBasis: 'dated', embeddedRefundsMinor: 0,
      refundsMinor: amountMinor, grossAfterRefundsMinor: 10000 - amountMinor,
      margin: { costedNetMinor: 0, costMinor: 0, profitMinor: 0, marginPct: null, missingLines: 1, missingQuantity: 1 },
    },
  };
  render(<>
    <SalesCards figures={finished} currency="EUR" />
    <SalesCardPanel card="refunds" figures={finished} currency="EUR" onClose={vi.fn()} />
    <PortalHost />
  </>);
  const card = within(screen.getByTestId('card-refunds'));
  expect(card.queryByText('None in this period')).toBeNull();
  expect(card.getByTestId('card-refunds-figure').textContent).toBe(money(amountMinor));
  expect(card.getAllByText(money(amountMinor))).toHaveLength(2);
  expect(card.getByTestId('card-refunds-kept').textContent).toBe(kept);
  expect(card.getByText(`${count} of 1`)).toBeTruthy();
  expect(screen.getByTestId('detail-panel-total').lastElementChild?.textContent).toBe(money(amountMinor));
});

it('C1 a refund the read could not place takes None in this period away and changes no figure', () => {
  const figures = salesFigures({ orders: [order], range: day, timezone: 'UTC', refunds: [], unreadableRefunds: 1 });
  render(<SalesCards figures={figures} currency="EUR" />);
  const card = within(screen.getByTestId('card-refunds'));
  expect(card.queryByText('None in this period')).toBeNull();
  expect(card.getByTestId('card-refunds-figure').textContent).toBe(money(0));
  expect(card.getByTestId('card-refunds-uncounted').textContent).toBe('1 refund could not be read and is not counted');
});

const UNSCOPED = 'card-refunds-unscoped';
const ORDERS = 'card-refunds-orders-unreadable';
it.each([
  ['LO7 one refund that matches no report', { unscopedRefunds: 1 }, '1 refund could not be matched to this report and is not counted', undefined],
  ['LO8 two refunds that match no report', { unscopedRefunds: 2 }, '2 refunds could not be matched to this report and are not counted', undefined],
  ['LO9 one order that could not be read', { unreadableRefundOrders: 1 }, undefined, '1 order with a refund could not be read'],
  ['LO10 two orders that could not be read', { unreadableRefundOrders: 2 }, undefined, '2 orders with refunds could not be read'],
  ['LO11 both', { unscopedRefunds: 1, unreadableRefundOrders: 2 }, '1 refund could not be matched to this report and is not counted', '2 orders with refunds could not be read'],
] as const)('%s: the card says so, never None in this period, and the figure stays', (_, counts, unscoped, orders) => {
  const figures = salesFigures({ orders: [order], range: day, timezone: 'UTC', refunds: [], ...counts });
  render(<SalesCards figures={figures} currency="EUR" />);
  const card = within(screen.getByTestId('card-refunds'));
  expect(card.queryByTestId('card-refunds-none')).toBeNull();
  expect(card.getByTestId('card-refunds-figure').textContent).toBe(money(0));
  expect(card.queryByTestId(UNSCOPED)?.textContent).toBe(unscoped);
  expect(card.queryByTestId(ORDERS)?.textContent).toBe(orders);
  if (unscoped && orders) expect(card.getByTestId(UNSCOPED).nextElementSibling).toBe(card.getByTestId(ORDERS));
});

it('LO12 with neither count the card has neither line', () => {
  render(<SalesCards figures={salesFigures({ orders: [order], range: day, timezone: 'UTC', refunds: [refund], unreadableRefunds: 1 })} currency="EUR" />);
  const card = within(screen.getByTestId('card-refunds'));
  expect(card.getByTestId('card-refunds-uncounted')).toBeTruthy();
  expect(card.queryByTestId(UNSCOPED)).toBeNull();
  expect(card.queryByTestId(ORDERS)).toBeNull();
});
