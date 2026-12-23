import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { formatMoney } from '@tallyui/core';
import { buildReceiptDataFromPosOrder, createOrderBuilder, finalizeOrder, type Payment } from '@tallyui/pos';
import { Receipt } from '../sale/receipt';

afterEach(() => cleanup());

const cases: { id: string; legs: Omit<Payment, 'id'>[]; rows: [string, number][]; changes: number }[] = [
  {
    id: 'A1', legs: [{ method: 'cash', amountMinor: 1700, tenderedMinor: 2000, changeMinor: 300 }],
    rows: [['Cash', 1700], ['Tendered', 2000], ['Change', 300]], changes: 1,
  },
  {
    id: 'A2', legs: [{ method: 'cash', amountMinor: 1700, tenderedMinor: 1700, changeMinor: 0 }],
    rows: [['Cash', 1700], ['Tendered', 1700]], changes: 0,
  },
  {
    id: 'A5', legs: [{ method: 'external', amountMinor: 1000 }, { method: 'cash', amountMinor: 1000 }],
    rows: [['Card terminal', 1000], ['Cash', 700], ['Tendered', 1000], ['Change', 300]], changes: 1,
  },
  {
    id: 'A6', legs: [{ method: 'external', amountMinor: 2000 }, { method: 'cash', amountMinor: 100 }],
    rows: [['Card terminal', 2000], ['Cash', 0], ['Tendered', 100], ['Change', 100], ['Change', 300]], changes: 2,
  },
  {
    id: 'A8', legs: [{ method: 'cash', amountMinor: 2000, tenderedMinor: 2000, changeMinor: 0, reopened: true, sessionId: 's' }],
    rows: [['Cash tendered', 2000], ['Cash returned', 300]], changes: 0,
  },
];

it.each(cases)('$id prints the payment rows in order on the live receipt and any reprint', ({ id, legs, rows, changes }) => {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 1700, currency: 'EUR' } });
  for (const leg of legs) builder.addPayment(leg);
  const order = { ...builder.getSnapshot(), ...(id === 'A8' && { reopenedFor: 'unknown_variant' as const }) };
  const posOrder = id === 'A6' ? undefined : finalizeOrder(order);
  const expected = rows.map(([label, amount]) => `${label}: ${formatMoney({ amount, currency: 'EUR' })}`);
  function expectRows() {
    const printed = screen.getAllByLabelText(/^(Cash|Cash tendered|Cash returned|Card terminal|Tendered|Change): /);
    expect(printed.map((row) => row.getAttribute('aria-label'))).toStrictEqual(expected);
    expect(screen.queryAllByText('Change')).toHaveLength(changes);
  }
  const { rerender } = render(<Receipt order={order} posOrder={posOrder} store={{ name: 'Shop' }} cashier="Alex" registerId="front" actions={false} />);
  expectRows();
  if (posOrder) {
    rerender(<Receipt receipt={buildReceiptDataFromPosOrder(posOrder, { storeName: 'Shop' })} actions={false} />);
    expectRows();
  }
});
