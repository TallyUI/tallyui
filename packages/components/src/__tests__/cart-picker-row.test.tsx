import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { formatMoney } from '@tallyui/core';
import { CartLine } from '../cart/cart-line';
import { Cart } from '../sale/cart';
import { renderedClassName, renderedClasses } from './fiber';
import { blue, SaleHarness, sale, traits } from './sale-harness';

vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  useWindowDimensions: () => ({ width: 1024, height: 768, scale: 1, fontScale: 1 }),
}));

afterEach(cleanup);

const plain = 'border-b border-border bg-card';
const picked = 'rounded-md border border-primary bg-muted';
const unit = { amount: 417, currency: 'EUR' };

function setup() {
  const view = render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} />}</SaleHarness>);
  act(() => { sale.add(blue, traits); sale.add(blue, traits); sale.add(blue, traits); });
  act(() => { sale.addFee({ name: 'Bag', amountMinor: 120 }); });
  const { id } = sale.order.lineItems[0];
  const pick = (units: Record<string, number>) => view.rerender(
    <SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale}
      picker={{ picked: units, paid: {}, unitMinor: (lineId, n) => lineId === id ? n * unit.amount : 360 * n, onPick: vi.fn() }} />}</SaleHarness>);
  return { id, pick };
}

it('K1: a wide cart without a picker shows Price in the head, product and fee', { timeout: 20_000 }, () => {
  setup();
  expect(screen.getByRole('columnheader', { name: 'Price' })).toBeTruthy();
  expect(screen.getByTestId('cart-line-price')).toBeTruthy();
  expect(screen.getByTestId('cart-charge-price')).toBeTruthy();
  expect(renderedClassName(screen.getByTestId('cart-line-block'))).toBe(plain);
  expect(screen.queryByTestId('cart-line-picked-each')).toBeNull();
});

it('K2: an empty pick hides Price throughout a wide cart and leaves the product plain', { timeout: 20_000 }, () => {
  const { pick } = setup();
  pick({});
  expect(screen.queryByRole('columnheader', { name: 'Price' })).toBeNull();
  expect(screen.queryByTestId('cart-line-price')).toBeNull();
  expect(screen.queryByTestId('cart-charge-price')).toBeNull();
  expect(renderedClassName(screen.getByTestId('cart-line-block'))).toBe(plain);
  expect(screen.queryByTestId('cart-line-picked-each')).toBeNull();
});

it('K3: picking one of three highlights the row and shows the picker’s unit price', { timeout: 20_000 }, () => {
  const { id, pick } = setup();
  pick({ [id]: 1 });
  expect(screen.getByTestId(`cart-line-${id}-pick-units`).textContent).toBe('1 of 3');
  expect(renderedClassName(screen.getByTestId('cart-line-block'))).toBe(picked);
  const each = screen.getByTestId('cart-line-picked-each');
  expect(each.textContent).toBe(`${formatMoney(unit)} each`);
  expect(renderedClasses(each)).toEqual(expect.arrayContaining(['text-xs', 'text-muted-foreground', 'tabular-nums']));
  expect(screen.queryByTestId('cart-line-price')).toBeNull();
});

it('K4: only the picked product gets the outline and the cost of one unit', { timeout: 20_000 }, () => {
  const { id, pick } = setup();
  act(() => { sale.addCustomLine({ name: 'Alteration', priceMinor: 360 }); });
  pick({ [id]: 2 });
  const shirt = within(screen.getByTestId(`cart-row-${id}`)).getByTestId('cart-line-block');
  const other = screen.getAllByTestId('cart-line-block').find((row) => row !== shirt)!;
  expect(renderedClassName(shirt)).toBe(picked);
  expect(within(shirt).getByTestId('cart-line-picked-each').textContent).toBe(`${formatMoney(unit)} each`);
  expect(renderedClassName(other)).toBe(plain);
  expect(within(other).queryByTestId('cart-line-picked-each')).toBeNull();
});

it('K5: returning to zero clears the highlight and each line while Price stays hidden', { timeout: 20_000 }, () => {
  const { id, pick } = setup();
  pick({ [id]: 1 });
  expect(screen.getByTestId('cart-line-picked-each')).toBeTruthy();
  pick({ [id]: 0 });
  expect(renderedClassName(screen.getByTestId('cart-line-block'))).toBe(plain);
  expect(screen.queryByTestId('cart-line-picked-each')).toBeNull();
  expect(screen.queryByTestId('cart-line-price')).toBeNull();
});

it('K6: a fee stays plain when a product is picked', { timeout: 20_000 }, () => {
  const { id, pick } = setup();
  pick({ [id]: 1 });
  const fee = screen.getByTestId('cart-fee-0');
  expect(renderedClassName(fee)).toBe(plain);
  expect(within(fee).queryByTestId('cart-line-picked-each')).toBeNull();
  expect(within(fee).queryByTestId('cart-charge-price')).toBeNull();
});

it('K7: CartLine shows pickedUnitPrice between name and options only when given', () => {
  const props = { name: 'Shirt', attributes: { Size: 'M' }, quantity: 1, unitPrice: unit, lineTotal: unit, testID: 'row' };
  const view = render(<CartLine {...props} />);
  const style = renderedClassName(screen.getByTestId('row'));
  expect(screen.queryByTestId('cart-line-picked-each')).toBeNull();
  view.rerender(<CartLine {...props} pickedUnitPrice={unit} />);
  const each = screen.getByTestId('cart-line-picked-each');
  expect(each.textContent).toBe(`${formatMoney(unit)} each`);
  expect(each.previousElementSibling).toBe(screen.getByText('Shirt'));
  expect(each.nextElementSibling).toBe(screen.getByText('Size: M'));
  expect(screen.getByTestId('cart-line-price')).toBeTruthy();
  expect(renderedClassName(screen.getByTestId('row'))).toBe(style);
  view.rerender(<CartLine {...props} pickedUnitPrice={{ ...unit, currency: 'XXX' }} />);
  expect(screen.getByTestId('cart-line-picked-each').textContent).toBe('—');
});
