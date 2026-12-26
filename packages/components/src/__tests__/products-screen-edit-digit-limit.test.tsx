import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ConnectorProvider, minorUnitDigits, MoneyFormatProvider, type Cashier, type MoneyFormat, type ProductEdit, type ProductEditChange, type ProductEditResult, type ProductEditSnapshot, type SyncContext } from '@tallyui/core';
import { medusaConnector, medusaProductTraits } from '@tallyui/connector-medusa';
import { useProductEdit, type ProductEditCell, type ProductEditController } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { ProductEditSheet } from '../product/product-edit-sheet';
import { ProductTable } from '../product/product-table';
import { useProductsScreenColumns } from '../product/products-screen-columns';

vi.mock('../product/keypad-cells', () => ({ KEYPAD_CELLS: false }));

vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));

// A barcode scanner in keyboard mode types its digits and then Enter into the focused cell.
afterEach(cleanup);

const ISBN = '9780201379624';
const TOO_LARGE = 'That number is too large. Nothing was changed.';
const doc = { id: 'tracked', title: 'Tracked', status: 'published', variants: [{ id: 'grey', title: 'Grey', sku: 'GREY',
  prices: [{ amount: 20, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 52 }] };
const target = { productId: doc.id };
const targetOf = () => target;
const money = (amount: number, currency = 'EUR') => ({ amount, currency, taxInclusive: false });
const stocked = (quantity: number | null): ProductEditSnapshot => ({ stockOnHand: { quantity } });
const regular = (amount: number, currency?: string): ProductEditSnapshot => ({ basePrice: money(amount, currency) });
/** 12,000,000.00: ten times this is above the limit every price has. */
const LARGE = 1_200_000_000;

type Field = 'basePrice' | 'salePrice' | 'stockOnHand';
const input = (field: Field) => screen.getByTestId<HTMLInputElement>(`product-edit-${field}`);
const cellOf = (field: Field) => within(input(field).closest<HTMLElement>('[role="cell"]')!);
const type = (field: Field, value: string) => fireEvent.change(input(field), { target: { value } });
const leaveBy = { Enter: (field: Field) => fireEvent.keyDown(input(field), { key: 'Enter' }), blur: (field: Field) => fireEvent.blur(input(field)) };
type Leave = keyof typeof leaveBy;

function expectRefused(field: Field, typed: string) {
  expect(cellOf(field).getByTestId('product-edit-error').textContent).toBe(TOO_LARGE);
  expect(input(field).value).toBe(typed);
}

function Table({ edit }: { edit?: ProductEditController }) {
  return <ProductTable items={[doc]} columns={useProductsScreenColumns({ edit })} />;
}

/** The table over a fake controller, whose `commit` takes whatever a cell sends. */
function open(snapshot: ProductEditSnapshot | null, format?: MoneyFormat) {
  let cell: ProductEditCell = { phase: snapshot ? 'open' : 'reading', snapshot, notice: null };
  const commit = vi.fn<ProductEditController['commit']>();
  const edit: ProductEditController = { targetOf, stateOf: () => cell, open: vi.fn(), commit, dismiss: vi.fn() };
  const tree = () => <ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}>
    <MoneyFormatProvider format={format}><Table edit={{ ...edit }} /></MoneyFormatProvider>
  </ConnectorProvider>;
  const { rerender } = render(tree());
  return { commit, answerRead(next: ProductEditSnapshot) { cell = { phase: 'open', snapshot: next, notice: null }; rerender(tree()); } };
}

/** The table over the real controller and a store that answers a read at once and a save when told to. */
async function openStore(store: ProductEditSnapshot) {
  const context: SyncContext = { connectorId: 'fake', baseUrl: 'https://store.test', headers: {} };
  const cashier: Cashier = { id: '1', name: 'Ana', permissions: ['editProducts'] };
  const answers: ((result: ProductEditResult) => void)[] = [];
  const update = vi.fn((_context: SyncContext, _target: unknown, _change: ProductEditChange) =>
    new Promise<ProductEditResult>((resolve) => { answers.push(resolve); }));
  const productEdit: ProductEdit = { read: async () => ({ ...store }), update };
  function Screen() {
    return <Table edit={useProductEdit({ productEdit, context, cashier, targetOf }) ?? undefined} />;
  }
  render(<ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}><Screen /></ConnectorProvider>);
  return {
    writes: () => update.mock.calls.map(([, , { field, to }]) => [field, to]),
    enter: (field: Field) => act(async () => { fireEvent.focus(input(field)); }),
    leave: (field: Field, how: Leave) => act(async () => { leaveBy[how](field); }),
    answer: (snapshot: ProductEditSnapshot) => act(async () => { answers.shift()!({ status: 'saved', snapshot }); }),
  };
}

