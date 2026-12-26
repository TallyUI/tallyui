import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ConnectorProvider, type Cashier, type ProductEdit, type ProductEditChange, type ProductEditResult, type ProductEditSnapshot, type SyncContext } from '@tallyui/core';
import { medusaConnector } from '@tallyui/connector-medusa';
import { useProductEdit } from '@tallyui/pos';
import { ProductTable } from '../product/product-table';
import { useProductsScreenColumns } from '../product/products-screen-columns';

vi.mock('../product/keypad-cells', () => ({ KEYPAD_CELLS: false }));

vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));

afterEach(cleanup);

const basis = { currency: 'EUR', taxInclusive: false };
const snapshot = { basePrice: { amount: 1750, ...basis }, name: { value: 'Mug' }, salePrice: { amount: 1500, ...basis }, stockOnHand: { quantity: 52 } };
const priced = { ...snapshot, basePrice: { amount: 9900, ...basis } };
const renamed = { ...priced, name: { value: 'Cup' } };
const priceChange = { field: 'basePrice', from: 1750, to: 9900, basis };
const nameChange = { field: 'name', from: 'Mug', to: 'Cup' };
const change = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });

function setup() {
  const doc = { id: 'tracked', title: 'Tracked', status: 'published', variants: [{ id: 'grey', title: 'Grey', sku: 'GREY',
    prices: [{ amount: 20, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 52 }] };
  const target = { productId: doc.id };
  const context: SyncContext = { connectorId: 'fake', baseUrl: 'https://store.test', headers: {} };
  const cashier: Cashier = { id: '1', name: 'Ana', permissions: ['editProducts'] };
  let resolve!: (value: ProductEditSnapshot) => void;
  const reading = new Promise<ProductEditSnapshot>((accept) => { resolve = accept; });
  const read = vi.fn<ProductEdit['read']>().mockReturnValue(reading);
  let answer!: (result: ProductEditResult) => void;
  const saving = new Promise<ProductEditResult>((accept) => { answer = accept; });
  const update = vi.fn<ProductEdit['update']>().mockReturnValueOnce(saving);
  const productEdit = { read, update };
  function Table() {
    const edit = useProductEdit({ productEdit, context, cashier, targetOf: () => target }) ?? undefined;
    return <ProductTable items={[doc]} columns={useProductsScreenColumns({ edit, nameEdit: edit })} />;
  }
  render(<ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}>
    <Table />
  </ConnectorProvider>);
  const row = within(screen.getByTestId('product-row-tracked'));
  const price = row.getByRole<HTMLInputElement>('textbox', { name: 'Regular price' });
  fireEvent.focus(price);
  const leavePrice = () => { change(price, '99'); fireEvent.blur(price); };
  const typeName = () => {
    fireEvent.click(row.getByTestId('product-edit-name'));
    const name = row.getByRole('textbox', { name: 'Name' });
    change(name, 'Cup');
    return name;
  };
  const open = () => act(async () => resolve(snapshot));
  const finish = (result: ProductEditResult = { status: 'saved', snapshot: priced }) => act(async () => answer(result));
  return { row, price, read, update, context, target, leavePrice, typeName, open, finish };
}

it('C1 sends both fields, one at a time, when both cells blur during the same read', async () => {
  const { row, price, read, update, context, target, leavePrice, typeName, open, finish } = setup();
  update.mockResolvedValueOnce({ status: 'saved', snapshot: renamed });
  const sent = () => update.mock.calls.map(([, , change]) => change);
  leavePrice();
  fireEvent.blur(typeName());
  expect(read).toHaveBeenCalledExactlyOnceWith(context, target);
  expect(update).not.toHaveBeenCalled();

  // The columns decide which of the two goes first; either order is right.
  await open();
  expect(sent()).toHaveLength(1);
  await finish({ status: 'saved', snapshot: sent()[0].field === 'name' ? { ...snapshot, name: renamed.name } : priced });
  expect(sent()).toHaveLength(2);
  expect(sent()).toEqual(expect.arrayContaining([priceChange, nameChange]));
  expect(price.value).toBe('99.00');
  expect(row.getByTestId('product-edit-name').textContent).toBe('Cup');
});

it('C2 restores both refused fields and shows each refusal in its own cell', async () => {
  const { row, price, update, leavePrice, typeName, open, finish } = setup();
  const refusalOf = ({ field }: ProductEditChange): ProductEditResult =>
    ({ status: 'refused', code: 'invalid', message: field === 'name' ? 'Name refused' : 'Price refused' });
  update.mockImplementationOnce(async (_context, _target, change) => refusalOf(change));
  leavePrice();
  fireEvent.blur(typeName());
  await open();
  await finish(refusalOf(update.mock.calls[0][2]));
  expect(update).toHaveBeenCalledTimes(2);
  const name = row.getByTestId('product-edit-name');
  expect(price.value).toBe('17.50');
  expect(name.textContent).toBe('Mug');
  expect(row.getByText('Price refused').closest('[role="cell"]')?.contains(price)).toBe(true);
  expect(row.getByText('Name refused').closest('[role="cell"]')?.contains(name)).toBe(true);
});

it('C3 sends a name typed during the read and blurred while the price saves', async () => {
  const { update, context, target, leavePrice, typeName, open, finish } = setup();
  update.mockResolvedValueOnce({ status: 'saved', snapshot: renamed });
  leavePrice();
  const name = typeName();
  await open();
  fireEvent.blur(name);
  expect(update).toHaveBeenCalledExactlyOnceWith(context, target, priceChange);
  await finish();
  expect(update).toHaveBeenCalledTimes(2);
  expect(update).toHaveBeenNthCalledWith(2, context, target, nameChange);
});

it.each([
  { label: 'Sale price', value: '12', expected: { field: 'salePrice', from: 1500, to: 1200, basis }, saved: { salePrice: { amount: 1200, ...basis } } },
  { label: 'Stock on hand', value: '5', expected: { field: 'stockOnHand', from: 52, to: 5, locationId: null }, saved: { stockOnHand: { quantity: 5 } } },
])('C4 sends $label typed during the read and blurred while the price saves', async ({ label, value, expected, saved }) => {
  const { row, update, context, target, leavePrice, open, finish } = setup();
  update.mockResolvedValueOnce({ status: 'saved', snapshot: { ...priced, ...saved } });
  leavePrice();
  const input = row.getByRole('textbox', { name: label });
  fireEvent.focus(input);
  change(input, value);
  await open();
  fireEvent.blur(input);
  expect(update).toHaveBeenCalledExactlyOnceWith(context, target, priceChange);
  await finish();
  expect(update).toHaveBeenCalledTimes(2);
  expect(update).toHaveBeenNthCalledWith(2, context, target, expected);
});

it('C5 sends one price on Enter followed by blur', async () => {
  const { price, update, context, target, open, finish } = setup();
  await open();
  change(price, '99');
  fireEvent.keyDown(price, { key: 'Enter' });
  expect(update).toHaveBeenCalledExactlyOnceWith(context, target, priceChange);
  fireEvent.blur(price);
  await finish();
  expect(update).toHaveBeenCalledTimes(1);
});

it('C6 sends nothing for a sale price focused and left untouched during a save', async () => {
  const { row, update, context, target, leavePrice, open, finish } = setup();
  leavePrice();
  await open();
  const sale = row.getByRole('textbox', { name: 'Sale price' });
  fireEvent.focus(sale);
  fireEvent.blur(sale);
  await finish();
  expect(update).toHaveBeenCalledExactlyOnceWith(context, target, priceChange);
});
