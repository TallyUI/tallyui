import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConnectorProvider, type ProductEditSnapshot } from '@tallyui/core';
import { medusaConnector } from '@tallyui/connector-medusa';
import type { ProductEditCell, ProductEditController } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { ProductTable } from '../product/product-table';
import { useProductsScreenColumns } from '../product/products-screen-columns';

vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));
afterEach(cleanup);

const target = { productId: 'tracked' };
const basis = { currency: 'EUR', taxInclusive: false };
const stock = 'product-edit-stockOnHand', regular = 'product-edit-basePrice', sale = 'product-edit-salePrice', name = 'product-edit-name';
const count = (quantity: number): ProductEditSnapshot => ({ stockOnHand: { quantity } });
const onSale = { calculated_price: { calculated_amount: 15, original_amount: 20, currency_code: 'eur', calculated_price: { price_list_type: 'sale' } } };

/** The table shows stock 52, base price 20.00 and no sale price, whatever the store holds. */
function setup(variant: object = {}) {
  let state: ProductEditCell = { phase: 'idle', snapshot: null, notice: null }, quantity = 52;
  const edit = { targetOf: () => target, stateOf: () => state, open: vi.fn(), commit: vi.fn(), dismiss: vi.fn() } satisfies ProductEditController;
  function Table() {
    const doc = { id: 'tracked', title: 'Tracked', status: 'published', variants: [{ id: 'grey', title: 'Grey', sku: 'GREY',
      prices: [{ amount: 20, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: quantity, ...variant }] };
    return <ProductTable items={[doc]} columns={useProductsScreenColumns({ edit, nameEdit: edit })} />;
  }
  const tree = () => <ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}><Table /><PortalHost /></ConnectorProvider>;
  const { rerender } = render(tree());
  const put = (next: Partial<ProductEditCell>) => { state = { ...state, ...next }; rerender(tree()); };
  return {
    commit: edit.commit, put,
    show: (next: number) => { quantity = next; rerender(tree()); },
    land: (snapshot: ProductEditSnapshot) => put({ phase: 'open', snapshot }),
    fail: () => put({ phase: 'idle', snapshot: null, notice: { kind: 'read_failed', field: 'stockOnHand', error: new Error('x') } }),
    /** Opens the cell, starts a read and types; `<` is Backspace and `^` the up arrow. */
    visit(field: string, keys: string) { fireEvent.click(id(field)); put({ phase: 'reading' }); type(keys); },
  };
}
const id = (testID: string) => screen.getByTestId(testID);
const type = (keys: string) => {
  for (const key of keys) fireEvent.keyDown(document, { key: key === '<' ? 'Backspace' : key === '^' ? 'ArrowUp' : key });
};
const leave = (field: string) => fireEvent.click(id(field + '-done'));
const nameBox = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Name' });
const typeName = (...texts: string[]) => { for (const value of texts) fireEvent.change(nameBox(), { target: { value } }); };

it.each([
  ['T1 stock', stock, '520<', count(51), '51'],
  ['T2 regular price, "20"', regular, '20', { basePrice: { amount: 1750, ...basis } }, '€17.50'],
  ['T2 regular price, "20.00"', regular, '20.000<', { basePrice: { amount: 1750, ...basis } }, '€17.50'],
  ['T2 regular price, "20.0"', regular, '20.0', { basePrice: { amount: 1750, ...basis } }, '€17.50'],
  ['T3 empty sale price', sale, '5<', { salePrice: { amount: 1200, ...basis } }, '€12.00'],
  ['T13 stock "052"', stock, '052', count(51), '51'],
  ['T13 stock "52 "', stock, '52 ', count(51), '51'],
  ['T15 stock stepped up', stock, '51^', count(51), '51'],
])('%s typed back during the read sends nothing and shows the store value', (_, field, keys, snapshot, shown) => {
  const { commit, visit, land } = setup();
  visit(field, keys);
  leave(field);
  land(snapshot);
  expect(commit).not.toHaveBeenCalled();
  expect(id(field).textContent).toBe(shown);
  expect(screen.queryByTestId('product-edit-error')).toBeNull();
});

it('T2 an empty regular price typed back to empty is no error', () => {
  const { commit, visit, land } = setup({ prices: [] });
  visit(regular, '5<');
  leave(regular);
  land({ basePrice: { amount: 1750, ...basis } });
  expect(commit).not.toHaveBeenCalled();
  expect(id(regular).textContent).toMatch(/17\.50$/);
  expect(screen.queryByTestId('product-edit-error')).toBeNull();
});

it('T3 emptying a sale price that was shown still removes it', () => {
  const { commit, visit, land } = setup(onSale);
  visit(sale, '<<<<<');
  leave(sale);
  land({ salePrice: { amount: 1200, ...basis } });
  expect(commit).toHaveBeenCalledExactlyOnceWith(target, 'salePrice', null);
});

it('T4 a name typed back shows the new name at rest', () => {
  const { commit, visit, land } = setup();
  visit(name, '');
  typeName('Trackeds', 'Tracked ');
  fireEvent.blur(nameBox());
  land({ name: { value: 'Tracked XL' } });
  expect(commit).not.toHaveBeenCalled();
  expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
  expect(id(name).textContent).toBe('Tracked XL');
});

it.each([
  [stock, '40', count(51), 'stockOnHand', 40],
  [regular, '21', { basePrice: { amount: 1750, ...basis } }, 'basePrice', 2100],
  [sale, '9', { salePrice: { amount: 1200, ...basis } }, 'salePrice', 900],
])('T5 another value in %s is sent once', (field, keys, snapshot, sent, to) => {
  const { commit, visit, land } = setup();
  visit(field, keys);
  leave(field);
  land(snapshot);
  expect(commit).toHaveBeenCalledExactlyOnceWith(target, sent, to);
});

it('T5 another name is sent once', () => {
  const { commit, visit, land } = setup();
  visit(name, '');
  typeName('Mug');
  fireEvent.blur(nameBox());
  land({ name: { value: 'Tracked XL' } });
  expect(commit).toHaveBeenCalledExactlyOnceWith(target, 'name', 'Mug');
});

it.each([['<52', []], ['<40', [[target, 'stockOnHand', 40]]]])('T6 "1" during the read, then %s on the open cell', (keys, sent) => {
  const { commit, visit, land } = setup();
  visit(stock, '1');
  land(count(51));
  type(keys);
  leave(stock);
  expect(commit.mock.calls).toEqual(sent);
  expect(id(stock).textContent).toBe(sent.length ? '40' : '51');
});

it('T6 a price and a name finished after the read', () => {
  const { commit, visit, land } = setup();
  visit(regular, '2');
  land({ name: { value: 'Tracked' }, basePrice: { amount: 1750, ...basis } });
  type('0');
  leave(regular);
  expect(id(regular).textContent).toBe('€17.50');
  visit(name, '');
  typeName('Track');
  land({ name: { value: 'Tracked XL' } });
  typeName('Tracked');
  fireEvent.blur(nameBox());
  expect(id(name).textContent).toBe('Tracked XL');
  expect(commit).not.toHaveBeenCalled();
});

it.each(['during', 'after'])('T7 a name typed back, Enter %s the read and then leave', (when) => {
  const { commit, visit, land } = setup();
  visit(name, '');
  typeName('Trackeds', 'Tracked');
  if (when === 'after') land({ name: { value: 'Tracked XL' } });
  const box = nameBox();
  act(() => { fireEvent.keyDown(box, { key: 'Enter' }); fireEvent.blur(box); });
  if (when === 'during') land({ name: { value: 'Tracked XL' } });
  expect(commit).not.toHaveBeenCalled();
  expect(id(name).textContent).toBe('Tracked XL');
});

it('T8 left with 520, corrected to 52 on a return before the read answers', () => {
  const { commit, visit, land } = setup();
  visit(stock, '520');
  leave(stock);
  visit(stock, '52');
  leave(stock);
  land(count(51));
  expect(commit).not.toHaveBeenCalled();
  expect(id(stock).textContent).toBe('51');
});

it('T9 a second visit still knows the table count, not only the snapshot already held', () => {
  const { commit, visit, land } = setup();
  visit(stock, '');
  land(count(51));
  fireEvent.keyDown(document, { key: 'Escape' });
  visit(stock, '520<');
  leave(stock);
  land(count(51));
  expect(commit).not.toHaveBeenCalled();
  expect(id(stock).textContent).toBe('51');
});

it.each([
  ['52, typed back', 52, '52', 51, []],
  ['51, another count', 52, '51', 52, [[target, 'stockOnHand', 51]]],
  ['52, now that the table shows 40', 40, '52', 51, [[target, 'stockOnHand', 52]]],
])('T10 after a failed read the next visit starts anew: %s', (_, table, keys, held, sent) => {
  const { commit, visit, land, fail, show } = setup();
  visit(stock, '520');
  leave(stock);
  fail();
  show(table);
  visit(stock, keys);
  leave(stock);
  land(count(held));
  expect(commit.mock.calls).toEqual(sent);
});

it('T11 a value that was sent and saved ends the older start', () => {
  const { commit, visit, land, put } = setup();
  visit(stock, '40');
  leave(stock);
  land(count(51));
  put({ phase: 'saving' });
  land(count(40));
  visit(stock, '');
  land(count(40));
  type('52');
  leave(stock);
  expect(commit.mock.calls.map((call) => call[2])).toEqual([40, 52]);
});

it('T12 typing that begins on the open cell is compared with the store value only', () => {
  const { commit, visit, land } = setup();
  visit(stock, '');
  land(count(51));
  type('52');
  leave(stock);
  expect(commit).toHaveBeenCalledExactlyOnceWith(target, 'stockOnHand', 52);
});

it('T11 a refused name ends the older start', () => {
  const { commit, visit, land, put } = setup();
  visit(name, '');
  typeName('Mug');
  fireEvent.blur(nameBox());
  land({ name: { value: 'Tracked XL' } });
  put({ phase: 'saving' });
  put({ phase: 'open', notice: { kind: 'refused', field: 'name', code: 'invalid' } });
  fireEvent.click(id(name));
  typeName('Tracked');
  fireEvent.blur(nameBox());
  expect(commit.mock.calls.map((call) => call[2])).toEqual(['Mug', 'Tracked']);
});

// (a) and (b) bring the snapshot already held, so the new read itself clears nothing.
it.each(['(a) Escape', '(b) the read fails', '(c) the next read replaces a text that was no count'])('T17 a start ends with its visit: %s', (how) => {
  const { commit, visit, land, put } = setup();
  if (how[1] !== 'c') { visit(stock, ''); land(count(51)); fireEvent.keyDown(document, { key: 'Escape' }); }
  visit(stock, how[1] === 'c' ? '520-' : '520');
  if (how[1] === 'a') fireEvent.keyDown(document, { key: 'Escape' });
  if (how[1] === 'b') { put({ phase: 'idle' }); leave(stock); }
  if (how[1] === 'c') { leave(stock); land(count(51)); }
  expect(commit).not.toHaveBeenCalled();
  visit(stock, '');
  if (how[1] === 'c') land(count(51)); else put({ phase: 'open' });
  type('52');
  leave(stock);
  expect(commit).toHaveBeenCalledExactlyOnceWith(target, 'stockOnHand', 52);
});
