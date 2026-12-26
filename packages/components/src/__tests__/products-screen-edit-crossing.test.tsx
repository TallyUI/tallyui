import { Activity, Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ConnectorProvider, type Cashier, type ProductEdit, type ProductEditResult, type ProductEditSnapshot, type SyncContext } from '@tallyui/core';
import { medusaConnector } from '@tallyui/connector-medusa';
import { useProductEdit } from '@tallyui/pos';
import { ProductTable } from '../product/product-table';
import { useProductsScreenColumns } from '../product/products-screen-columns';

vi.mock('../product/keypad-cells', () => ({ KEYPAD_CELLS: false }));

vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));

// react-dom has no type declarations in this workspace.
const { flushSync } = await vi.importActual<{ flushSync: (run: () => void) => void }>('react-dom');

afterEach(cleanup);

const basis = { currency: 'EUR', taxInclusive: false };
const snapshot = {
  basePrice: { amount: 1750, ...basis }, salePrice: { amount: 1500, ...basis }, stockOnHand: { quantity: 52 },
  name: { value: 'Mug' }, barcode: { value: '5012345678900' },
};
const priced = { ...snapshot, basePrice: { amount: 9900, ...basis } };
const priceChange = { field: 'basePrice', from: 1750, to: 9900, basis };
const type = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });
const never = new Promise<void>(() => {});

