import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { formatMoney } from '@tallyui/core';
import { buildReceiptDataFromPosOrder, createOrderBuilder, finalizeOrder } from '@tallyui/pos';
import { Receipt } from '../sale/receipt';

afterEach(() => cleanup());

const money = (amount: number) => formatMoney({ amount, currency: 'EUR' });

it.each([
  { id: 'S1', total: 400 },
  { id: 'S4', total: 100 },
  { id: 'S6', total: undefined },
])('$id shows the regular price, line savings and total when known', ({ id, total }) => {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: true, getTaxRatePpm: () => 200000 } });
  const line = builder.addLine({ productId: 'p', name: 'Item', quantity: 2, regularUnitPriceMinor: 1000,
    unitPrice: { amount: id === 'S4' ? 1000 : 800, currency: 'EUR' } });
  if (id === 'S4') builder.applyLineDiscount(line, { type: 'fixed', value: 100 });
  if (id === 'S6') builder.addLine({ productId: 'q', name: 'Wrap', unitPrice: { amount: 200, currency: 'EUR' } });
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  const order = builder.getSnapshot();
  function expectRows() {
    const notes = screen.queryAllByText(/^(Regular price|Savings): /);
    expect(notes.map((note) => note.textContent)).toStrictEqual(id === 'S4' ? [] : [
      `Regular price: ${money(1000)}`, `Savings: −${money(400)}`,
    ]);
    if (notes.length) {
      expect(screen.getByLabelText(`2 × ${money(800)}: ${money(1600)}`).nextElementSibling).toBe(notes[0]);
      expect(notes[0].nextElementSibling).toBe(notes[1]);
    }
    if (total) {
      const saved = screen.getByLabelText(`Total saved: ${money(total)}`);
      expect(screen.getByLabelText(/^Total:/).nextElementSibling).toBe(saved);
    } else expect(screen.queryByText('Total saved')).toBeNull();
  }
  const { rerender } = render(<Receipt order={order} store={{ name: 'Shop' }} cashier="Alex" registerId="front" actions={false} />);
  expectRows();
  if (id === 'S1') {
    rerender(<Receipt receipt={buildReceiptDataFromPosOrder(finalizeOrder(order), { storeName: 'Shop' })} actions={false} />);
    expectRows();
    rerender(<Receipt order={order} store={{ name: 'Shop' }} cashier="Alex" registerId="front" actions={false} itemLayout="columns" />);
    const item = screen.getByTestId('receipt-item-0');
    expect(item.textContent).toContain(`2 × ${money(800)}`);
    const regular = item.nextElementSibling;
    expect(regular?.textContent).toBe(`Regular price: ${money(1000)}`);
    expect(regular?.nextElementSibling?.textContent).toBe(`Savings: −${money(400)}`);
  }
});
