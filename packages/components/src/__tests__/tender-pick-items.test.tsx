import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { formatMoney } from '@tallyui/core';
import { catalogueEntries } from '@tallyui/pos';
import { Cart } from '../sale/cart';
import { Tender } from '../sale/tender';
import { pickFigure, useTender } from '../sale/use-tender';
import { blue, SaleHarness, sale, traits } from './sale-harness';

afterEach(() => cleanup());

// TenderPane's `pickList`: v2's phone Pay by item (split-payments.mdx #by-item). The list is Cart with useTender's picker,
// so its picks reach the pane through the one shared reducer, as on the tablet bill.
let tender: ReturnType<typeof useTender>;
function SharedTender({ withList }: { withList: boolean }) {
  tender = useTender(sale);
  return <Tender sale={sale} tender={tender}
    pickList={withList && tender.picker ? <Cart sale={sale} showTotal={false} picker={tender.picker} /> : undefined} />;
}
const money = (amount: number) => formatMoney({ amount, currency: 'EUR' }) ?? '';
const press = (id: string) => fireEvent.click(screen.getByTestId(id));
const toggle = () => screen.getByTestId('tender-pick-items');
const query = (id: string) => screen.queryByTestId(id);
// A return line is a negative-priced line (display-totals.test.ts "a negative-priced (return) line"). sale.add refuses a
// negative regular price, so the line comes from a Medusa sale price list: base €0.00, sale −€3.00 (product.ts calculatedPrices).
const [returned] = catalogueEntries(
  [{ id: 'return', title: 'Return', status: 'published', variants: [{ id: 'return-1', title: 'Return', sku: 'RET',
    calculated_price: { currency_code: 'eur', original_amount: 0, calculated_amount: -3, calculated_price: { price_list_type: 'sale' } } }] }],
  traits,
);
function start({ withList = true, withReturn = false } = {}) {
  render(<SaleHarness>{() => <SharedTender withList={withList} />}</SaleHarness>);
  act(() => { sale.add(blue, traits); });
  const id = sale.order.lineItems[0].id;
  act(() => sale.setQuantity(id, 2));
  if (withReturn) act(() => { sale.add(returned, traits); });
  act(() => sale.startTender('cash'));
  return id;
}

it('PI1: offers Pick items only while Split is open, starting on the keypad', () => {
  start();
  expect(query('tender-pick-items')).toBeNull();
  press('tender-split-chip');
  expect(toggle().textContent).toBe('Pick items');
  expect(toggle().getAttribute('aria-pressed')).toBe('false');
  expect(query('tender-keypad')).not.toBeNull();
});

it('PI2: swaps the quick chips and keypad for the pick list, and Back to keypad swaps them back', () => {
  start();
  press('tender-split-chip');
  expect(query('tender-quick')).not.toBeNull();
  press('tender-pick-items');
  expect(query('tender-pick-list')).not.toBeNull();
  expect(query('tender-keypad')).toBeNull();
  expect(query('tender-quick')).toBeNull();
  expect(toggle().textContent).toBe('Back to keypad');
  expect(toggle().getAttribute('aria-pressed')).toBe('true');
  press('tender-pick-items');
  expect(query('tender-keypad')).not.toBeNull();
  expect(query('tender-pick-list')).toBeNull();
  expect(toggle().textContent).toBe('Pick items');
});

it('PI3: a pick in the pane\'s list sets the same leg as a tablet bill pick', () => {
  const id = start();
  press('tender-split-chip');
  press('tender-pick-items');
  fireEvent.click(within(screen.getByTestId('tender-pick-list')).getByTestId(`cart-line-${id}-pick-plus`));
  const figure = pickFigure(sale.order, { [id]: 1 })!.minor;
  expect(screen.getByTestId('tender-entry-amount').textContent).toBe(money(figure));
  press('tender-pick-items');
  press('tender-take');
  expect(sale.order.payments).toHaveLength(1);
  expect(sale.order.payments[0]).toMatchObject({ amountMinor: figure, units: { [id]: 1 } });
});

it('PI4: greys out Pick items while the sale has a return line', () => {
  start({ withReturn: true });
  expect(sale.order.lineItems.some((line) => line.unitPriceMinor < 0)).toBe(true);
  press('tender-split-chip');
  expect(toggle().getAttribute('aria-disabled')).toBe('true');
  press('tender-pick-items');
  expect(query('tender-pick-list')).toBeNull();
  expect(query('tender-keypad')).not.toBeNull();
});

it('PI5: without pickList there is no toggle and the keypad shows', () => {
  start({ withList: false });
  press('tender-split-chip');
  expect(query('tender-pick-items')).toBeNull();
  expect(query('tender-keypad')).not.toBeNull();
});

it('PI6: a set plan hides the toggle and brings the keypad back', () => {
  start();
  press('tender-split-chip');
  press('tender-pick-items');
  expect(query('tender-keypad')).toBeNull();
  press('tender-split-even-2');
  expect(query('tender-pick-items')).toBeNull();
  expect(query('tender-pick-list')).toBeNull();
  expect(query('tender-keypad')).not.toBeNull();
});

it('PI7: closing Split in the pick view and reopening it starts on the keypad', () => {
  start();
  press('tender-split-chip');
  press('tender-pick-items');
  expect(query('tender-pick-list')).not.toBeNull();
  press('tender-split-chip');
  expect(query('tender-pick-items')).toBeNull();
  expect(query('tender-keypad')).not.toBeNull();
  press('tender-split-chip');
  expect(toggle().textContent).toBe('Pick items');
  expect(query('tender-keypad')).not.toBeNull();
  expect(query('tender-pick-list')).toBeNull();
});