type Boundary = 'Activity' | 'Suspense';
function setup(boundary: Boundary = 'Activity') {
  const doc = { id: 'tracked', title: 'Tracked', status: 'published', variants: [{ id: 'grey', title: 'Grey', sku: 'GREY', barcode: '5012345678900',
    prices: [{ amount: 20, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 52 }] };
  const target = { productId: doc.id };
  const context: SyncContext = { connectorId: 'fake', baseUrl: 'https://store.test', headers: {} };
  const cashier: Cashier = { id: '1', name: 'Ana', permissions: ['editProducts'] };
  let resolve!: (value: ProductEditSnapshot) => void;
  const read = vi.fn<ProductEdit['read']>().mockReturnValueOnce(new Promise((accept) => { resolve = accept; }))
    .mockImplementation(async () => ({ ...snapshot }));
  let answer!: (result: ProductEditResult) => void;
  const update = vi.fn<ProductEdit['update']>().mockReturnValueOnce(new Promise((accept) => { answer = accept; }))
    .mockReturnValue(new Promise(() => {}));
  const productEdit = { read, update };
  function Table() {
    const edit = useProductEdit({ productEdit, context, cashier, targetOf: () => target }) ?? undefined;
    return <ProductTable items={[doc]} columns={useProductsScreenColumns({ edit, nameEdit: edit, barcode: {} })} />;
  }
  function Gate({ hidden }: { hidden: boolean }) {
    if (hidden) throw never;
    return null;
  }
  const tree = (hidden: boolean) => <ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}>
    {boundary === 'Activity' ? <Activity mode={hidden ? 'hidden' : 'visible'}><Table /></Activity>
      : <Suspense fallback={null}><Table /><Gate hidden={hidden} /></Suspense>}
  </ConnectorProvider>;
  const { rerender } = render(tree(false));
  const row = () => within(screen.getByTestId('product-row-tracked'));
  const box = (label: string) => row().getByRole<HTMLInputElement>('textbox', { name: label });
  /** Focus a cell; the name is a button until it is pressed. */
  const enter = (label: string) => {
    const button = label === 'Name' ? row().queryByRole('button', { name: /^(Tracked|Mug)$/ }) : null;
    if (button) fireEvent.click(button);
    else fireEvent.focus(box(label));
  };
  const typeIn = (label: string, value: string) => { enter(label); type(box(label), value); };
  const leave = (label: string) => fireEvent.blur(box(label));
  /** Press Enter and keep the focus: react-native-web would blur the input just after it. */
  const submit = (label: string) => {
    vi.spyOn(box(label), 'blur').mockImplementation(() => {});
    fireEvent.keyDown(box(label), { key: 'Enter' });
  };
  const shown = (label: string) => {
    if (label !== 'Name') return box(label).value;
    const cell = row().getByTestId<HTMLTextAreaElement>('product-edit-name');
    return cell.value || cell.textContent;
  };
  return {
    box, enter, typeIn, leave, submit, shown, resolve: () => resolve(snapshot),
    show: (visible: boolean) => act(async () => rerender(tree(!visible))),
    showNow: (visible: boolean) => flushSync(() => rerender(tree(!visible))),
    showSoon: () => rerender(tree(false)),
    land: () => act(async () => resolve(snapshot)),
    answer: () => act(async () => answer({ status: 'saved', snapshot: priced })),
    sent: () => update.mock.calls.map(([, , change]) => change),
  };
}

const cells = [
  { label: 'Regular price', typed: '99', store: '17.50', change: priceChange },
  { label: 'Sale price', typed: '12', store: '15.00', change: { field: 'salePrice', from: 1500, to: 1200, basis } },
  { label: 'Stock on hand', typed: '5', store: '52', change: { field: 'stockOnHand', from: 52, to: 5, locationId: null } },
  { label: 'Name', typed: 'Cup', store: 'Mug', change: { field: 'name', from: 'Mug', to: 'Cup' } },
  { label: 'Barcode', typed: '4006', store: '5012345678900', change: { field: 'barcode', from: '5012345678900', to: '4006' } },
];

describe.each<Boundary>(['Activity', 'Suspense'])('a change typed during the read, hidden by %s', (boundary) => {
  it.each(cells)('D1 D2 D6 $label: is dropped when the read lands while hidden, and a new value is sent once', async ({ label, typed, store, change }) => {
    const edit = setup(boundary);
    edit.typeIn(label, typed);
    edit.leave(label);
    await edit.show(false);
    await edit.land();
    expect(edit.sent()).toEqual([]);
    await edit.show(true);
    expect(edit.sent()).toEqual([]);
    expect(edit.shown(label)).toBe(store);

    // Focus reads the store again, so the new value waits for that read.
    edit.typeIn(label, typed);
    edit.leave(label);
    await edit.land();
    expect(edit.sent()).toEqual([change]);
    await edit.answer();
    expect(edit.sent()).toEqual([change]);
  });

  it.each(cells)('D3 $label: is dropped when the screen is back before the read lands', async ({ label, typed, store }) => {
    const edit = setup(boundary);
    edit.typeIn(label, typed);
    edit.leave(label);
    await edit.show(false);
    await edit.show(true);
    await edit.land();
    expect(edit.sent()).toEqual([]);
    expect(edit.shown(label)).toBe(store);
  });

  it.each(cells)('D3 $label: a new first part typed after the show is not sent when the read lands', async ({ label, typed }) => {
    const edit = setup(boundary);
    edit.typeIn(label, typed);
    edit.leave(label);
    await edit.show(false);
    await edit.show(true);
    edit.typeIn(label, '1');
    await edit.land();
    expect(edit.sent()).toEqual([]);
    expect(edit.shown(label)).toBe('1');
  });

  it.each(cells)('D3 $label: a value typed after the show without a new focus, and left, is sent once', async ({ label, typed, change }) => {
    const edit = setup(boundary);
    edit.typeIn(label, '1');
    await edit.show(false);
    await edit.show(true);
    type(edit.box(label), typed);
    edit.leave(label);
    await edit.land();
    expect(edit.sent()).toEqual([change]);
  });

  it.each(cells)('D4 $label: is not sent when the cell was never left, and typing on without a new focus is', async ({ label, typed, store, change }) => {
    const edit = setup(boundary);
    edit.typeIn(label, typed);
    await edit.show(false);
    await edit.land();
    await edit.show(true);
    expect(edit.sent()).toEqual([]);
    expect(edit.shown(label)).toBe(store);
    type(edit.box(label), typed);
    edit.leave(label);
    expect(edit.sent()).toEqual([change]);
  });

  it.each(cells)('D4 $label: a blur caused by the hiding queues nothing', async ({ label, typed }) => {
    const edit = setup(boundary);
    edit.typeIn(label, typed);
    const input = edit.box(label);
    // A browser may blur the cell after it is hidden and before React renders the hidden tree again.
    await act(async () => { edit.showNow(false); fireEvent.blur(input); });
    await edit.show(true);
    edit.typeIn(label, '1');
    await edit.land();
    expect(edit.sent()).toEqual([]);
  });

  it.each(cells)('D1 $label: is dropped when hide, read and show leave React no time to render the hidden tree', async ({ label, typed, store }) => {
    const edit = setup(boundary);
    edit.typeIn(label, typed);
    edit.leave(label);
    // Not flushed: the show then renders together with the read.
    await act(async () => {
      edit.showNow(false);
      edit.resolve();
      await new Promise((done) => { setTimeout(done, 0); });
      edit.showSoon();
    });
    expect(edit.sent()).toEqual([]);
    expect(edit.shown(label)).toBe(store);
  });
});

it.each(cells)('D5 R8 $label: a change left during the read is sent once when nothing is hidden', async ({ label, typed, change }) => {
  const edit = setup();
  edit.typeIn(label, typed);
  edit.leave(label);
  expect(edit.sent()).toEqual([]);
  await edit.land();
  expect(edit.sent()).toEqual([change]);
  await edit.answer();
  expect(edit.sent()).toEqual([change]);
});

it.each([
  { label: 'Sale price', parts: ['12'], full: '12.99', change: { field: 'salePrice', from: 1500, to: 1299, basis } },
  { label: 'Stock on hand', parts: ['1'], full: '12', change: { field: 'stockOnHand', from: 52, to: 12, locationId: null } },
  { label: 'Name', parts: ['Cu'], full: 'Cup', change: { field: 'name', from: 'Mug', to: 'Cup' } },
  { label: 'Barcode', parts: ['40'], full: '4006', change: { field: 'barcode', from: '5012345678900', to: '4006' } },
  // X2: the sale price is emptied to retype it.
  { label: 'Sale price', parts: ['1', ''], full: '12.99', change: { field: 'salePrice', from: 1500, to: 1299, basis } },
])('X1 X2 $label: "$parts" before the read lands and "$full" after it sends the whole value', async ({ label, parts, full, change }) => {
  const edit = setup();
  edit.typeIn('Regular price', '99');
  edit.leave('Regular price');
  edit.enter(label);
  for (const part of parts) type(edit.box(label), part);
  await edit.land();
  expect(edit.sent()).toEqual([priceChange]);
  type(edit.box(label), full);
  expect(edit.shown(label)).toBe(full);
  edit.leave(label);
  await edit.answer();
  expect(edit.sent()).toEqual([priceChange, change]);
});

// #3107: a value is sent only on leaving the cell or pressing Enter in it, also when the cashier comes back during the read.
describe('coming back to a cell during the read', () => {
  it.each(cells)('R1 R2 $label: a new value is not sent when the read lands, and is sent once on leaving', async ({ label, typed, change }) => {
    const edit = setup();
    edit.typeIn(label, '1');
    edit.leave(label);
    edit.typeIn(label, typed);
    await edit.land();
    expect(edit.sent()).toEqual([]);
    expect(edit.shown(label)).toBe(typed);
    edit.leave(label);
    expect(edit.sent()).toEqual([change]);
    await edit.answer();
    expect(edit.sent()).toEqual([change]);
  });

  it.each(cells)('R3 R4 $label: the first value is not sent when the read lands, and is sent once on leaving', async ({ label, typed, change }) => {
    const edit = setup();
    edit.typeIn(label, typed);
    edit.leave(label);
    edit.enter(label);
    await edit.land();
    expect(edit.sent()).toEqual([]);
    expect(edit.shown(label)).toBe(typed);
    edit.leave(label);
    expect(edit.sent()).toEqual([change]);
    await edit.answer();
    expect(edit.sent()).toEqual([change]);
  });

  it.each(cells.slice(1))('R3 R4 $label: the first value survives the save of another cell', async ({ label, typed, change }) => {
    const edit = setup();
    edit.typeIn('Regular price', '99');
    edit.leave('Regular price');
    edit.typeIn(label, typed);
    edit.leave(label);
    edit.enter(label);
    await edit.land();
    expect(edit.sent()).toEqual([priceChange]);
    await edit.answer();
    expect(edit.sent()).toEqual([priceChange]);
    expect(edit.shown(label)).toBe(typed);
    edit.leave(label);
    expect(edit.sent()).toEqual([priceChange, change]);
  });

  it.each(cells)('R5 $label: a new value that is left again is sent once when the read lands', async ({ label, typed, change }) => {
    const edit = setup();
    edit.typeIn(label, '1');
    edit.leave(label);
    edit.typeIn(label, typed);
    edit.leave(label);
    expect(edit.sent()).toEqual([]);
    await edit.land();
    expect(edit.sent()).toEqual([change]);
    await edit.answer();
    expect(edit.sent()).toEqual([change]);
  });

  it.each(cells)('R6 $label: a value typed after Enter is not sent when the read lands, and is sent once on leaving', async ({ label, typed, change }) => {
    const edit = setup();
    edit.typeIn(label, '1');
    edit.submit(label);
    type(edit.box(label), typed);
    await edit.land();
    expect(edit.sent()).toEqual([]);
    expect(edit.shown(label)).toBe(typed);
    edit.leave(label);
    expect(edit.sent()).toEqual([change]);
    await edit.answer();
    expect(edit.sent()).toEqual([change]);
  });

  it.each(cells)('R7 $label: a value confirmed with Enter is sent once when the read lands', async ({ label, typed, change }) => {
    const edit = setup();
    edit.typeIn(label, typed);
    edit.submit(label);
    expect(edit.sent()).toEqual([]);
    await edit.land();
    expect(edit.sent()).toEqual([change]);
    await edit.answer();
    expect(edit.sent()).toEqual([change]);
  });
});
