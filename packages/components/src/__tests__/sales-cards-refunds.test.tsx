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