interface Row { row: string; field: Field; stored: ProductEditSnapshot; typed: string; how?: Leave; format?: MoneyFormat }
const euro: MoneyFormat = { decimalSeparator: ',', thousandSeparator: '.' };

describe('a number typed into a product cell that is too large to be meant', () => {
  it.each<Row>([
    { row: 'C1', field: 'stockOnHand', stored: stocked(52), typed: ISBN },
    { row: 'C2', field: 'stockOnHand', stored: stocked(52), typed: ISBN, how: 'blur' },
    { row: 'C3', field: 'stockOnHand', stored: stocked(52), typed: '036000291452' },
    { row: 'C4', field: 'stockOnHand', stored: stocked(52), typed: `52${ISBN}` },
    { row: 'C5', field: 'stockOnHand', stored: stocked(52), typed: '10000000' },
    { row: 'C6', field: 'stockOnHand', stored: stocked(52), typed: '-10000000' },
    { row: 'C7', field: 'stockOnHand', stored: stocked(52), typed: '9'.repeat(400) },
    { row: 'C9', field: 'basePrice', stored: regular(1750), typed: ISBN },
    { row: 'C9 blur', field: 'basePrice', stored: regular(1750), typed: ISBN, how: 'blur' },
    { row: 'C10', field: 'basePrice', stored: regular(1750), typed: '10000000' },
    { row: 'C11', field: 'basePrice', stored: regular(LARGE, 'USD'), typed: '120000001' },
    { row: 'C12', field: 'salePrice', stored: { ...regular(LARGE, 'USD'), salePrice: { ...money(0, 'USD'), amount: null } }, typed: ISBN },
    { row: 'C13', field: 'salePrice', stored: { ...regular(1750), salePrice: money(1500) }, typed: ISBN },
    { row: 'C19', field: 'basePrice', stored: regular(1750), typed: '9.780.201.379.624', format: euro },
    // A scan behind the old number passes the largest safe integer, so only the format can read these digits.
    { row: 'C19 longer', field: 'basePrice', stored: regular(1750), typed: '529.780.201.379.624', format: euro },
  ])('$row $field: $typed is refused whole', ({ field, stored, typed, how = 'Enter', format }) => {
    const { commit } = open(stored, format);
    type(field, typed);
    leaveBy[how](field);
    expectRefused(field, typed);
    expect(commit).not.toHaveBeenCalled();
  });

  it.each<Row & { to: number | null }>([
    { row: 'C5', field: 'stockOnHand', stored: stocked(52), typed: '9999999', to: 9_999_999 },
    { row: 'C6', field: 'stockOnHand', stored: stocked(52), typed: '-9999999', to: -9_999_999 },
    { row: 'C10', field: 'basePrice', stored: regular(1750), typed: '9999999.99', to: 999_999_999 },
    { row: 'C11', field: 'basePrice', stored: regular(LARGE, 'USD'), typed: '120000000', to: 12_000_000_000 },
    { row: 'C12', field: 'salePrice', stored: { ...regular(LARGE, 'USD'), salePrice: { ...money(0, 'USD'), amount: null } }, typed: '11000000', to: 1_100_000_000 },
    { row: 'C14', field: 'salePrice', stored: { ...regular(1750), salePrice: money(1500) }, typed: '', to: null },
  ])('$row $field: "$typed" is written', ({ field, stored, typed, to }) => {
    expect(minorUnitDigits('USD')).toBe(2);
    const { commit } = open(stored);
    type(field, typed);
    leaveBy.Enter(field);
    expect(commit).toHaveBeenCalledExactlyOnceWith(target, field, to);
    expect(cellOf(field).queryByTestId('product-edit-error')).toBeNull();
  });

  it.each<Omit<Row, 'typed'>>([
    { row: 'C1', field: 'stockOnHand', stored: stocked(52) },
    { row: 'C9', field: 'basePrice', stored: regular(1750) },
  ])('$row $field: the connector is never asked to write a scan', async ({ field, stored }) => {
    const store = await openStore(stored);
    await store.enter(field);
    type(field, ISBN);
    await store.leave(field, 'Enter');
    await store.leave(field, 'blur');
    expectRefused(field, ISBN);
    expect(store.writes()).toEqual([]);
  });

  it.each<Omit<Row, 'typed'> & { shown: string }>([
    { row: 'C8', field: 'stockOnHand', stored: stocked(10_000_000), shown: '10000000' },
    { row: 'C8 below zero', field: 'stockOnHand', stored: stocked(-10_000_000), shown: '-10000000' },
    { row: 'C15', field: 'basePrice', stored: regular(LARGE), shown: '12000000.00' },
    { row: 'C15 sale', field: 'salePrice', stored: { salePrice: money(LARGE) }, shown: '12000000.00' },
  ])('$row $field: a stored value over the limit, left as it is, sends nothing and shows no message', async ({ field, stored, shown }) => {
    const store = await openStore(stored);
    await store.enter(field);
    expect(input(field).value).toBe(shown);
    await store.leave(field, 'Enter');
    expect(store.writes()).toEqual([]);
    expect(cellOf(field).queryByTestId('product-edit-error')).toBeNull();
  });

  it.each([
    { row: 1, stored: 12_000_000, typed: '11999990', outcome: 'sent', writes: [['stockOnHand', 11_999_990]] },
    { row: 2, stored: 12_000_000, typed: '12000000', outcome: 'nothing to send', writes: [] },
    { row: 7, stored: -12_000_000, typed: '-11999990', outcome: 'sent', writes: [['stockOnHand', -11_999_990]] },
  ])('L$row: with $stored in stock, $typed is $outcome, without a message', async ({ stored, typed, writes }) => {
    const store = await openStore(stocked(stored));
    await store.enter('stockOnHand');
    type('stockOnHand', '1');
    type('stockOnHand', typed);
    await store.leave('stockOnHand', 'Enter');
    expect(store.writes()).toEqual(writes);
    expect(cellOf('stockOnHand').queryByTestId('product-edit-error')).toBeNull();
  });

  it.each([
    { row: 3, stored: 12_000_000, typed: '12000001' },
    { row: 4, stored: 12_000_000, typed: ISBN },
    { row: 8, stored: null, typed: '10000000' },
  ])('L$row: with $stored in stock, $typed is refused', async ({ stored, typed }) => {
    const store = await openStore(stocked(stored));
    await store.enter('stockOnHand');
    type('stockOnHand', typed);
    await store.leave('stockOnHand', 'Enter');
    expectRefused('stockOnHand', typed);
    expect(store.writes()).toEqual([]);
  });

  it('a price in JPY, which has no decimals: 8 digits are written, a 13-digit scan is refused', () => {
    const { commit } = open(regular(1750, 'JPY'));
    type('basePrice', ISBN);
    leaveBy.Enter('basePrice');
    expectRefused('basePrice', ISBN);
    expect(commit).not.toHaveBeenCalled();
    type('basePrice', '40170725');
    leaveBy.Enter('basePrice');
    expect(commit).toHaveBeenCalledExactlyOnceWith(target, 'basePrice', 40_170_725);
  });

  it.each([
    { field: 'stockOnHand', stored: stocked(52), to: 5 },
    { field: 'basePrice', stored: regular(1750), to: 500 },
  ] as const)('C16 $field: a number typed after a refusal clears the message and is written once', ({ field, stored, to }) => {
    const { commit } = open(stored);
    type(field, ISBN);
    leaveBy.Enter(field);
    expectRefused(field, ISBN);
    type(field, '5');
    expect(cellOf(field).queryByTestId('product-edit-error')).toBeNull();
    leaveBy.Enter(field);
    expect(commit).toHaveBeenCalledExactlyOnceWith(target, field, to);
  });

  it.each([
    { field: 'stockOnHand', stored: stocked(52) },
    { field: 'basePrice', stored: regular(1750) },
  ] as const)('C17 $field: a scan during the read is refused once the read opens', ({ field, stored }) => {
    const { commit, answerRead } = open(null);
    fireEvent.focus(input(field));
    type(field, ISBN);
    leaveBy.Enter(field);
    expect(cellOf(field).queryByTestId('product-edit-error')).toBeNull();
    answerRead(stored);
    expectRefused(field, ISBN);
    expect(commit).not.toHaveBeenCalled();
  });

  it('C17 stock: the limit is that of the last read, not of a larger count read before', () => {
    const { commit, answerRead } = open(stocked(12_000_000));
    answerRead(stocked(52));
    type('stockOnHand', '11999990');
    leaveBy.Enter('stockOnHand');
    expectRefused('stockOnHand', '11999990');
    expect(commit).not.toHaveBeenCalled();
  });

  describe.each([
    { field: 'stockOnHand', shown: '52', saving: 'basePrice', typed: '99', to: 9900, answer: { ...regular(9900), ...stocked(52) } },
    { field: 'basePrice', shown: '17.50', saving: 'stockOnHand', typed: '7', to: 7, answer: { ...regular(1750), ...stocked(7) } },
  ] as const)('C18 $field', ({ field, shown, saving, typed, to, answer }) => {
    async function scanWhileSaving() {
      const store = await openStore({ ...regular(1750), ...stocked(52) });
      await store.enter(saving);
      type(saving, typed);
      await store.leave(saving, 'blur');
      await store.enter(field);
      type(field, ISBN);
      await store.leave(field, 'Enter');
      expectRefused(field, ISBN);
      return store;
    }

    it(`a scan is refused while ${saving} is saving`, async () => {
      const store = await scanWhileSaving();
      await store.answer(answer);
      expectRefused(field, ISBN);
      expect(store.writes()).toEqual([[saving, to]]);
    });

    // react-native-web blurs a single-line input after Enter.
    it(`after the blur that follows Enter, the answer to the ${saving} save puts the stored value back and clears the message`, async () => {
      const store = await scanWhileSaving();
      await store.leave(field, 'blur');
      expectRefused(field, ISBN);
      await store.answer(answer);
      expect(input(field).value).toBe(shown);
      expect(cellOf(field).queryByTestId('product-edit-error')).toBeNull();
      expect(store.writes()).toEqual([[saving, to]]);
    });
  });

  it.each([
    { field: 'stockOnHand', row: 'stock' },
    { field: 'basePrice', row: 'basePrice' },
  ] as const)('C20 $field: the edit sheet refuses a scan and shows the message in its row', async ({ field, row }) => {
    const commit = vi.fn<ProductEditController['commit']>();
    const cell: ProductEditCell = { phase: 'open', snapshot: { ...regular(1750), ...stocked(52) }, notice: null };
    const edit: ProductEditController = { targetOf, stateOf: () => cell, open: vi.fn(), commit, dismiss: vi.fn() };
    await act(async () => { render(<ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}>
      <ProductEditSheet doc={doc} edit={edit} traits={medusaProductTraits} open onOpenChange={vi.fn()} />
      <PortalHost />
    </ConnectorProvider>); });
    type(field, ISBN);
    leaveBy.Enter(field);
    expect(within(screen.getByTestId(`product-edit-sheet-row-${row}`)).getByTestId('product-edit-error').textContent).toBe(TOO_LARGE);
    expect(input(field).value).toBe(ISBN);
    expect(commit).not.toHaveBeenCalled();
  });
});
