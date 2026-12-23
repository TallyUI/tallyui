import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConnectorProvider, type ProductEditTarget } from '@tallyui/core';
import { medusaConnector, medusaProductTraits } from '@tallyui/connector-medusa';
import type { ProductEditCell, ProductEditController } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { ProductEditSheet } from '../product/product-edit-sheet';

afterEach(cleanup);

const mug = { id: 'mug', title: 'Mug', status: 'published', variants: [{ id: 'grey', title: 'Grey', sku: 'MUG',
  prices: [{ amount: 20, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 52 }] };
const bowl = { ...mug, id: 'bowl', title: 'Bowl', variants: [{ ...mug.variants[0], id: 'blue', sku: 'BOWL' }] };
type Doc = typeof mug & { variantId?: string };

function openCell(doc: Doc): ProductEditCell {
  return { phase: 'open', notice: null, snapshot: {
    name: { value: doc.title }, sku: { value: doc.variants[0].sku },
    meta: { values: {}, locked: [], lockedPrefixes: [] },
    status: { value: 'published', options: [
      { value: 'published', label: 'Published', leavesTill: false },
      { value: 'draft', label: 'Draft', leavesTill: true },
    ] },
  } };
}

function renderSheet(initial: Doc = mug) {
  const cells = new Map<string, ProductEditCell>([
    ['mug', openCell(mug)], ['bowl', openCell(bowl)],
    ['mug/grey', { phase: 'open', notice: null, snapshot: { sku: { value: 'GREY' } } }],
    ['mug/blue', { phase: 'open', notice: null, snapshot: { sku: { value: 'BLUE' } } }],
  ]);
  const edit = {
    targetOf(doc: unknown): ProductEditTarget | null {
      const { id, variantId } = doc as Doc;
      if (id === 'none') return null;
      return variantId ? { productId: id, variantId } : { productId: id };
    },
    stateOf: ({ productId, variantId }) => cells.get(variantId ? `${productId}/${variantId}` : productId)!,
    open: vi.fn(), commit: vi.fn(), dismiss: vi.fn(),
  } satisfies ProductEditController;
  const sheet = (doc: Doc) => <ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}>
    <ProductEditSheet doc={doc} edit={edit} traits={medusaProductTraits} open onOpenChange={vi.fn()} />
    <PortalHost />
  </ConnectorProvider>;
  const { rerender } = render(sheet(initial));
  return { edit, cells, show: (doc: Doc) => rerender(sheet(doc)) };
}

const byId = (part: string) => screen.getByTestId(`product-edit-sheet-${part}`);
const type = (part: string, value: string) => fireEvent.change(byId(part), { target: { value } });
const valueOf = (part: string) => (byId(part) as HTMLInputElement).value;
const press = (part: string) => act(() => { fireEvent.click(byId(part)); });

it('T1 shows the next product’s name with Save disabled', () => {
  const { show } = renderSheet();
  type('input-name', 'Large mug');
  show(bowl);
  expect(valueOf('input-name')).toBe('Bowl');
  expect(byId('save-name').getAttribute('aria-disabled')).toBe('true');
});

it('T2 saves only the name typed for the next product', async () => {
  const { edit, show } = renderSheet();
  type('input-name', 'Large mug');
  show(bowl);
  type('input-name', 'Small bowl');
  await press('save-name');
  expect(edit.commit).toHaveBeenCalledExactlyOnceWith({ productId: 'bowl' }, 'name', 'Small bowl');
});

it('T3 drops the typed sku during a read and shows the next sku when open', () => {
  const { cells, show } = renderSheet();
  type('input-sku', 'MUG-EDIT');
  cells.set('bowl', { phase: 'reading', snapshot: null, notice: null });
  show(bowl);
  expect(document.body.textContent).not.toContain('MUG-EDIT');
  expect(screen.queryByDisplayValue('MUG-EDIT')).toBeNull();
  cells.set('bowl', openCell(bowl));
  show(bowl);
  expect(valueOf('input-sku')).toBe('BOWL');
});

it('T4 clears both inputs for a new custom field', () => {
  const { show } = renderSheet();
  type('meta-add-key', 'colour');
  type('meta-add-value', 'grey');
  show(bowl);
  expect(valueOf('meta-add-key')).toBe('');
  expect(valueOf('meta-add-value')).toBe('');
});

it('T5 clears the blank name error when the product changes', async () => {
  const { show } = renderSheet();
  type('input-name', '   ');
  await press('save-name');
  expect(byId('name-error').textContent).toBe('Enter a name.');
  show(bowl);
  expect(screen.queryByTestId('product-edit-sheet-name-error')).toBeNull();
});

it('T6 shows the next variant’s sku on the same product', () => {
  const { show } = renderSheet({ ...mug, variantId: 'grey' });
  type('input-sku', 'GREY-EDIT');
  show({ ...mug, variantId: 'blue' });
  expect(valueOf('input-sku')).toBe('BLUE');
});

it('T7 keeps the draft and opens once for new doc and target objects with the same ids', () => {
  const { edit, show } = renderSheet();
  type('input-name', 'Large mug');
  show({ ...mug });
  expect(valueOf('input-name')).toBe('Large mug');
  expect(edit.open).toHaveBeenCalledExactlyOnceWith({ productId: 'mug' }, 'name');
});

it('T8 drops the status confirmation without saving when the product changes', async () => {
  const { edit, show } = renderSheet();
  fireEvent.click(byId('status-select'));
  fireEvent.click(byId('status-select-draft'));
  await press('save-status');
  expect(byId('status-confirm').textContent).toContain('Take this product off the till?');
  show(bowl);
  expect(screen.queryByTestId('product-edit-sheet-status-confirm')).toBeNull();
  expect(edit.commit).not.toHaveBeenCalled();
});

const IDLE: ProductEditCell = { phase: 'idle', snapshot: null, notice: null };

it('T9 drops the typed name and custom field when the product and the session change in one render', () => {
  const { edit, cells, show } = renderSheet();
  type('input-name', 'Cup');
  type('meta-add-key', 'colour');
  cells.set('mug', IDLE);
  cells.set('bowl', IDLE);
  show(bowl);
  expect(edit.open).toHaveBeenCalledTimes(2);
  expect(edit.open).toHaveBeenLastCalledWith({ productId: 'bowl' }, 'name');
  cells.set('bowl', openCell(bowl));
  show(bowl);
  expect(valueOf('input-name')).toBe('Bowl');
  expect(byId('save-name').getAttribute('aria-disabled')).toBe('true');
  expect(valueOf('meta-add-key')).toBe('');
  expect(edit.open).toHaveBeenCalledTimes(2);
});

it('T10 drops them when the target goes for a moment and comes back in another session', () => {
  const { edit, cells, show } = renderSheet();
  type('input-name', 'Cup');
  type('meta-add-key', 'colour');
  cells.set('mug', IDLE);
  show({ ...mug, id: 'none' });
  show(mug);
  expect(edit.open).toHaveBeenCalledTimes(2);
  cells.set('mug', openCell(mug));
  show(mug);
  expect(valueOf('input-name')).toBe('Mug');
  expect(byId('save-name').getAttribute('aria-disabled')).toBe('true');
  expect(valueOf('meta-add-key')).toBe('');
  expect(edit.open).toHaveBeenCalledTimes(2);
});
