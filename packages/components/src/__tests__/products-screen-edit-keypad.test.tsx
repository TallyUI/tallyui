import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConnectorProvider, formatMoney, MoneyFormatProvider, type Cashier, type MoneyFormat, type ProductEdit, type ProductEditResult, type ProductEditSnapshot, type SyncContext } from '@tallyui/core';
import { medusaConnector, medusaProductTraits } from '@tallyui/connector-medusa';
import { useProductEdit } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { ProductEditSheet } from '../product/product-edit-sheet';
import { ProductTable } from '../product/product-table';
import { useProductsScreenColumns } from '../product/products-screen-columns';
import { renderedClasses } from './fiber';

const mode = vi.hoisted(() => ({ typed: false }));
vi.mock('../product/keypad-cells', async (importOriginal) => {
  const cells = await importOriginal<typeof import('../product/keypad-cells')>();
  return { get KEYPAD_CELLS() { return !mode.typed && cells.KEYPAD_CELLS; } };
});
vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));

afterEach(() => {
  cleanup();
  mode.typed = false;
});

const basis = { currency: 'EUR', taxInclusive: false };
const snapshot = { basePrice: { amount: 1750, ...basis }, name: { value: 'Mug' }, salePrice: { amount: 1500, ...basis }, stockOnHand: { quantity: 9 } };
const stock = 'product-edit-stockOnHand', regular = 'product-edit-basePrice', sale = 'product-edit-salePrice';
const id = (name: string) => screen.getByTestId(name);
const context: SyncContext = { connectorId: 'fake', baseUrl: 'https://store.test', headers: {} };
const cashier: Cashier = { id: '1', name: 'Ana', permissions: ['editProducts'] };
const target = { productId: 'mug' };
const countChange = (to: number, from = 9) => ({ field: 'stockOnHand', from, to, locationId: null });

