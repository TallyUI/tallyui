import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ConnectorProvider, MoneyFormatProvider, type Cashier, type ProductEdit, type ProductEditResult, type ProductEditSnapshot, type SyncContext } from '@tallyui/core';
import { medusaConnector } from '@tallyui/connector-medusa';
import { useProductEdit, type ProductEditController } from '@tallyui/pos';
import { ProductTable } from '../product/product-table';
import { useProductsScreenColumns } from '../product/products-screen-columns';

vi.mock('../product/keypad-cells', () => ({ KEYPAD_CELLS: false }));

vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));

afterEach(cleanup);

const basis = { currency: 'EUR', taxInclusive: false };
const snapshot = {
  basePrice: { amount: 1750, ...basis }, salePrice: { amount: 1500, ...basis },
  stockOnHand: { quantity: 52 }, name: { value: 'Mug' }, barcode: { value: '5012345678900' },
};
const priced = {
  basePrice: { amount: 9900, ...basis }, salePrice: { ...snapshot.salePrice },
  stockOnHand: { ...snapshot.stockOnHand }, name: { ...snapshot.name }, barcode: { ...snapshot.barcode },
};
const priceChange = { field: 'basePrice', from: 1750, to: 9900, basis };
const sale = { label: 'Sale price', value: '12.50', expected: { field: 'salePrice', from: 1500, to: 1250, basis },
  saved: { salePrice: { amount: 1250, ...basis } }, changed: { salePrice: { amount: 1400, ...basis } }, shown: '14.00' };
const stock = { label: 'Stock on hand', value: '5', expected: { field: 'stockOnHand', from: 52, to: 5, locationId: null },
  saved: { stockOnHand: { quantity: 5 } }, changed: { stockOnHand: { quantity: 48 } }, shown: '48' };
const change = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });

function setup() {
  const doc = { id: 'tracked', title: 'Tracked', status: 'published', variants: [{ id: 'grey', title: 'Grey', sku: 'GREY',
    barcode: '5012345678900', prices: [{ amount: 20, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 52 }] };
  const target = { productId: doc.id };
  const context: SyncContext = { connectorId: 'fake', baseUrl: 'https://store.test', headers: {} };
  const cashier: Cashier = { id: '1', name: 'Ana', permissions: ['editProducts'] };
  let resolve!: (value: ProductEditSnapshot) => void;
  const reading = new Promise<ProductEditSnapshot>((accept) => { resolve = accept; });
  const read = vi.fn<ProductEdit['read']>().mockReturnValueOnce(reading);
  let answer!: (result: ProductEditResult) => void;
  let reject!: (error: Error) => void;
  const saving = new Promise<ProductEditResult>((accept, fail) => { answer = accept; reject = fail; });
  const update = vi.fn<ProductEdit['update']>().mockReturnValueOnce(saving);
  const productEdit = { read, update };
  function Table() {
    const edit = useProductEdit({ productEdit, context, cashier, targetOf: () => target }) ?? undefined;
    return <ProductTable items={[doc]} columns={useProductsScreenColumns({ edit, nameEdit: edit, barcode: {} })} />;
  }
  const table = (decimalSeparator: string) => <MoneyFormatProvider format={{ decimalSeparator }}>
    <ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}><Table /></ConnectorProvider>
  </MoneyFormatProvider>;
  const { rerender } = render(table('.'));
  const row = within(screen.getByTestId('product-row-tracked'));
  const focus = (name: string) => {
    if (name === 'Name') fireEvent.click(row.getByTestId('product-edit-name'));
    const input = row.getByRole<HTMLInputElement | HTMLTextAreaElement>('textbox', { name });
    fireEvent.focus(input);
    return input;
  };
  const price = focus('Regular price');
  const leavePrice = () => { change(price, '99'); fireEvent.blur(price); };
  const open = () => act(async () => resolve(snapshot));
  const startSave = async () => {
    leavePrice();
    await open();
    expect(update).toHaveBeenCalledExactlyOnceWith(context, target, priceChange);
  };
  const finish = (fresh: ProductEditSnapshot = priced) => act(async () => answer({ status: 'saved', snapshot: fresh }));
  const fail = () => act(async () => reject(new Error('Unconfirmed')));
  return { row, focus, price, read, update, context, target, leavePrice, open, startSave, finish, fail, reformat: () => rerender(table(',')) };
}

it.each([
  sale, stock,
  { label: 'Name', value: 'Cup', expected: { field: 'name', from: 'Mug', to: 'Cup' }, saved: { name: { value: 'Cup' } } },
  { label: 'Barcode', value: '4006381333931', expected: { field: 'barcode', from: '5012345678900', to: '4006381333931' },
    saved: { barcode: { value: '4006381333931' } } },
])('T1 keeps $label typed during the price save and sends it on blur', async ({ label, value, expected, saved }) => {
  const { focus, update, context, target, startSave, finish } = setup();
  update.mockResolvedValueOnce({ status: 'saved', snapshot: { ...priced, ...saved } });
  await startSave();
  const input = focus(label);
  change(input, value);
  expect(input.value).toBe(value);
  await finish();
  expect(input.value).toBe(value);
  expect(update).toHaveBeenCalledTimes(1);
  await act(async () => { fireEvent.blur(input); });
  expect(update).toHaveBeenCalledTimes(2);
  expect(update).toHaveBeenNthCalledWith(2, context, target, expected);
});

it.each([sale, stock])('T2 keeps $label typed during the read through the save', async ({ label, value, expected, saved }) => {
  const { focus, update, context, target, leavePrice, open, finish } = setup();
  update.mockResolvedValueOnce({ status: 'saved', snapshot: { ...priced, ...saved } });
  leavePrice();
  const input = focus(label);
  change(input, value);
  await open();
  expect(update).toHaveBeenCalledExactlyOnceWith(context, target, priceChange);
  expect(input.value).toBe(value);
  await finish();
  expect(input.value).toBe(value);
  expect(update).toHaveBeenCalledTimes(1);
  await act(async () => { fireEvent.blur(input); });
  expect(update).toHaveBeenCalledTimes(2);
  expect(update).toHaveBeenNthCalledWith(2, context, target, expected);
});

it.each([sale, stock])('T3 shows a changed $label and ignores typing until refocused', async ({ label, value, changed, shown }) => {
  const { focus, read, update, startSave, finish } = setup();
  await startSave();
  const input = focus(label);
  change(input, value);
  expect(input.value).toBe(value);
  const fresh = { ...priced, ...changed };
  await finish(fresh);
  expect(input.value).toBe(shown);
  change(input, '7');
  expect(input.value).toBe(shown);
  fireEvent.blur(input);
  expect(update).toHaveBeenCalledTimes(1);
  read.mockResolvedValueOnce({ ...fresh });
  await act(async () => { fireEvent.focus(input); });
  expect(read).toHaveBeenCalledTimes(2);
  change(input, '8');
  expect(input.value).toBe('8');
  expect(update).toHaveBeenCalledTimes(1);
});

it('T4 ignores typing in the focused price after Enter sent it', async () => {
  const { price, update, context, target, open, finish } = setup();
  await open();
  change(price, '99');
  fireEvent.keyDown(price, { key: 'Enter' });
  expect(update).toHaveBeenCalledExactlyOnceWith(context, target, priceChange);
  change(price, '999');
  expect(price.value).toBe('99');
  await finish();
  expect(price.value).toBe('99.00');
  expect(update).toHaveBeenCalledTimes(1);
});

it('T5 refreshes an untouched focused sale price without writing on blur', async () => {
  const { focus, update, startSave, finish } = setup();
  await startSave();
  const input = focus(sale.label);
  await finish({ ...priced, ...sale.changed });
  expect(input.value).toBe(sale.shown);
  fireEvent.blur(input);
  expect(update).toHaveBeenCalledTimes(1);
});

it('T6 queues one sale price after Enter and blur during the save', async () => {
  const { focus, update, context, target, startSave, finish } = setup();
  update.mockResolvedValueOnce({ status: 'saved', snapshot: { ...priced, ...sale.saved } });
  await startSave();
  const input = focus(sale.label);
  change(input, sale.value);
  fireEvent.keyDown(input, { key: 'Enter' });
  fireEvent.blur(input);
  expect(update).toHaveBeenCalledTimes(1);
  await finish();
  expect(update).toHaveBeenCalledTimes(2);
  expect(update).toHaveBeenNthCalledWith(2, context, target, sale.expected);
});

it('T7 drops the draft on an unconfirmed save and sends nothing on blur', async () => {
  const { focus, price, update, startSave, fail } = setup();
  await startSave();
  const input = focus(sale.label);
  change(input, sale.value);
  expect(input.value).toBe(sale.value);
  await fail();
  expect(price.value).toBe('20.00');
  expect(input.value).toBe('');
  fireEvent.blur(input);
  expect(update).toHaveBeenCalledTimes(1);
});

it('T8 restores the store price when the format changes during typing', async () => {
  const { price, open, update, reformat } = setup();
  await open();
  change(price, '14');
  expect(price.value).toBe('14');
  reformat();
  expect(price.value).toBe('17,50');
  fireEvent.blur(price);
  expect(update).toHaveBeenCalledTimes(0);
});

it('T9 keeps invalid sale text and its error across the save', async () => {
  const { row, focus, update, startSave, finish } = setup();
  await startSave();
  const input = focus(sale.label);
  change(input, 'abc');
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(row.getByTestId('product-edit-error').textContent).toBe('Enter a number.');
  await finish();
  expect(input.value).toBe('abc');
  expect(row.getByTestId('product-edit-error').textContent).toBe('Enter a number.');
  expect(update).toHaveBeenCalledTimes(1);
});

function renderEditable(initial: ProductEditSnapshot | null) {
  const commit = vi.fn();
  function Table({ variantId, value }: { variantId: string; value: ProductEditSnapshot | null }) {
    const doc = { id: 'tracked', title: 'Tracked', status: 'published', variants: [{ id: variantId, title: variantId,
      barcode: snapshot.barcode.value, prices: [{ amount: 20, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 52 }] };
    const edit: ProductEditController = {
      targetOf: () => ({ productId: doc.id, variantId }),
      stateOf: () => ({ phase: value ? 'open' : 'reading', snapshot: value, notice: null }),
      open: vi.fn(), commit, dismiss: vi.fn(),
    };
    return <ProductTable items={[doc]} columns={useProductsScreenColumns({ edit, nameEdit: edit, barcode: {} })} />;
  }
  const table = (variantId: string, value: ProductEditSnapshot | null) =>
    <ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}>
      <Table variantId={variantId} value={value} />
    </ConnectorProvider>;
  const { rerender } = render(table('grey', initial));
  const row = screen.getByTestId('product-row-tracked');
  const input = (name: string) => within(row).getByRole<HTMLInputElement | HTMLTextAreaElement>('textbox', { name });
  return { commit, row, input, open: (variantId: string, value: ProductEditSnapshot) => rerender(table(variantId, value)) };
}

it.each([
  { label: 'Regular price', draft: '99', shown: '17.50' },
  { label: stock.label, draft: '7', shown: '52' },
  { label: 'Name', draft: 'Cup', shown: snapshot.name.value },
  { label: 'Barcode', draft: '4006381333931', shown: snapshot.barcode.value },
])('U1 drops unsent $label when the same row changes variant', ({ label, draft, shown }) => {
  const { commit, row, input, open } = renderEditable(snapshot);
  if (label === 'Name') fireEvent.click(within(row).getByTestId('product-edit-name'));
  const original = input(label);
  fireEvent.focus(original);
  change(original, draft);
  expect(original.value).toBe(draft);
  open('blue', { ...snapshot });
  expect(screen.getByTestId('product-row-tracked')).toBe(row);
  fireEvent.blur(original);
  expect(commit).not.toHaveBeenCalled();
  if (label === 'Name') expect(within(row).getByTestId('product-edit-name').textContent).toBe(shown);
  else expect(input(label).value).toBe(shown);
});

it('U2 drops a regular price queued during a read when the variant changes', () => {
  const { commit, input, open } = renderEditable(null);
  const price = input('Regular price');
  fireEvent.focus(price);
  change(price, '99');
  expect(price.value).toBe('99');
  fireEvent.blur(price);
  expect(commit).not.toHaveBeenCalled();
  open('blue', snapshot);
  expect(commit).not.toHaveBeenCalled();
  expect(input('Regular price').value).toBe('17.50');
});

it('U3 accepts typing when the blank name is refocused during a save', async () => {
  const { row, focus, startSave, finish } = setup();
  await startSave();
  const name = focus('Name');
  change(name, '');
  fireEvent.blur(name);
  expect(row.getByTestId('product-edit-error').textContent).toBe('Enter a name.');
  expect(row.getByRole('textbox', { name: 'Name' })).toBe(name);
  fireEvent.focus(name);
  change(name, 'Cup');
  expect(name.value).toBe('Cup');
  expect(row.queryByTestId('product-edit-error')).toBeNull();
  await finish();
});

it('U4 accepts more typing after the open price changes format', async () => {
  const { price, open, reformat } = setup();
  await open();
  change(price, '14');
  expect(price.value).toBe('14');
  reformat();
  expect(price.value).toBe('17,50');
  change(price, '12,50');
  expect(price.value).toBe('12,50');
});

it('U5 accepts more typing after a read replaces the displayed barcode', () => {
  const { input, open } = renderEditable(null);
  const barcode = input('Barcode');
  fireEvent.focus(barcode);
  expect(barcode.value).toBe(snapshot.barcode.value);
  change(barcode, '123');
  expect(barcode.value).toBe('123');
  open('grey', { barcode: { value: '456' } });
  expect(barcode.value).toBe('456');
  change(barcode, '789');
  expect(barcode.value).toBe('789');
});

it('U6 clears invalid sale text and its error after blur and refocus without typing', async () => {
  const { row, focus, startSave, finish } = setup();
  await startSave();
  const input = focus(sale.label);
  change(input, 'abc');
  fireEvent.blur(input);
  expect(input.value).toBe('abc');
  expect(row.getByTestId('product-edit-error').textContent).toBe('Enter a number.');
  fireEvent.focus(input);
  await finish();
  expect(input.value).toBe('15.00');
  expect(row.queryByTestId('product-edit-error')).toBeNull();
});
