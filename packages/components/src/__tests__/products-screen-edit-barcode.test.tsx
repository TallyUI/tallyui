import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { ConnectorProvider, type ProductEditSnapshot, type ProductEditTarget } from '@tallyui/core';
import { medusaConnector, medusaProductTraits } from '@tallyui/connector-medusa';
import type { ProductEditCell, ProductEditController } from '@tallyui/pos';
import { useT } from '../i18n';
import { ProductTable } from '../product/product-table';
import { productsScreenColumns, useProductsScreenColumns } from '../product/products-screen-columns';

const doc = { id: 'tracked', title: 'Tracked', status: 'published', variants: [{ id: 'grey', title: 'Grey', sku: 'GREY', barcode: '5012345678900' as string | null,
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
function renderEditable(snapshot?: ProductEditSnapshot, items = [doc]) {
  const { edit, states } = fakeController();
  if (snapshot) states.set(target.productId, { phase: 'open', snapshot, notice: null });
  const { rerender } = render(table(edit, items));
  return { edit, setCell(cell: ProductEditCell) { states.set(target.productId, cell); rerender(table(edit, items)); } };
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

  it('B11 focus then blur without typing writes nothing, even for an untrimmed or empty stored barcode', () => {
    const { edit } = renderEditable({ barcode: { value: ' ABC ' } });
    fireEvent.focus(input());
    fireEvent.blur(input());
    expect(edit.commit).not.toHaveBeenCalled();
    expect(input().value).toBe(' ABC ');

    cleanup();
    const second = renderEditable({ barcode: { value: '' } });
    fireEvent.focus(input());
    fireEvent.blur(input());
    expect(second.edit.commit).not.toHaveBeenCalled();
  });

  it("B12 drops text typed during the read when the store's raw barcode differs from the display", () => {
    const eanDoc = { ...doc, variants: [{ ...doc.variants[0], barcode: null, ean: '123' }] };
    const { edit, setCell } = renderEditable(undefined, [eanDoc]);
    fireEvent.focus(input());
    setCell({ ...idle, phase: 'reading' });
    expect(input().value).toBe('123');
    change(input(), '1234');
    fireEvent.blur(input());
    setCell({ phase: 'open', snapshot: { barcode: { value: null } }, notice: null });
    expect(edit.commit).not.toHaveBeenCalled();
    expect(input().value).toBe('');
  });

  it("B13 keeps text typed during the read when the store's barcode equals the display", () => {
    const { edit, setCell } = renderEditable();
    fireEvent.focus(input());
    setCell({ ...idle, phase: 'reading' });
    change(input(), '5012345678901');
    setCell({ phase: 'open', snapshot, notice: null });
    expect(input().value).toBe('5012345678901');
    expect(edit.commit).not.toHaveBeenCalled();
  });

  it('B14 a blur queued during the read sends the typed barcode once the snapshot opens', () => {
    const { edit, setCell } = renderEditable();
    fireEvent.focus(input());
    setCell({ ...idle, phase: 'reading' });
    change(input(), '5012345678901');
    fireEvent.blur(input());
    expect(edit.commit).not.toHaveBeenCalled();
    setCell({ phase: 'open', snapshot, notice: null });
    expect(edit.commit).toHaveBeenCalledExactlyOnceWith(target, 'barcode', '5012345678901');
  });

  it('B15 the hidden copy that sizes the field holds the same text in every phase', () => {
    const { setCell } = renderEditable();
    const expectCopy = (value: string) => {
      const copy = row().getByTestId('product-barcode-measure');
      expect(input().value).toBe(value);
      expect(copy.textContent).toBe(value || ' ');
      expect(copy.getAttribute('aria-hidden')).toBe('true');
    };
    expectCopy('5012345678900');
    fireEvent.focus(input());
    setCell({ ...idle, phase: 'reading' });
    expectCopy('5012345678900');
    change(input(), '50123456789012345678');
    expectCopy('50123456789012345678');
    setCell({ phase: 'open', snapshot, notice: null });
    expectCopy('50123456789012345678');
    change(input(), '');
    expectCopy('');
    change(input(), '4006381333931');
    setCell({ phase: 'saving', snapshot, notice: null });
    expectCopy('4006381333931');
  });

  it('B16 drops the line breaks of a paste and saves the clean number once', () => {
    const { edit } = renderEditable({ barcode: { value: '4006381333931' } });
    fireEvent.focus(input());
    change(input(), '50123\n45678900\r\n');
    expect(input().value).toBe('5012345678900');
    fireEvent.blur(input());
    expect(edit.commit).toHaveBeenCalledExactlyOnceWith(target, 'barcode', '5012345678900');
  });

  it('B17 sends nothing when only a line break was typed', () => {
    const { edit } = renderEditable(snapshot);
    fireEvent.focus(input());
    change(input(), '50123\n45678900');
    expect(input().value).toBe('5012345678900');
    fireEvent.blur(input());
    expect(edit.commit).not.toHaveBeenCalled();
  });

  it('B18 the read-only barcode has no line limit', () => {
    render(table());
    expect(getComputedStyle(row().getByTestId('product-barcode')).whiteSpace).toBe('pre-wrap');
  });
});