function setup(sheet = false, format?: MoneyFormat, barcode = false) {
  let resolve!: (value: ProductEditSnapshot) => void, reject!: (error: Error) => void;
  const reading = new Promise<ProductEditSnapshot>((accept, fail) => { resolve = accept; reject = fail; });
  const read = vi.fn<ProductEdit['read']>().mockReturnValue(reading);
  let answer!: (result: ProductEditResult) => void;
  const saving = new Promise<ProductEditResult>((accept) => { answer = accept; });
  const update = vi.fn<ProductEdit['update']>().mockReturnValue(saving);
  const productEdit = { read, update };
  function Host({ productId }: { productId: string }) {
    const doc = { id: productId, title: 'Mug', status: 'published', variants: [{ id: 'grey', title: 'Grey', sku: 'GREY',
      prices: [{ amount: 20, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 5 }] };
    const [open, setOpen] = useState(true);
    const edit = useProductEdit({ productEdit, context, cashier, targetOf: () => ({ productId }) })!;
    const columns = useProductsScreenColumns({ edit, barcode: barcode ? {} : undefined });
    return sheet ? <ProductEditSheet doc={doc} edit={edit} traits={medusaProductTraits} open={open} onOpenChange={setOpen} />
      : <ProductTable items={[doc]} columns={columns} />;
  }
  const tree = (productId: string) => <ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}>
    <MoneyFormatProvider format={format}><Host productId={productId} /><PortalHost /></MoneyFormatProvider>
  </ConnectorProvider>;
  const { rerender } = render(tree(target.productId));
  return {
    read, update, swap: () => rerender(tree('bowl')),
    land: (value: ProductEditSnapshot = snapshot) => act(async () => resolve(value)),
    fail: () => act(async () => reject(new Error('Offline'))),
    finish: (result: ProductEditResult) => act(async () => answer(result)),
  };
}

it('P19 typed fields with keypads off, including the P17 move from stock to price', async () => {
  mode.typed = true;
  const { read, update, land, finish } = setup();
  const field = screen.getByRole('textbox', { name: 'Stock on hand' });
  expect(field).toBe(id(stock));
  expect(screen.queryByRole('button', { name: /Stock on hand/ })).toBeNull();
  fireEvent.focus(field);
  await land();
  fireEvent.change(field, { target: { value: '42' } });
  fireEvent.blur(field);
  const price = screen.getByRole<HTMLInputElement>('textbox', { name: 'Regular price' });
  fireEvent.focus(price);
  expect(read).toHaveBeenCalledTimes(1);
  expect(update).toHaveBeenCalledExactlyOnceWith(context, target, countChange(42));
  expect(price.value).toBe('17.50');
  fireEvent.change(price, { target: { value: '23' } });
  expect(price.value).toBe('23');
  await finish({ status: 'saved', snapshot: { ...snapshot, stockOnHand: { quantity: 42 } } });
  expect(price.value).toBe('23');
  expect(update).toHaveBeenCalledTimes(1);
});

const click = (name: string) => fireEvent.click(id(name));
const key = (key: string) => fireEvent.keyDown(document, { key });
function type(digits: string) {
  for (const digit of digits) { vi.setSystemTime(Date.now() + 40); key(digit); }
  vi.useRealTimers();
}
function clear(field: string) {
  const text = id(field + '-value').textContent!;
  for (let i = 0; i < text.length; i++) key('Backspace');
  expect(id(field + '-value').textContent).toBe('');
}
const closed = (field: string) => waitFor(() => expect(screen.queryByTestId(field + '-panel')).toBeNull());
async function open(field: string) {
  click(field);
  await screen.findByTestId(field + '-panel');
}
async function ready(field: string, value: ProductEditSnapshot = snapshot, format?: MoneyFormat) {
  const world = setup(false, format, !!value.barcode);
  await open(field);
  await world.land(value);
  return world;
}

it('P1 stock reads before writing 42 once on Done', async () => {
  const { read, update } = await ready(stock);
  expect(read).toHaveBeenCalledExactlyOnceWith(context, target);
  click(stock + '-keypad-key-4');
  click(stock + '-keypad-key-2');
  expect(update).not.toHaveBeenCalled();
  click(stock + '-done');
  expect(update).toHaveBeenCalledExactlyOnceWith(context, target, countChange(42));
  expect(read).toHaveBeenCalledBefore(update);
});

it('P2 stock steps from the store value only after the read', async () => {
  const { land, update } = setup();
  expect(id(stock).textContent).toBe('5');
  await open(stock);
  expect(id(stock + '-step-up').getAttribute('aria-disabled')).toBe('true');
  click(stock + '-step-up');
  await land();
  expect(id(stock + '-value').textContent).toBe('9');
  click(stock + '-step-up');
  expect(id(stock + '-value').textContent).toBe('10');
  click(stock + '-done');
  expect(update).toHaveBeenCalledExactlyOnceWith(context, target, countChange(10));
});

it('P3 stock typed and closed during the read is sent once after it', async () => {
  const { land, update } = setup();
  await open(stock);
  type('42');
  click(stock + '-done');
  expect(id(stock).textContent).toBe('42');
  expect(update).not.toHaveBeenCalled();
  await land();
  expect(update).toHaveBeenCalledExactlyOnceWith(context, target, countChange(42));
});

it.each([false, true])('P4 Escape during a read drops stock even after a queued Done (reopen %s)', async (reopen) => {
  const { land, update } = setup();
  await open(stock);
  type('42');
  if (reopen) {
    click(stock + '-done');
    await closed(stock);
    await open(stock);
  }
  key('Escape');
  await closed(stock);
  await land();
  expect(screen.queryByTestId('product-edit-error')).toBeNull();
  expect(id(stock).textContent).toBe('9');
  expect(update).not.toHaveBeenCalled();
});

it('P4 Escape during a later read never queues the previous snapshot for writing', async () => {
  const { read, update } = await ready(stock);
  click(stock + '-done');
  await closed(stock);
  let resolve!: (value: ProductEditSnapshot) => void;
  read.mockReturnValueOnce(new Promise((accept) => { resolve = accept; }));
  await open(stock);
  type('42');
  key('Escape');
  await closed(stock);
  await act(async () => resolve({ ...snapshot, stockOnHand: { quantity: 13 } }));
  expect(id(stock).textContent).toBe('13');
  expect(update).not.toHaveBeenCalled();
});

it('P5 three steps and a press outside send just the final stock', async () => {
  const { update } = await ready(stock);
  for (let i = 0; i < 3; i++) click(stock + '-step-up');
  expect(update).not.toHaveBeenCalled();
  click(stock + '-overlay');
  expect(update).toHaveBeenCalledExactlyOnceWith(context, target, countChange(12));
});

it.each([9, null])('P6 unchanged stock %s does not write', async (quantity) => {
  const { update } = await ready(stock, { ...snapshot, stockOnHand: { quantity } });
  click(stock + '-done');
  expect(id(stock).textContent).toBe(quantity === null ? '—' : '9');
  expect(update).not.toHaveBeenCalled();
});

it('P7 typing minus then 3 sends negative stock', async () => {
  const { update } = await ready(stock);
  type('-3');
  click(stock + '-done');
  expect(update).toHaveBeenCalledExactlyOnceWith(context, target, countChange(-3));
});

it('P8 over-limit stock stays readable under its error until replaced', async () => {
  const { update } = await ready(stock);
  type('10000000');
  click(stock + '-done');
  expect(id('product-edit-error').textContent).toBe('That number is too large. Nothing was changed.');
  expect(id(stock).textContent).toBe('10000000');
  expect(update).not.toHaveBeenCalled();
  await closed(stock);
  await open(stock);
  key('7');
  expect(id(stock + '-value').textContent).toBe('7');
  expect(screen.queryByTestId('product-edit-error')).toBeNull();
});

it('P9 regular price writes once', async () => {
  const { update } = await ready(regular);
  type('18.25');
  click(regular + '-done');
  expect(update).toHaveBeenCalledExactlyOnceWith(context, target, { field: 'basePrice', from: 1750, to: 1825, basis });
});

it('P9 blank regular price is refused', async () => {
  const { update } = await ready(regular);
  clear(regular);
  click(regular + '-done');
  expect(id('product-edit-error').textContent).toBe('Enter a price.');
  expect(update).not.toHaveBeenCalled();
});

it.each([1500, null])('P10 clearing sale price %s writes null only for an existing price', async (amount) => {
  const { update } = await ready(sale, { ...snapshot, salePrice: { amount, ...basis } });
  clear(sale);
  click(sale + '-done');
  if (amount === null) expect(update).not.toHaveBeenCalled();
  else expect(update).toHaveBeenCalledExactlyOnceWith(context, target, { field: 'salePrice', from: amount, to: null, basis });
});

it('P11 Escape restores the store price without writing', async () => {
  const { update } = await ready(regular);
  type('99');
  key('Escape');
  await closed(regular);
  expect(id(regular).textContent).toBe(formatMoney(snapshot.basePrice));
  expect(update).not.toHaveBeenCalled();
});

it('P12 a third decimal is refused and stays on the price trigger', async () => {
  const { update } = await ready(regular);
  type('13.456');
  click(regular + '-done');
  expect(id('product-edit-error').textContent).toBe('Use at most 2 decimal places.');
  expect(id(regular).textContent).toBe('13.456');
  expect(update).not.toHaveBeenCalled();
});

it('P13 the next key after a read failure closes without writing', async () => {
  const { fail, update } = setup();
  await open(stock);
  await fail();
  expect(id(stock + '-panel')).toBeTruthy();
  key('3');
  await closed(stock);
  expect(id('product-edit-notice').textContent).toContain('Could not read this product from the store.');
  expect(update).not.toHaveBeenCalled();
});

it('P14 a conflict shows the fresh count and opens again from it', async () => {
  const { read, finish, update } = await ready(stock);
  key('3');
  click(stock + '-done');
  const fresh = { ...snapshot, stockOnHand: { quantity: 13 } };
  await finish({ status: 'conflict', snapshot: fresh });
  expect(id('product-edit-notice').textContent).toContain('The store has changed this to 13.');
  expect(id(stock).textContent).toBe('13');
  read.mockResolvedValueOnce(fresh);
  await open(stock);
  await waitFor(() => expect(id(stock + '-value').textContent).toBe('13'));
  expect(update).toHaveBeenCalledExactlyOnceWith(context, target, countChange(3));
});

it('P15 no keypad or write for an uneditable field', async () => {
  const { update, land } = setup();
  await open(sale);
  type('12');
  await land({ basePrice: snapshot.basePrice, stockOnHand: snapshot.stockOnHand });
  await closed(sale);
  expect(screen.queryByTestId(sale)).toBeNull();
  expect(id('product-edit-locked').textContent).toBe('Not editable from the till.');
  expect(update).not.toHaveBeenCalled();
});

it('P16 replacing the product in the row sends nothing for either product', async () => {
  const { swap, update } = await ready(stock);
  type('38');
  swap();
  await closed(stock);
  expect(id('product-row-bowl').contains(id(stock))).toBe(true);
  expect(update).not.toHaveBeenCalled();
});

it('P17 opening price sends stock once and price accepts typing throughout that save', async () => {
  const { read, update, finish } = await ready(stock);
  type('42');
  await open(regular);
  await closed(stock);
  expect(read).toHaveBeenCalledTimes(1);
  expect(update).toHaveBeenCalledExactlyOnceWith(context, target, countChange(42));
  expect(id(regular + '-value').textContent).toBe('17.50');
  type('23');
  expect(id(regular + '-value').textContent).toBe('23');
  await finish({ status: 'saved', snapshot: { ...snapshot, stockOnHand: { quantity: 42 } } });
  expect(id(regular + '-value').textContent).toBe('23');
  expect(update).toHaveBeenCalledTimes(1);
});

it('P17 opening stock sends price once and stock accepts typing throughout that save', async () => {
  const { read, update, finish } = await ready(regular);
  type('23');
  await open(stock);
  await closed(regular);
  expect(read).toHaveBeenCalledTimes(1);
  expect(update).toHaveBeenCalledExactlyOnceWith(context, target, { field: 'basePrice', from: 1750, to: 2300, basis });
  type('42');
  expect(id(stock + '-value').textContent).toBe('42');
  await finish({ status: 'saved', snapshot: { ...snapshot, basePrice: { amount: 2300, ...basis } } });
  expect(id(stock + '-value').textContent).toBe('42');
  expect(update).toHaveBeenCalledTimes(1);
  click(stock + '-done');
  expect(update).toHaveBeenCalledTimes(2);
  expect(update).toHaveBeenLastCalledWith(context, target, countChange(42));
});

it('P18 Done after Escape writes stock once in an editable sheet', async () => {
  const { land, update } = setup(true);
  await land();
  await open(stock);
  type('12');
  key('Escape');
  await closed(stock);
  expect(update).not.toHaveBeenCalled();
  await open(stock);
  type('42');
  click(stock + '-done');
  expect(update).toHaveBeenCalledExactlyOnceWith(context, target, countChange(42));
});

it('P18 sheet keypads take focus, Escape leaves the sheet open, Save and Close still work', async () => {
  const { land, finish, update } = setup(true);
  await land();
  for (const field of [regular, sale, stock]) {
    await open(field);
    expect(id(field + '-dialog').contains(document.activeElement)).toBe(true);
    type('34');
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await closed(field);
    expect(id('product-edit-sheet')).toBeTruthy();
    expect(update).not.toHaveBeenCalled();
  }
  fireEvent.change(id('product-edit-sheet-input-name'), { target: { value: 'Cup' } });
  click('product-edit-sheet-save-name');
  expect(update).toHaveBeenCalledExactlyOnceWith(context, target, { field: 'name', from: 'Mug', to: 'Cup' });
  await finish({ status: 'saved', snapshot: { ...snapshot, name: { value: 'Cup' } } });
  click('product-edit-sheet-close');
  await waitFor(() => expect(screen.queryByTestId('product-edit-sheet')).toBeNull());
});

function expectRefused(field: string, text: string, message: string) {
  const cell = within(id(field).closest<HTMLElement>('[role="cell"]')!);
  expect(cell.getByTestId('product-edit-error').textContent).toBe(message);
  expect(id(field).textContent).toBe(text);
}

it.each(['1.5', '12a', 'SKU-1234', '12-34', '1,000'])('R1 stock refuses all of %s', async (text) => {
  const { update } = await ready(stock);
  type(text);
  key('Enter');
  expectRefused(stock, text, 'Enter a whole number.');
  expect(update).not.toHaveBeenCalled();
});

const stored = (quantity: number) => ({ ...snapshot, stockOnHand: { quantity } });

it.each(['-3', '-12', '3'])('N1 %s over a stored -4 writes that number once', async (text) => {
  const { update } = await ready(stock, stored(-4));
  type(text);
  key('Enter');
  expect(update).toHaveBeenCalledExactlyOnceWith(context, target, countChange(Number(text), -4));
});

it('N2 typing the stored -4 again does not write', async () => {
  const { update } = await ready(stock, stored(-4));
  type('-4');
  key('Enter');
  await closed(stock);
  expect(id(stock).textContent).toBe('-4');
  expect(screen.queryByTestId('product-edit-error')).toBeNull();
  expect(update).not.toHaveBeenCalled();
});

it.each([
  ['N3', -4, '-'], ['N3', 9, '-'], ['N4', 9, '--'], ['N4', 9, '--3'], ['N4', 9, '- 3'],
] as const)('%s over a stored %s refuses all of "%s"', async (_, quantity, text) => {
  const { update } = await ready(stock, stored(quantity));
  type(text);
  key('Enter');
  expectRefused(stock, text, 'Enter a whole number.');
  expect(update).not.toHaveBeenCalled();
});

it('N5 -3 typed and entered before the read lands writes once after it', async () => {
  const { land, update } = setup();
  await open(stock);
  type('-3');
  key('Enter');
  expect(update).not.toHaveBeenCalled();
  await land(stored(-4));
  expect(update).toHaveBeenCalledExactlyOnceWith(context, target, countChange(-3, -4));
});

it('N6 -3 after a step up writes -3', async () => {
  const { update } = await ready(stock);
  click(stock + '-step-up');
  expect(id(stock + '-value').textContent).toBe('10');
  type('-3');
  key('Enter');
  expect(update).toHaveBeenCalledExactlyOnceWith(context, target, countChange(-3));
});

const point = { decimalSeparator: '.', thousandSeparator: ',' };
const comma = { decimalSeparator: ',', thousandSeparator: '.' };
const priceReady = (currency: string, format?: MoneyFormat) =>
  ready(regular, { basePrice: { ...snapshot.basePrice, currency } }, format);

it.each([
  ['R2', 'EUR', '-5', 'Enter a price of 0 or more.'],
  ['R3', 'JPY', '12.5', 'Use a whole amount.'],
  ['R10', 'EUR', '1.2.3', 'Enter a number.'],
])('%s %s refuses all of %s', async (_, currency, text, message) => {
  const { update } = await priceReady(currency);
  type(text);
  key('Enter');
  expectRefused(regular, text, message);
  expect(update).not.toHaveBeenCalled();
});

it.each([
  { row: 'R4', currency: 'KWD', format: point, text: '1,000', to: 1000000 },
  { row: 'R5', currency: 'KWD', format: comma, text: '1.000', to: 1000000 },
  { row: 'R6', currency: 'EUR', format: point, text: '1,000.50', to: 100050 },
  { row: 'R7', currency: 'EUR', format: comma, text: '12,5', to: 1250 },
])('$row keyboard entry of $text in $currency', async ({ currency, format, text, to }) => {
  const { update } = await priceReady(currency, format);
  type(text);
  key('Enter');
  expect(update).toHaveBeenCalledExactlyOnceWith(context, target, { field: 'basePrice', from: 1750, to, basis: { ...basis, currency } });
});

it.each([
  { row: 'R7', currency: 'EUR', format: comma, keys: ['1', '2', 'decimal', '5'], to: 1250 },
  { row: 'R8', currency: 'JPY', format: point, keys: ['1', '2', '5'], to: 125 },
  { row: 'R9', currency: 'KWD', format: point, keys: ['1', 'decimal', '2', '5', '0'], to: 1250 },
])('$row on-screen price keys for $currency', async ({ currency, format, keys, to }) => {
  const { update } = await priceReady(currency, format);
  const keypad = regular + '-keypad-key-';
  if (currency === 'JPY') expect(screen.queryByTestId(keypad + 'decimal')).toBeNull();
  else expect(id(keypad + 'decimal').textContent).toBe(format.decimalSeparator);
  for (const name of keys) click(keypad + name);
  key('Enter');
  expect(update).toHaveBeenCalledExactlyOnceWith(context, target, { field: 'basePrice', from: 1750, to, basis: { ...basis, currency } });
});

const priceChange = (to: number) => ({ field: 'basePrice', from: 1750, to, basis });

it.each([
  ['Q1', 'EUR', point, '.'], ['Q1', 'EUR', comma, ','], ['Q1', 'KWD', point, '.'],
  ['Q2', 'EUR', point, '5<.'], ['Q2', 'EUR', point, '.5<'],
] as const)('%s %s a separator alone is refused (%o, %s)', async (_, currency, format, keys) => {
  const { update } = await priceReady(currency, format);
  for (const name of keys) key(name === '<' ? 'Backspace' : name);
  key('Enter');
  expectRefused(regular, format.decimalSeparator, 'Enter a number.');
  expect(update).not.toHaveBeenCalled();
});

it('Q3 the decimal key alone and Done are refused', async () => {
  const { update } = await priceReady('EUR', point);
  click(regular + '-keypad-key-decimal');
  click(regular + '-done');
  expectRefused(regular, '.', 'Enter a number.');
  expect(update).not.toHaveBeenCalled();
});

it('Q12 the decimal key after a digit and Backspace is refused alone', async () => {
  const { update } = await priceReady('EUR', point);
  type('5');
  key('Backspace');
  click(regular + '-keypad-key-decimal');
  click(regular + '-done');
  expectRefused(regular, '.', 'Enter a number.');
  expect(update).not.toHaveBeenCalled();
});

it('Q4 a separator entered before the read lands is refused after it', async () => {
  const { land, update } = setup(false, point);
  await open(regular);
  key('.');
  key('Enter');
  await land();
  expectRefused(regular, '.', 'Enter a number.');
  expect(update).not.toHaveBeenCalled();
});

it.each(['the text field', 'typed', 'pressed'])('Q5 .5 with and without a format (%s)', async (how) => {
  mode.typed = how === 'the text field';
  for (const format of [point, undefined]) {
    const { land, update } = setup(false, format);
    if (mode.typed) fireEvent.focus(id(regular));
    else await open(regular);
    await land();
    if (mode.typed) {
      fireEvent.change(id(regular), { target: { value: '.5' } });
      fireEvent.blur(id(regular));
    } else {
      if (how === 'typed') type('.5');
      else for (const name of ['decimal', '5']) click(regular + '-keypad-key-' + name);
      key('Enter');
    }
    if (format) expect(update).toHaveBeenCalledExactlyOnceWith(context, target, priceChange(50));
    else {
      expect(id('product-edit-error').textContent).toBe('Enter a number.');
      expect(update).not.toHaveBeenCalled();
    }
    cleanup();
  }
});

it('Q6 0. and Enter write a price of 0 once', async () => {
  const { update } = await priceReady('EUR', point);
  type('0.');
  key('Enter');
  expect(update).toHaveBeenCalledExactlyOnceWith(context, target, priceChange(0));
});

it.each([
  { field: regular, text: '18', change: priceChange(1800) },
  { field: stock, text: '4', change: countChange(4) },
  { field: stock, text: '4', change: countChange(4), from: stock + '-step-up' },
  { field: regular, text: '' },
  { field: stock, text: '' },
].flatMap((row) => [{ ...row, shiftKey: false }, { ...row, shiftKey: true }]))(
  'Q7 Tab saves "$text" in $field and closes (shift $shiftKey, focus on $from)', async ({ field, text, change, from, shiftKey }) => {
    const { update } = await ready(field);
    type(text);
    if (from) act(() => id(from).focus());
    // false would be a prevented default: the browser's own Tab must still move on.
    expect(fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey })).toBe(true);
    await closed(field);
    if (change) expect(update).toHaveBeenCalledExactlyOnceWith(context, target, change);
    else expect(update).not.toHaveBeenCalled();
    expect(screen.queryByTestId('product-edit-error')).toBeNull();
  });

