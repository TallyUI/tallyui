import { Activity, useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ConnectorProvider, type Cashier, type ProductEdit, type ProductEditResult, type ProductEditSnapshot, type ProductEditTarget, type SyncContext } from '@tallyui/core';
import { medusaConnector, medusaProductTraits } from '@tallyui/connector-medusa';
import { useProductEdit } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { ProductEditSheet } from '../product/product-edit-sheet';

vi.mock('../product/keypad-cells', () => ({ KEYPAD_CELLS: false }));

vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));

afterEach(cleanup);

const ID = 'product-edit-sheet';
const docOf = (id: string) => ({ id, title: 'Mug', status: 'published', variants: [{ id: 'grey', title: 'Grey', sku: 'GREY',
  prices: [{ amount: 20, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 52 }] });
const mug = docOf('mug'), bowl = docOf('bowl');
const targets: Record<string, ProductEditTarget> = { mug: { productId: 'mug' }, bowl: { productId: 'bowl' } };
const targetOf = (doc: unknown) => targets[(doc as { id: string }).id];
const cashier: Cashier = { id: '1', name: 'Ana', permissions: ['editProducts'] };
const contextOf = (region: string, headers = {}): SyncContext =>
  ({ connectorId: 'fake', baseUrl: 'https://store.test', headers, pricingContext: { region } });
/** What the store answers in a region; the name says which. */
const snapshotOf = (region: string): ProductEditSnapshot => ({
  name: { value: `Mug ${region}` }, sku: { value: 'GREY' }, basePrice: { amount: 1750, currency: 'EUR', taxInclusive: false },
  stockOnHand: { quantity: 52 }, categories: { label: 'Categories', ids: ['c1'], options: [{ id: 'c1', name: 'Cups' }, { id: 'c2', name: 'Plates' }] },
  status: { value: 'publish', options: [{ value: 'publish', label: 'Published', leavesTill: false }, { value: 'draft', label: 'Draft', leavesTill: true }] },
  meta: { values: { size: 'Large' }, locked: [], lockedPrefixes: [] },
});

const byId = (part: string) => screen.getByTestId<HTMLInputElement>(`${ID}-${part}`);
const queryId = (part: string) => screen.queryByTestId<HTMLInputElement>(`${ID}-${part}`);
const type = (part: string, value: string) => fireEvent.change(byId(part), { target: { value } });
const press = (part: string) => act(async () => { fireEvent.click(byId(part)); });
const disabled = (part: string) => byId(part).getAttribute('aria-disabled') === 'true';

/** The real controller and sheet; reads and saves are answered by hand. `opens` counts the calls of `edit.open`. */
async function setup() {
  const opens: string[] = [];
  const reads: { region: unknown; land: () => Promise<void>; fail: () => Promise<void> }[] = [];
  const saves: { land: () => Promise<void>; fail: () => Promise<void> }[] = [];
  const productEdit: ProductEdit = {
    read: (context) => new Promise((resolve, reject) => {
      const region = (context.pricingContext as { region: string }).region;
      reads.push({ region, land: () => act(async () => resolve(snapshotOf(region))), fail: () => act(async () => reject(new Error('Offline'))) });
    }),
    update: (context) => new Promise<ProductEditResult>((resolve, reject) => {
      const { region } = context.pricingContext as { region: string };
      saves.push({ land: () => act(async () => resolve({ status: 'saved', snapshot: { ...snapshotOf(region), name: { value: 'Late' } } })),
        fail: () => act(async () => reject(new Error('Offline'))) });
    }),
  };
  let setContext!: (context: SyncContext) => void;
  function Host({ open, doc }: { open: boolean; doc: unknown }) {
    const [context, set] = useState(() => contextOf('a'));
    setContext = set;
    const edit = useProductEdit({ productEdit, context, cashier, targetOf })!;
    const counted = { ...edit, open: (...args: Parameters<typeof edit.open>) => { opens.push(args[0].productId); edit.open(...args); } };
    return <ProductEditSheet doc={doc} edit={counted} traits={medusaProductTraits} open={open} onOpenChange={() => {}} />;
  }
  const tree = ({ open = true, doc = mug, hidden = false }: { open?: boolean; doc?: unknown; hidden?: boolean }) =>
    <ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}>
      <Activity mode={hidden ? 'hidden' : 'visible'}><Host open={open} doc={doc} /></Activity>
      <PortalHost />
    </ConnectorProvider>;
  const { rerender } = render(tree({}));
  return {
    opens, reads, saves,
    show: (props: Parameters<typeof tree>[0]) => act(async () => rerender(tree(props))),
    session: (region: string, headers = {}) => act(async () => setContext(contextOf(region, headers))),
  };
}
async function setupRead() {
  const world = await setup();
  await world.reads[0].land();
  expect(byId('input-name').value).toBe('Mug a');
  return world;
}

it('S1 reads again by itself when the session changes, and the name is editable again', async () => {
  const { opens, reads, session } = await setupRead();
  await session('b');
  expect(opens).toHaveLength(2);
  expect(reads.map(({ region }) => region)).toEqual(['a', 'b']);
  expect(queryId('input-name')).toBeNull();
  await reads[1].land();
  expect(byId('input-name').value).toBe('Mug b');
  expect(reads).toHaveLength(2);
});

it('S2 drops the text typed in the old session from every row', async () => {
  const { reads, session } = await setupRead();
  type('input-name', 'Cup');
  type('input-sku', 'RED');
  type('meta-size-value', 'Small');
  type('meta-add-key', 'origin');
  type('meta-add-value', 'Kenya');
  await press('category-c2');
  fireEvent.click(byId('status-select'));
  fireEvent.click(byId('status-select-draft'));
  const cell = (field: string) => screen.getByTestId<HTMLInputElement>(`product-edit-${field}`);
  fireEvent.change(cell('basePrice'), { target: { value: '1' } });
  act(() => cell('stockOnHand').focus());
  fireEvent.change(cell('stockOnHand'), { target: { value: '1' } });
  await session('b');
  // The cashier's next key must not land on the store's count during the new read.
  expect(document.activeElement).not.toBe(cell('stockOnHand'));
  await reads.at(-1)!.land();
  expect(byId('input-name').value).toBe('Mug b');
  expect(byId('input-sku').value).toBe('GREY');
  expect(byId('meta-size-value').value).toBe('Large');
  expect([byId('meta-add-key').value, byId('meta-add-value').value]).toEqual(['', '']);
  expect(byId('category-c2').getAttribute('aria-checked')).toBe('false');
  expect(byId('status-select').textContent).toContain('Published');
  expect([cell('basePrice').value, cell('stockOnHand').value]).toEqual(['17.50', '52']);
  for (const save of ['save-name', 'save-sku', 'save-categories', 'save-status', 'meta-size-save']) expect(disabled(save)).toBe(true);
});

it('S2b clears a row error and does not ask the status question again after the new read', async () => {
  const { reads, session } = await setupRead();
  type('input-name', ' ');
  await press('save-name');
  expect(queryId('name-error')).not.toBeNull();
  await press('meta-add');
  expect(queryId('meta-add-error')).not.toBeNull();
  fireEvent.click(byId('status-select'));
  fireEvent.click(byId('status-select-draft'));
  await press('save-status');
  expect(queryId('status-confirm')).not.toBeNull();
  await session('b');
  await reads.at(-1)!.land();
  expect(byId('input-name').value).toBe('Mug b');
  for (const part of ['name-error', 'meta-add-error', 'status-confirm']) expect(queryId(part)).toBeNull();
});

it('S3 reads once more when the session changes during the first read, and ignores the old answer', async () => {
  const { opens, reads, session } = await setup();
  await session('b');
  expect(opens).toHaveLength(2);
  expect(reads).toHaveLength(2);
  await reads[0].land();
  expect(queryId('input-name')).toBeNull();
  await reads[1].land();
  expect(byId('input-name').value).toBe('Mug b');
  expect(reads).toHaveLength(2);
});

it('S4 reads once more when the session changes during a save, and ignores the old answer', async () => {
  const { opens, reads, saves, session } = await setupRead();
  type('input-name', 'Cup');
  await press('save-name');
  expect(saves).toHaveLength(1);
  await session('b');
  expect(opens).toHaveLength(2);
  await reads[1].land();
  await saves[0].land();
  expect(byId('input-name').value).toBe('Mug b');
  expect(reads).toHaveLength(2);
});

it('S5 a session change while closed drops the text and reads only on opening', async () => {
  const { opens, reads, session, show } = await setupRead();
  type('input-name', 'Cup');
  await show({ open: false });
  await session('b');
  expect(opens).toHaveLength(1);
  await show({ open: true });
  expect(opens).toHaveLength(2);
  await reads[1].land();
  expect(byId('input-name').value).toBe('Mug b');
  expect(reads).toHaveLength(2);
});

it('S6 a failed read waits for Read again and keeps the text', async () => {
  const { opens, reads, show } = await setupRead();
  type('input-name', 'Cup');
  await show({ open: false });
  await show({ open: true });
  await reads[1].fail();
  expect(queryId('read-notice')).not.toBeNull();
  expect(opens).toHaveLength(2);
  await press('read-again');
  expect(opens).toHaveLength(3);
  await reads[2].land();
  expect(byId('input-name').value).toBe('Cup');
});

it('S6 an unconfirmed save waits for Read again and keeps the text', async () => {
  const { opens, reads, saves } = await setupRead();
  type('input-name', 'Cup');
  await press('save-name');
  await saves[0].fail();
  expect(queryId('read-notice')).not.toBeNull();
  expect(opens).toHaveLength(1);
  await press('read-again');
  expect(opens).toHaveLength(2);
  await reads[1].land();
  expect(byId('input-name').value).toBe('Cup');
});

it('S7 opens once at first and once for another product', async () => {
  const { opens, reads, show } = await setupRead();
  expect(opens).toEqual(['mug']);
  await show({ doc: bowl });
  await reads[1].land();
  expect(opens).toEqual(['mug', 'bowl']);
  expect(reads).toHaveLength(2);
});

it('S8 keeps the text and does not read for a new context with equal pricing', async () => {
  const { opens, reads, session } = await setupRead();
  type('input-name', 'Cup');
  await session('a', { authorization: 'renewed' });
  expect(byId('input-name').value).toBe('Cup');
  expect(opens).toHaveLength(1);
  expect(reads).toHaveLength(1);
});

it('S9 hiding and showing the sheet keeps the text; a session change while hidden drops it with one read', async () => {
  const { opens, reads, session, show } = await setupRead();
  type('input-name', 'Cup');
  await show({ hidden: true });
  await show({ hidden: false });
  // Showing runs the opening effect again: one read, as before this rule.
  expect(opens).toHaveLength(2);
  await reads[1].land();
  expect(byId('input-name').value).toBe('Cup');
  await show({ hidden: true });
  await session('b');
  await show({ hidden: false });
  expect(opens).toHaveLength(3);
  await reads[2].land();
  expect(byId('input-name').value).toBe('Mug b');
});
