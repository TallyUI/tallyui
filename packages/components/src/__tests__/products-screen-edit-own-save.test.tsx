import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConnectorProvider, type Cashier, type ProductEdit, type ProductEditSnapshot, type SyncContext } from '@tallyui/core';
import { medusaConnector } from '@tallyui/connector-medusa';
import { useProductEdit } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { ProductTable } from '../product/product-table';
import { useProductsScreenColumns } from '../product/products-screen-columns';

vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));
afterEach(cleanup);

const target = { productId: 'tracked' };
const context: SyncContext = { connectorId: 'fake', baseUrl: 'https://store.test', headers: {} };
const cashier: Cashier = { id: '1', name: 'Ana', permissions: ['editProducts'] };
const targetOf = () => target;
const basis = { currency: 'EUR', taxInclusive: false };
const id = (testID: string) => screen.getByTestId(testID);

type Value = number | string | null;
type Entry = [keys: string, value: Value, shown: string];
/** `table` = what the table shows, `own` = what the cashier sends first, `another` = what they send
 * next, `moved` = what another till made of it. */
interface Kind { field: string; of: (value: never) => ProductEditSnapshot; variant?: object; table: Entry; own: Entry; another: Entry; moved: Entry }
const stock: Kind = { field: 'stockOnHand', of: (quantity: number) => ({ stockOnHand: { quantity } }),
  table: ['52', 52, '52'], own: ['40', 40, '40'], another: ['30', 30, '30'], moved: ['39', 39, '39'] };
const regular: Kind = { field: 'basePrice', of: (amount: number) => ({ basePrice: { amount, ...basis } }),
  table: ['20', 2000, '€20.00'], own: ['2', 200, '€2.00'], another: ['3', 300, '€3.00'], moved: ['1.9', 190, '€1.90'] };
const sale: Kind = { field: 'salePrice', of: (amount: number | null) => ({ salePrice: { amount, ...basis } }),
  variant: { calculated_price: { calculated_amount: 15, original_amount: 20, currency_code: 'eur', calculated_price: { price_list_type: 'sale' } } },
  table: ['15', 1500, '€15.00'], own: ['5', 500, '€5.00'], another: ['6', 600, '€6.00'], moved: ['4.5', 450, '€4.50'] };
const noSale: Kind = { ...sale, variant: undefined, table: ['5<', null, '—'] };
// The cashier removed the sale price: `null` is their own value.
const removed: Kind = { ...sale, own: ['<<<<<', null, '—'] };
// 1.50 saved by mistake for 15.00, then a price the store refuses.
const mistake: Kind = { ...sale, own: ['1.5', 150, '€1.50'], another: ['25', 2500, '€25.00'] };
const name: Kind = { field: 'name', of: (value: string) => ({ name: { value } }),
  table: ['Tracked', 'Tracked', 'Tracked'], own: ['Mug', 'Mug', 'Mug'], another: ['Pot', 'Pot', 'Pot'], moved: ['Cup', 'Cup', 'Cup'] };