it.each(['', '18'])('Q13 Tab while the read runs closes the keypad (typed "%s")', async (text) => {
  const { land, update } = setup();
  await open(regular);
  type(text);
  fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
  await land();
  await closed(regular);
  if (text) expect(update).toHaveBeenCalledExactlyOnceWith(context, target, priceChange(1800));
  else expect(update).not.toHaveBeenCalled();
});

it('Q9 -3 after 5 and Backspace writes -3', async () => {
  const { update } = await ready(stock);
  key('5');
  key('Backspace');
  type('-3');
  key('Enter');
  expect(update).toHaveBeenCalledExactlyOnceWith(context, target, countChange(-3));
});

it('Q10 a typed minus and the 3 key on the screen write -3', async () => {
  const { update } = await ready(stock);
  key('-');
  click(stock + '-keypad-key-3');
  click(stock + '-done');
  expect(update).toHaveBeenCalledExactlyOnceWith(context, target, countChange(-3));
});

it.each([
  ['R11', stock, '9'],
  ['R12', sale, formatMoney(snapshot.salePrice)],
] as const)('%s a leading space leaves %s unchanged', async (_, field, rest) => {
  const { update } = await ready(field);
  key(' ');
  key('Enter');
  await closed(field);
  expect(id(field).textContent).toBe(rest);
  expect(screen.queryByTestId('product-edit-error')).toBeNull();
  expect(update).not.toHaveBeenCalled();
});

