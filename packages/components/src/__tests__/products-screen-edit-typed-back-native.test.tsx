import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConnectorProvider } from '@tallyui/core';
import { medusaConnector } from '@tallyui/connector-medusa';
import type { ProductEditCell, ProductEditController } from '@tallyui/pos';
import { ProductTable } from '../product/product-table';
import { useProductsScreenColumns } from '../product/products-screen-columns';

vi.mock('../product/keypad-cells', () => ({ KEYPAD_CELLS: false }));
afterEach(cleanup);

const target = { productId: 'tracked' };
const docWith = (variant?: object) => ({ id: 'tracked', title: 'Tracked', status: 'published', variants: [{ id: 'grey', title: 'Grey', sku: 'GREY',
  prices: [{ amount: 20, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 52, ...variant }] });
const onSale = { calculated_price: { calculated_amount: 15, original_amount: 20, currency_code: 'eur', calculated_price: { price_list_type: 'sale' } } };
const snapshot = { stockOnHand: { quantity: 51 }, basePrice: { amount: 1750, currency: 'EUR', taxInclusive: false } };

function setup(label: string, variant?: object) {
  const doc = docWith(variant);
  let state: ProductEditCell = { phase: 'idle', snapshot: null, notice: null };
  const edit = { targetOf: () => target, stateOf: () => state, open: vi.fn(), commit: vi.fn(), dismiss: vi.fn() } satisfies ProductEditController;
  const Table = () => <ProductTable items={[doc]} columns={useProductsScreenColumns({ edit })} />;
  const tree = () => <ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}><Table /></ConnectorProvider>;
  const { rerender } = render(tree());
  const put = (next: ProductEditCell) => { state = next; rerender(tree()); };
  const field = screen.getByRole<HTMLInputElement>('textbox', { name: label });
  fireEvent.focus(field);
  put({ ...state, phase: 'reading' });
  return { commit: edit.commit, field, put, land: () => put({ phase: 'open', snapshot, notice: null }),
    type: (...texts: string[]) => { for (const value of texts) fireEvent.change(field, { target: { value } }); } };
}

it.each([
  ['Stock on hand', ['520', '52'], '51'], ['Stock on hand', [' 52 '], '51'], ['Regular price', ['20.000', '20.0'], '17.50'],
])('T14 %s typed back to %j during the read sends nothing', (label, texts, shown) => {
  const { commit, field, type, land } = setup(label);
  type(...texts);
  fireEvent.blur(field);
  land();
  expect(commit).not.toHaveBeenCalled();
  expect(field.value).toBe(shown);
});

it.each([['Stock on hand', '52', '51'], ['Regular price', '20', '17.50']])('T14 %s: Enter after the read, then leave before a render', (label, text, shown) => {
  const { commit, field, type, land } = setup(label);
  type('9', text);
  land();
  act(() => { fireEvent.keyDown(field, { key: 'Enter' }); fireEvent.blur(field); });
  expect(commit).not.toHaveBeenCalled();
  expect(field.value).toBe(shown);
});

it('T13 "52.0" is still no whole number', () => {
  const { commit, field, type, land } = setup('Stock on hand');
  type('52.0');
  fireEvent.blur(field);
  land();
  expect(commit).not.toHaveBeenCalled();
  expect(screen.getByTestId('product-edit-error').textContent).toBe('Enter a whole number.');
});

it.each([['Stock on hand', '40', '52', 52], ['Regular price', '21', '20', 2000]])('T11 %s: a refused value ends the older start in the open cell', (label, other, first, sent) => {
  const { commit, field, type, land, put } = setup(label);
  type(other);
  land();
  fireEvent.keyDown(field, { key: 'Enter' });
  expect(commit).toHaveBeenCalledTimes(1);
  put({ phase: 'saving', snapshot, notice: null });
  put({ phase: 'open', snapshot, notice: { kind: 'refused', field: label === 'Regular price' ? 'basePrice' : 'stockOnHand', code: 'invalid' } });
  type(first);
  fireEvent.blur(field);
  expect(commit).toHaveBeenCalledTimes(2);
  expect(commit.mock.lastCall![2]).toBe(sent);
});

it.each([
  ['Stock on hand', 'stockOnHand', (quantity: number) => ({ stockOnHand: { quantity } }), ['40', '30', '52'], [52, 40, 30]],
  ['Sale price', 'salePrice', (amount: number) => ({ salePrice: { amount, currency: 'EUR', taxInclusive: false } }), ['1.5', '25', '15'], [1500, 150, 2500]],
] as const)('V1 %s: a save, a refused value, then the save is undone', (label, name, of, texts, [table, own, refused]) => {
  const { commit, field, type, put } = setup(label, onSale);
  const visit = (text: string, held: number) => {
    fireEvent.focus(field);
    put({ phase: 'reading', snapshot: of(held), notice: null });
    // A different text first: the field may already show `text`, and then a change to it is no change.
    type('9', text);
    fireEvent.blur(field);
    put({ phase: 'open', snapshot: of(held), notice: null });
  };
  visit(texts[0], table);
  put({ phase: 'saving', snapshot: of(table), notice: null });
  put({ phase: 'open', snapshot: of(own), notice: null });
  visit(texts[1], own);
  put({ phase: 'saving', snapshot: of(own), notice: null });
  put({ phase: 'open', snapshot: of(own), notice: { kind: 'refused', field: name, code: 'invalid' } });
  visit(texts[2], own);
  expect(commit.mock.calls.map((call) => call[2])).toEqual([own, refused, table]);
  expect(field.value).toBe(texts[2]);
});
