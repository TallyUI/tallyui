import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { ConnectorProvider, type ProductEditSnapshot, type ProductEditTarget } from '@tallyui/core';
import { medusaConnector, medusaProductTraits } from '@tallyui/connector-medusa';
import type { ProductEditCell, ProductEditController } from '@tallyui/pos';
import { useT } from '../i18n';
import { ProductTable } from '../product/product-table';
import { productsScreenColumns, useProductsScreenColumns } from '../product/products-screen-columns';

const doc = { id: 'tracked', title: 'Tracked', status: 'published', variants: [{ id: 'grey', title: 'Grey', sku: 'GREY', barcode: '5012345678900',
  prices: [{ amount: 20, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 52 }] };
const target = { productId: doc.id, variantId: 'grey' };
const snapshot = { barcode: { value: '5012345678900' } };
const basePrice = { amount: 1750, currency: 'EUR', taxInclusive: false };
const idle: ProductEditCell = { phase: 'idle', snapshot: null, notice: null };

function fakeController() {
  const states = new Map<string, ProductEditCell>();
  const edit = {
    targetOf: vi.fn((): ProductEditTarget | null => target),
    stateOf: vi.fn((key: ProductEditTarget) => states.get(key.productId) ?? idle),
    open: vi.fn<ProductEditController['open']>(), commit: vi.fn(), dismiss: vi.fn(),
  } satisfies ProductEditController;
  return { edit, states };
}

function Table({ edit, items, barcode }: { edit?: ProductEditController; items: typeof doc[]; barcode: { readOnly?: boolean } }) {
  return <ProductTable items={items} columns={useProductsScreenColumns({ edit, barcode })} />;
}
const table = (edit?: ProductEditController, items = [doc], barcode: { readOnly?: boolean } = {}) => <ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}>
  <Table edit={edit} items={items} barcode={barcode} />
</ConnectorProvider>;
function renderEditable(snapshot?: ProductEditSnapshot) {
  const { edit, states } = fakeController();
  if (snapshot) states.set(target.productId, { phase: 'open', snapshot, notice: null });
  const { rerender } = render(table(edit));
  return { edit, setCell(cell: ProductEditCell) { states.set(target.productId, cell); rerender(table(edit)); } };
}
const row = () => within(screen.getByTestId('product-row-tracked'));
const input = () => row().getByRole<HTMLInputElement>('textbox', { name: 'Barcode' });
const change = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } });
const englishT = () => renderHook(() => useT()).result.current;

afterEach(cleanup);

describe('Products screen inline barcode editing', () => {
  it('B1 adds no Barcode column without the option, and plain text without edit', () => {
    expect(productsScreenColumns(medusaProductTraits).map((column) => column.id)).not.toContain('barcode');
    const columns = productsScreenColumns(medusaProductTraits, undefined, { barcode: {} });
    expect(columns.map((column) => column.id)).toEqual(['image', 'name', 'barcode', 'stock', 'stockStatus', 'category', 'price']);
    render(table());
    expect(row().queryByRole('textbox', { name: 'Barcode' })).toBeNull();
    expect(row().getByTestId('product-barcode').textContent).toBe('5012345678900');
  });

  it('B2 saves a changed barcode on blur and on Enter', () => {
    const { edit } = renderEditable(snapshot);
    fireEvent.focus(input());
    expect(edit.open).toHaveBeenCalledWith(target, 'barcode');
    change(input(), '4006381333931');
    fireEvent.blur(input());
    expect(edit.commit).toHaveBeenCalledExactlyOnceWith(target, 'barcode', '4006381333931');

    cleanup();
    const second = renderEditable(snapshot);
    fireEvent.focus(input());
    change(input(), '012345678905');
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(second.edit.commit).toHaveBeenCalledExactlyOnceWith(target, 'barcode', '012345678905');
  });

  it('B3 trims the value before saving', () => {
    const { edit } = renderEditable(snapshot);
    change(input(), '  4006381333931  ');
    fireEvent.blur(input());
    expect(edit.commit).toHaveBeenCalledExactlyOnceWith(target, 'barcode', '4006381333931');
    expect(input().value).toBe('4006381333931');
  });

  it('B4 saves an emptied barcode as null', () => {
    for (const empty of ['', '   ']) {
      const { edit } = renderEditable(snapshot);
      change(input(), empty);
      fireEvent.blur(input());
      expect(edit.commit).toHaveBeenCalledExactlyOnceWith(target, 'barcode', null);
      cleanup();
    }
  });

  it('B5 sends nothing for an unchanged value or while the snapshot is not open', () => {
    const { edit, setCell } = renderEditable(snapshot);
    change(input(), '  5012345678900  ');
    fireEvent.blur(input());
    expect(edit.commit).not.toHaveBeenCalled();
    setCell({ ...idle, phase: 'reading' });
    fireEvent.blur(input());
    expect(edit.commit).not.toHaveBeenCalled();
  });

  it("B6 shows the store's message on a refusal and puts the old barcode back", () => {
    const { setCell } = renderEditable(snapshot);
    change(input(), '4006381333931');
    fireEvent.blur(input());
    expect(input().value).toBe('4006381333931');
    const message = 'Barcode 4006381333931 is already on another variant.';
    setCell({ phase: 'open', snapshot, notice: { kind: 'refused', field: 'barcode', code: 'invalid', message } });
    expect(row().getByTestId('product-edit-notice').textContent).toContain(message);
    expect(input().value).toBe('5012345678900');
  });

  it('B7 names a forbidden refusal in the cell and puts the old barcode back', () => {
    const { setCell } = renderEditable(snapshot);
    change(input(), '4006381333931');
    fireEvent.blur(input());
    expect(input().value).toBe('4006381333931');
    setCell({ phase: 'open', snapshot, notice: { kind: 'refused', field: 'barcode', code: 'forbidden' } });
    expect(row().getByTestId('product-edit-notice').textContent).toContain(englishT()('product_edit.notice_forbidden'));
    expect(input().value).toBe('5012345678900');
  });

  it('B8 keeps a row with more than one variant read-only', () => {
    const { edit } = fakeController();
    render(table(edit, [{ ...doc, variants: [...doc.variants, { ...doc.variants[0], id: 'red' }] }]));
    expect(row().queryByRole('textbox', { name: 'Barcode' })).toBeNull();
    expect(edit.open).not.toHaveBeenCalled();
  });

  it('B9 keeps the cell read-only when the host passes readOnly', () => {
    const { edit } = fakeController();
    render(table(edit, [doc], { readOnly: true }));
    expect(row().queryByRole('textbox', { name: 'Barcode' })).toBeNull();
    expect(row().getByTestId('product-barcode').textContent).toBe('5012345678900');
  });

  it('B10 locks the cell when the open snapshot has no barcode', () => {
    const { edit, setCell } = renderEditable();
    fireEvent.focus(input());
    setCell({ ...idle, phase: 'reading' });
    change(input(), '4006381333931');
    fireEvent.blur(input());
    setCell({ phase: 'open', snapshot: { basePrice }, notice: null });
    const cell = within(row().getByTestId('product-barcode').closest<HTMLElement>('[role="cell"]')!);
    expect(cell.getByTestId('product-edit-locked')).toBeTruthy();
    expect(row().queryByRole('textbox', { name: 'Barcode' })).toBeNull();
    expect(edit.commit).not.toHaveBeenCalled();
  });
});