it('R13 Backspace down to empty and Enter clears a sale price', async () => {
  const { update } = await ready(sale);
  clear(sale);
  key('Enter');
  expect(update).toHaveBeenCalledExactlyOnceWith(context, target, { field: 'salePrice', from: 1500, to: null, basis });
});

it('R14 shortcuts followed by an outside press leave stock alone', async () => {
  const { update } = await ready(stock);
  fireEvent.keyDown(document, { key: '0', metaKey: true });
  fireEvent.keyDown(document, { key: '0', ctrlKey: true });
  fireEvent.keyDown(document, { key: '5', altKey: true });
  fireEvent.keyDown(document, { key: '-', metaKey: true });
  click(stock + '-overlay');
  await closed(stock);
  expect(id(stock).textContent).toBe('9');
  expect(update).not.toHaveBeenCalled();
});

it('R15 focusing Barcode in the same row saves stock once', async () => {
  const { update } = await ready(stock, { ...snapshot, barcode: { value: '5012345678900' } });
  type('42');
  const barcode = screen.getByRole('textbox', { name: 'Barcode' });
  act(() => barcode.focus());
  expect(document.activeElement).toBe(barcode);
  expect(update).toHaveBeenCalledExactlyOnceWith(context, target, countChange(42));
});

it('R16 the on-screen digit after a typed point reaches the stock check on Done', async () => {
  const { update } = await ready(stock);
  type('1.');
  click(stock + '-keypad-key-5');
  expect(id(stock + '-value').textContent).toBe('1.5');
  click(stock + '-done');
  expectRefused(stock, '1.5', 'Enter a whole number.');
  expect(update).not.toHaveBeenCalled();
});

it('R21 ProductEditSheet gives both web price buttons the field height and border', async () => {
  const { land } = setup(true);
  await land();
  for (const field of [regular, sale]) {
    expect(id(field).getAttribute('role')).toBe('button');
    expect(renderedClasses(id(field))).toEqual(expect.arrayContaining(['h-11', 'border']));
  }
});
