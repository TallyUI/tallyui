import { Activity, Suspense } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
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
const never = new Promise<void>(() => {});
const doc = { id: 'tracked', title: 'Tracked', status: 'published', variants: [{ id: 'grey', title: 'Grey', sku: 'GREY',
  barcode: '5012345678900', prices: [{ amount: 20, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 52 }] };
const target = { productId: doc.id };
const targetOf = () => target;
const context: SyncContext = { connectorId: 'fake', baseUrl: 'https://store.test', headers: {} };
const cashier: Cashier = { id: '1', name: 'Ana', permissions: ['editProducts'] };

type Field = 'basePrice' | 'stockOnHand' | 'name' | 'barcode';
const price = { field: 'basePrice', typed: '5', shown: '5.00', to: 500, stored: '17.50', next: '12', nextTo: 1200 } as const;
const stock = { field: 'stockOnHand', typed: '5', shown: '5', to: 5, stored: '52', next: '12', nextTo: 12 } as const;
const name = { field: 'name', typed: 'Cup', shown: 'Cup', to: 'Cup', stored: 'Mug', next: 'Bowl', nextTo: 'Bowl' } as const;
const barcode = { field: 'barcode', typed: '400', shown: '400', to: '400', stored: '5012345678900', next: '777', nextTo: '777' } as const;
const fields = [price, stock, name, barcode];

/** The real controller and table over a store that answers a read at once and a save when told to. */
async function setup(boundary: 'Activity' | 'Suspense' = 'Activity') {
  let store: ProductEditSnapshot = { basePrice: { amount: 1750, ...basis }, stockOnHand: { quantity: 52 },
    name: { value: 'Mug' }, barcode: { value: '5012345678900' } };
  const sent: ProductEditChange[] = [];
  const answers: ((result: ProductEditResult) => void)[] = [];
  const productEdit: ProductEdit = {
    read: async () => ({ ...store }),
    update: (_context, _target, change) => new Promise((resolve) => { sent.push(change); answers.push(resolve); }),
  };
  function Table() {
    const edit = useProductEdit({ productEdit, context, cashier, targetOf }) ?? undefined;
    return <ProductTable items={[doc]} columns={useProductsScreenColumns({ edit, nameEdit: edit, barcode: {} })} />;
  }
  const Gate = ({ hidden }: { hidden: boolean }) => { if (hidden) throw never; return null; };
  const tree = (hidden: boolean) => <ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}>
    {boundary === 'Activity' ? <Activity mode={hidden ? 'hidden' : 'visible'}><Table /></Activity>
      : <Suspense fallback={null}><Table /><Gate hidden={hidden} /></Suspense>}
  </ConnectorProvider>;
  const { rerender } = render(tree(false));
  const cell = (field: Field) => screen.getByTestId<HTMLInputElement>(`product-edit-${field}`);
  const answer = (result?: ProductEditResult) => act(async () => {
    const change = sent[sent.length - answers.length];
    if (!result) {
      const { field, to } = change;
      store = { ...store, ...(field === 'basePrice' ? { basePrice: { amount: to, ...basis } }
        : field === 'stockOnHand' ? { stockOnHand: { quantity: to } } : { [field]: { value: to } }) };
    }
    answers.shift()!(result ?? { status: 'saved', snapshot: { ...store } });
  });
  const world = {
    sent, answer,
    writes: () => sent.map(({ field, to }) => [field, to]),
    shown: (field: Field) => cell(field).tagName === 'BUTTON' ? cell(field).textContent : cell(field).value,
    enter: (field: Field) => act(async () => { fireEvent.click(cell(field)); fireEvent.focus(cell(field)); }),
    leave: (field: Field) => act(async () => { fireEvent.blur(cell(field)); }),
    type: (field: Field, value: string) => fireEvent.change(cell(field), { target: { value } }),
    /** One key at the start of the text, so a price keeps two decimals and could be sent. */
    key: (field: Field, key: string) => fireEvent.change(cell(field), { target: { value: key + cell(field).value } }),
    submit: (field: Field) => act(async () => { fireEvent.keyDown(cell(field), { key: 'Enter' }); }),
    hideAndShow: async () => { await act(async () => rerender(tree(true))); await act(async () => rerender(tree(false))); },
  };
  return world;
}

/** Type a value, leave, come back while its own save runs and type a key. */
async function returnDuringOwnSave({ field, typed, to }: typeof fields[number]) {
  const world = await setup();
  await world.enter(field);
  world.type(field, typed);
  await world.leave(field);
  expect(world.writes()).toEqual([[field, to]]);
  await world.enter(field);
  world.key(field, '1');
  expect(world.shown(field)).toBe(typed);
  return world;
}

/** Price saves; stock is typed, left, and waits behind it. */
async function stockWaits(boundary?: 'Activity' | 'Suspense') {
  const world = await setup(boundary);
  await world.enter('basePrice');
  world.type('basePrice', '99');
  await world.leave('basePrice');
  await world.enter('stockOnHand');
  world.type('stockOnHand', '5');
  await world.leave('stockOnHand');
  expect(world.writes()).toEqual([['basePrice', 9900]]);
  return world;
}

it.each(fields)('T1 a key refused during its own save closes $field: the next key is ignored too', async (row) => {
  const world = await returnDuringOwnSave(row);
  await world.answer();
  expect(world.shown(row.field)).toBe(row.shown);
  world.key(row.field, '2');
  expect(world.shown(row.field)).toBe(row.shown);
  await world.leave(row.field);
  expect(world.writes()).toEqual([[row.field, row.to]]);
});

it.each(fields)('T2 $field takes a whole new value after leaving and coming back', async (row) => {
  const world = await returnDuringOwnSave(row);
  await world.answer();
  world.key(row.field, '2');
  await world.leave(row.field);
  await world.enter(row.field);
  world.type(row.field, row.next);
  await world.leave(row.field);
  expect(world.sent).toHaveLength(2);
  expect(world.sent[1]).toMatchObject({ field: row.field, from: row.to, to: row.nextTo });
});

it('T3 a key refused while the own change waits closes the cell until both saves are done and it is left', async () => {
  const world = await stockWaits();
  await world.enter('stockOnHand');
  world.key('stockOnHand', '1');
  await world.answer();
  await world.answer();
  expect(world.shown('stockOnHand')).toBe('5');
  world.key('stockOnHand', '2');
  expect(world.shown('stockOnHand')).toBe('5');
  await world.leave('stockOnHand');
  expect(world.writes()).toEqual([['basePrice', 9900], ['stockOnHand', 5]]);
});

it.each(['Activity', 'Suspense'] as const)('T4 a key refused after %s dropped the waiting change closes the cell', async (boundary) => {
  const world = await stockWaits(boundary);
  await world.hideAndShow();
  await world.enter('stockOnHand');
  world.key('stockOnHand', '1');
  await world.answer();
  expect(world.shown('stockOnHand')).toBe('52');
  world.key('stockOnHand', '2');
  expect(world.shown('stockOnHand')).toBe('52');
  await world.leave('stockOnHand');
  expect(world.writes()).toEqual([['basePrice', 9900]]);
});

it.each([stock, price])('T5 keys typed on after Enter close $field', async ({ field, typed, to, shown }) => {
  const world = await setup();
  await world.enter(field);
  world.type(field, typed);
  await world.submit(field);
  world.key(field, '1');
  world.key(field, '3');
  expect(world.shown(field)).toBe(typed);
  await world.answer();
  world.key(field, '2');
  expect(world.shown(field)).toBe(shown);
  await world.leave(field);
  expect(world.writes()).toEqual([[field, to]]);
});

it('T6 a count typed key by key across the answer of another save is written whole, once', async () => {
  const world = await setup();
  await world.enter('basePrice');
  world.type('basePrice', '99');
  await world.leave('basePrice');
  await world.enter('stockOnHand');
  world.type('stockOnHand', '1');
  world.type('stockOnHand', '12');
  await world.answer();
  world.type('stockOnHand', '125');
  expect(world.shown('stockOnHand')).toBe('125');
  await world.leave('stockOnHand');
  await world.answer();
  expect(world.writes()).toEqual([['basePrice', 9900], ['stockOnHand', 125]]);
});

it.each(fields)('T7 $field stays open when nothing was typed during its save', async ({ field, typed, to, next, nextTo }) => {
  const world = await setup();
  await world.enter(field);
  world.type(field, typed);
  await world.leave(field);
  await world.enter(field);
  await world.answer();
  world.type(field, next);
  await world.leave(field);
  expect(world.writes()).toEqual([[field, to], [field, nextTo]]);
});

it.each(fields)('T8 a key refused during a save the store refuses closes $field', async (row) => {
  const world = await returnDuringOwnSave(row);
  await world.answer({ status: 'refused', code: 'invalid', message: 'Not today' });
  expect(world.shown(row.field)).toBe(row.stored);
  expect(screen.getByTestId('product-edit-notice').textContent).toContain('Not today');
  world.key(row.field, '2');
  expect(world.shown(row.field)).toBe(row.stored);
  await world.leave(row.field);
  expect(world.writes()).toEqual([[row.field, row.to]]);
});