/** The real controller over a store that answers when the test says so, and a table that shows what the test says. */
function setup({ field, of, variant, table }: Kind) {
  const testID = `product-edit-${field}`;
  let quantity = 52, who = cashier;
  let read: { resolve: (snapshot: ProductEditSnapshot) => void; reject: (error: Error) => void };
  let update: { resolve: (result: Awaited<ReturnType<ProductEdit['update']>>) => void; reject: (error: Error) => void };
  const productEdit = {
    read: () => new Promise<ProductEditSnapshot>((resolve, reject) => { read = { resolve, reject }; }),
    update: vi.fn<ProductEdit['update']>(() => new Promise((resolve, reject) => { update = { resolve, reject }; })),
  };
  function Table() {
    const edit = useProductEdit({ productEdit, context, cashier: who, targetOf }) ?? undefined;
    const doc = { id: 'tracked', title: 'Tracked', status: 'published', variants: [{ id: 'grey', title: 'Grey', sku: 'GREY',
      prices: [{ amount: 20, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: quantity, ...variant }] };
    return <ProductTable items={[doc]} columns={useProductsScreenColumns({ edit, nameEdit: edit })} />;
  }
  const tree = () => <ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}><Table /><PortalHost /></ConnectorProvider>;
  const { rerender } = render(tree());
  const cell = {
    pull: (next: number) => { quantity = next; rerender(tree()); },
    changeCashier: () => { who = { ...cashier, id: '2', name: 'Ben' }; rerender(tree()); },
    /** Opens the cell, types while it reads and leaves. */
    type(keys: string) {
      fireEvent.click(id(testID));
      if (field === 'name') {
        const box = screen.getByRole('textbox', { name: 'Name' });
        for (const value of [keys + 's', keys]) fireEvent.change(box, { target: { value } });
        fireEvent.blur(box);
      } else {
        for (const key of keys) fireEvent.keyDown(document, { key: key === '<' ? 'Backspace' : key });
        fireEvent.click(id(testID + '-done'));
      }
    },
    land: (store: Value) => act(async () => read.resolve(of(store as never))),
    failRead: () => act(async () => read.reject(new Error('lost'))),
    async visit(keys: string, store: Value) { cell.type(keys); await cell.land(store); },
    answer: (outcome: string, value: Value) => act(async () => {
      if (outcome === 'unconfirmed') update.reject(new Error('lost'));
      else update.resolve(outcome === 'refused' ? { status: 'refused', code: 'invalid' } : { status: outcome === 'conflict' ? outcome : 'saved', snapshot: of(value as never) });
    }),
    sent: () => productEdit.update.mock.calls.map(([, , change]) => [change.from, change.to]),
    shown: () => id(testID).textContent,
  };
  return { ...cell, async sendOwn([keys, value]: Entry, outcome: string) { await cell.visit(keys, table[1]); await cell.answer(outcome, value); } };
}

/** `store` and `typed` name an entry of the kind; `sent` tells whether the typed value goes out. */
const rows = [
  ['U1', 'saved', 'own', 'table', true],
  ['U2', 'saved', 'moved', 'table', false],
  ['U3', 'saved', 'moved', 'own', false],
  ['U5', 'unconfirmed', 'own', 'table', true],
  ['U6', 'unconfirmed', 'table', 'own', true],
  ['U7', 'unconfirmed', 'moved', 'table', false],
  ['U8', 'refused', 'moved', 'table', false],
] as const;
const kinds = Object.entries({ stock, 'regular price': regular, 'sale price': sale, 'sale price, none in the table': noSale, 'sale price, removed': removed, name });
const cases = kinds.flatMap(([label, kind]) => rows.map(([row, outcome, store, typed, sent]) => ({ row, label, kind, outcome, store, typed, sent })));

it.each(cases)('$row $label: own $outcome, store holds $store, $typed typed', async ({ kind, outcome, store, typed, sent }) => {
  const { sendOwn, visit, answer, sent: all, shown } = setup(kind);
  await sendOwn(kind.own, outcome);
  await visit(kind[typed][0], kind[store][1]);
  const first = [kind.table[1], kind.own[1]];
  expect(all()).toEqual(sent ? [first, [kind[store][1], kind[typed][1]]] : [first]);
  if (sent) await answer('saved', kind[typed][1]);
  expect(shown()).toBe(kind[sent ? typed : store][2]);
});

/** `second` is what became of another value sent over the own one. The table's value is typed at the end. */
const laterRows = [
  ['V1', 'saved', 'refused', 'own', true],
  ['V2', 'saved', 'unconfirmed', 'own', true],
  ['V3', 'saved', 'unconfirmed', 'another', true],
  ['V4', 'saved', 'saved', 'own', false],
  ['V5', 'refused', undefined, 'own', false],
  ['V6', 'conflict', undefined, 'own', false],
] as const;
const later = [...kinds, ['sale price, 1.50 by mistake', mistake] as const].flatMap(([label, kind]) =>
  laterRows.map(([row, outcome, second, store, sent]) => ({ row, label, kind, outcome, second, store, sent })));

it.each(later)('$row $label: own $outcome, another $second, store holds $store, table typed', async ({ kind, outcome, second, store, sent }) => {
  const { sendOwn, visit, answer, sent: all, shown } = setup(kind);
  const { table, own, another, moved } = kind;
  await sendOwn(outcome === 'conflict' ? [own[0], moved[1], moved[2]] : own, outcome);
  if (second) {
    await visit(another[0], own[1]);
    await answer(second, another[1]);
  }
  await visit(table[0], kind[store][1]);
  const before = [[table[1], own[1]], ...second ? [[own[1], another[1]]] : []];
  expect(all()).toEqual(sent ? [...before, [kind[store][1], table[1]]] : before);
  if (sent) await answer('saved', table[1]);
  expect(shown()).toBe(kind[sent ? 'table' : store][2]);
});

it('V7 the table is pulled to the own count while another is being saved', async () => {
  const { sendOwn, visit, pull, answer, sent, shown } = setup(stock);
  await sendOwn(stock.own, 'saved');
  await visit('30', 40);
  pull(40);
  await answer('saved', 30);
  await visit('40', 30);
  expect(sent()).toEqual([[52, 40], [40, 30], [30, 40]]);
  await answer('saved', 40);
  expect(shown()).toBe('40');
});

it('V8 the table is pulled to an unconfirmed own count during the read', async () => {
  const { sendOwn, type, land, pull, answer, sent, shown } = setup(stock);
  await sendOwn(stock.own, 'unconfirmed');
  type('52');
  pull(40);
  await land(40);
  expect(sent()).toEqual([[52, 40], [40, 52]]);
  await answer('saved', 52);
  expect(shown()).toBe('52');
});

it('V9 the count an earlier visit read is typed back', async () => {
  const { visit, sent, shown } = setup(stock);
  await visit('', 51);
  await visit('51', 50);
  expect(sent()).toEqual([]);
  expect(shown()).toBe('50');
});

it('V10 the own count is forgotten when the cashier changes', async () => {
  const { sendOwn, visit, changeCashier, sent, shown } = setup(stock);
  await sendOwn(stock.own, 'saved');
  changeCashier();
  await visit('52', 40);
  expect(sent()).toEqual([[52, 40]]);
  expect(shown()).toBe('40');
});

it('V11 the own count is still known after a failed read', async () => {
  const { sendOwn, type, failRead, visit, answer, sent, shown } = setup(stock);
  await sendOwn(stock.own, 'saved');
  type('52');
  await failRead();
  await visit('52', 40);
  expect(sent()).toEqual([[52, 40], [40, 52]]);
  await answer('saved', 52);
  expect(shown()).toBe('52');
});

it.each([['stock', stock, '<<', 51], ['name', name, '', 'Cup']] as const)('an emptied %s on a first visit is not typed back', async (_, kind, keys, store) => {
  const { visit, sent } = setup(kind);
  await visit(keys, store);
  expect(sent()).toEqual([]);
  expect(id('product-edit-error')).toBeTruthy();
});

it('U4 another count over the own one is sent', async () => {
  const { sendOwn, visit, sent } = setup(stock);
  await sendOwn(stock.own, 'saved');
  await visit('30', 40);
  expect(sent()).toEqual([[52, 40], [40, 30]]);
});

it('U9 the table was pulled since, and its new count is typed back', async () => {
  const { sendOwn, visit, pull, sent, shown } = setup(stock);
  await sendOwn(stock.own, 'saved');
  pull(39);
  await visit('39', 38);
  expect(sent()).toEqual([[52, 40]]);
  expect(shown()).toBe('38');
});

it('U9 the own count stays forgotten when the table comes back to its old count', async () => {
  const { sendOwn, visit, pull, sent } = setup(stock);
  await sendOwn(stock.own, 'unconfirmed');
  pull(39);
  pull(52);
  await visit('52', 40);
  expect(sent()).toEqual([[52, 40]]);
});

it('U10 a visit that read 39 and changed nothing ends the own count at rest', async () => {
  const { sendOwn, visit, sent, shown } = setup(stock);
  await sendOwn(stock.own, 'saved');
  await visit('', 39);
  await visit('52', 39);
  expect(sent()).toEqual([[52, 40]]);
  expect(shown()).toBe('39');
});

it('U11 without an own count the table count is typed back', async () => {
  const { visit, sent, shown } = setup(stock);
  await visit('52', 51);
  expect(sent()).toEqual([]);
  expect(shown()).toBe('51');
});
