import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { ConnectorProvider, formatMoney, MoneyFormatProvider, ProductEditPricesChangedError, type ProductEditSnapshot, type ProductEditTarget } from '@tallyui/core';
import { medusaConnector, medusaProductTraits } from '@tallyui/connector-medusa';
import type { ProductEditCell, ProductEditController } from '@tallyui/pos';
import { useT } from '../i18n';
import { ProductTable } from '../product/product-table';
import { productsScreenColumns, useProductsScreenColumns } from '../product/products-screen-columns';
import { productEditNoticeText } from '../product/products-screen-edit-cells';
import { VStack } from '../ui';
import { findFiber, renderedClasses } from './fiber';

vi.mock('../product/keypad-cells', () => ({ KEYPAD_CELLS: false }));

const doc = { id: 'tracked', title: 'Tracked', status: 'published', variants: [{ id: 'grey', title: 'Grey', sku: 'GREY',
  prices: [{ amount: 20, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 52 }] };
const untracked = { ...doc, variants: [{ ...doc.variants[0], manage_inventory: false, inventory_quantity: undefined }] };
const target = { productId: doc.id, variantId: 'grey' };
const basePrice = { amount: 1750, currency: 'EUR', taxInclusive: false };
const stockOnHand = { quantity: 52, location: { id: 'shop', name: 'Shop' } };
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

function Table({ edit, items = [doc] }: { edit?: ProductEditController; items?: (typeof doc | typeof untracked)[] }) {
  return <ProductTable items={items} columns={useProductsScreenColumns({ edit })} />;
}
const table = (edit?: ProductEditController, items: (typeof doc | typeof untracked)[] = [doc]) => <ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}>
  <Table edit={edit} items={items} />
</ConnectorProvider>;
function renderEditable(snapshot?: ProductEditSnapshot) {
  const { edit, states } = fakeController();
  if (snapshot) states.set(target.productId, { phase: 'open', snapshot, notice: null });
  const { rerender } = render(table(edit));
  return { edit, setCell(cell: ProductEditCell) { states.set(target.productId, cell); rerender(table(edit)); } };
}
const row = () => within(screen.getByTestId('product-row-tracked'));
const input = (name: string) => row().getByRole<HTMLInputElement>('textbox', { name });
const cellOf = (element: HTMLElement) => within(element.closest<HTMLElement>('[role="cell"]')!);
const change = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } });
const englishT = () => renderHook(() => useT()).result.current;

afterEach(cleanup);

describe('Products screen inline editing', () => {
  it('E1 keeps the read-only columns and disabled Manage switch without edit', () => {
    expect(productsScreenColumns(medusaProductTraits).map((column) => column.id)).toEqual([
      'image', 'name', 'stock', 'stockStatus', 'category', 'price',
    ]);
    render(table());
    expect(row().queryByRole('textbox')).toBeNull();
    expect(row().getByRole('switch', { name: 'Manage' }).getAttribute('aria-disabled')).toBe('true');
  });

  it('E2 keeps Price and adds separate regular and sale columns after it, as v2; Price keeps the sort', () => {
    const columns = productsScreenColumns(medusaProductTraits, { currency: 'EUR' }, { edit: fakeController().edit });
    expect(columns.map((column) => column.id)).toEqual(['image', 'name', 'stock', 'stockStatus', 'category', 'price', 'regularPrice', 'salePrice']);
    expect(columns.map((column) => column.header)).toEqual(['Image', 'Product', 'Stock', 'Stock Status', 'Categories', 'Price', 'Regular price', 'Sale price']);
    for (const column of columns.slice(-3)) expect(column).toMatchObject({ flex: 1.5, align: 'right' });
    expect(columns.filter((column) => column.sortValue).map((column) => column.id)).toEqual(['name', 'stock', 'category', 'price']);
  });

  it('E2b draws the read-only Price cell beside the edit inputs', () => {
    render(table(fakeController().edit));
    const cells = row().getAllByRole('cell');
    const price = cells[5].textContent;
    expect(within(cells[5]).queryByRole('textbox')).toBeNull();
    expect(within(cells[6]).getByRole('textbox', { name: 'Regular price' })).toBeTruthy();
    expect(within(cells[7]).getByRole('textbox', { name: 'Sale price' })).toBeTruthy();

    cleanup();
    render(table());
    const readOnlyPrice = row().getAllByRole('cell')[5].textContent;
    expect(readOnlyPrice).toBeTruthy();
    expect(price).toBe(readOnlyPrice);
  });

  it('E3 renders a read-only row when there is no target', () => {
    const { edit } = fakeController();
    edit.targetOf.mockReturnValue(null);
    render(table(edit));
    expect(row().queryByRole('textbox')).toBeNull();
    expect(row().getByTestId('product-stock-quantity').textContent).toBe('52');
    expect(row().getByRole('switch', { name: 'Manage' }).getAttribute('aria-disabled')).toBe('true');
  });

  it('E4 reads on focus and an untouched cell shows the fresh snapshot', () => {
    const { edit, setCell } = renderEditable();
    const regular = input('Regular price');
    expect(regular.value).toBe('20.00');
    fireEvent.focus(regular);
    expect(edit.open).toHaveBeenCalledWith(target, 'basePrice');
    setCell({ ...idle, phase: 'reading' });
    expect(cellOf(regular).getByTestId('product-edit-busy')).toBeTruthy();
    setCell({ phase: 'open', snapshot: { basePrice }, notice: null });
    expect(regular.value).toBe('17.50');
    expect(cellOf(regular).queryByTestId('product-edit-busy')).toBeNull();
  });

  it('E4b keeps a regular price typed during the read and commits it once the read opens', () => {
    const { edit, setCell } = renderEditable();
    const regular = input('Regular price');
    fireEvent.focus(regular); setCell({ ...idle, phase: 'reading' });
    change(regular, '99'); expect(regular.value).toBe('99');
    fireEvent.blur(regular); expect(edit.commit).not.toHaveBeenCalled();
    setCell({ phase: 'open', snapshot: { basePrice }, notice: null });
    expect(regular.value).toBe('99');
    expect(edit.commit).toHaveBeenCalledExactlyOnceWith(target, 'basePrice', 9900);
  });

  it('E4c keeps typed text across the read without committing until blur', () => {
    const { edit, setCell } = renderEditable();
    const regular = input('Regular price');
    fireEvent.focus(regular); setCell({ ...idle, phase: 'reading' });
    change(regular, '99');
    setCell({ phase: 'open', snapshot: { basePrice }, notice: null });
    expect(regular.value).toBe('99'); expect(edit.commit).not.toHaveBeenCalled();
    fireEvent.blur(regular);
    expect(edit.commit).toHaveBeenCalledWith(target, 'basePrice', 9900);
  });

  it('E4d queues a stock count typed during the read', () => {
    const { edit, setCell } = renderEditable();
    const stock = input('Stock on hand');
    fireEvent.focus(stock); expect(edit.open).toHaveBeenCalledWith(target, 'stockOnHand');
    setCell({ ...idle, phase: 'reading' });
    change(stock, '7'); expect(stock.value).toBe('7');
    fireEvent.blur(stock); expect(edit.commit).not.toHaveBeenCalled();
    setCell({ phase: 'open', snapshot: { stockOnHand }, notice: null });
    expect(stock.value).toBe('7'); expect(edit.commit).toHaveBeenCalledWith(target, 'stockOnHand', 7);
  });

  it('E4e commits nothing when the read fails', () => {
    const { edit, setCell } = renderEditable();
    const regular = input('Regular price');
    fireEvent.focus(regular); setCell({ ...idle, phase: 'reading' });
    change(regular, '99'); fireEvent.blur(regular);
    setCell({ phase: 'idle', snapshot: null, notice: { kind: 'read_failed', field: 'basePrice', error: new Error('x') } });
    expect(edit.commit).not.toHaveBeenCalled();
  });

  it('E4f a failed read drops the typed text so a later read shows the fresh value', () => {
    const { edit, setCell } = renderEditable();
    const regular = input('Regular price');
    fireEvent.focus(regular); setCell({ ...idle, phase: 'reading' });
    change(regular, '99');
    setCell({ phase: 'idle', snapshot: null, notice: { kind: 'read_failed', field: 'basePrice', error: new Error('x') } });
    fireEvent.focus(regular); setCell({ ...idle, phase: 'reading' });
    expect(regular.value).toBe('20.00');
    setCell({ phase: 'open', snapshot: { basePrice }, notice: null });
    expect(regular.value).toBe('17.50');
    fireEvent.blur(regular);
    expect(edit.commit).toHaveBeenCalledExactlyOnceWith(target, 'basePrice', 1750);
  });

  it('E4g a re-read that keeps the old snapshot still keeps text typed during it', () => {
    const { edit, setCell } = renderEditable({ basePrice });
    const regular = input('Regular price');
    setCell({ phase: 'reading', snapshot: { basePrice }, notice: null });
    change(regular, '30'); expect(regular.value).toBe('30');
    setCell({ phase: 'open', snapshot: { basePrice: { ...basePrice, amount: 1800 } }, notice: null });
    expect(regular.value).toBe('30');
    fireEvent.blur(regular);
    expect(edit.commit).toHaveBeenCalledWith(target, 'basePrice', 3000);
  });

  it('E4h a queued invalid entry shows its error once the read opens', () => {
    const { edit, setCell } = renderEditable();
    const regular = input('Regular price');
    fireEvent.focus(regular); setCell({ ...idle, phase: 'reading' });
    change(regular, 'abc'); fireEvent.blur(regular);
    setCell({ phase: 'open', snapshot: { basePrice }, notice: null });
    expect(cellOf(regular).getByTestId('product-edit-error')).toBeTruthy();
    expect(edit.commit).not.toHaveBeenCalled();
  });

  it('E4i submit then blur during the read commits once', () => {
    const { edit, setCell } = renderEditable();
    const regular = input('Regular price');
    fireEvent.focus(regular); setCell({ ...idle, phase: 'reading' });
    change(regular, '99');
    fireEvent.keyDown(regular, { key: 'Enter' });
    fireEvent.blur(regular);
    setCell({ phase: 'open', snapshot: { basePrice }, notice: null });
    expect(edit.commit).toHaveBeenCalledExactlyOnceWith(target, 'basePrice', 9900);
  });

  it('E4j a failed stock read drops the typed count so a later read shows the fresh value', () => {
    const { edit, setCell } = renderEditable();
    const stock = input('Stock on hand');
    fireEvent.focus(stock); setCell({ ...idle, phase: 'reading' });
    change(stock, '7');
    setCell({ phase: 'idle', snapshot: null, notice: { kind: 'read_failed', field: 'stockOnHand', error: new Error('x') } });
    fireEvent.focus(stock); setCell({ ...idle, phase: 'reading' });
    expect(stock.value).not.toBe('7');
    setCell({ phase: 'open', snapshot: { stockOnHand }, notice: null });
    expect(stock.value).toBe('52');
    fireEvent.blur(stock);
    expect(edit.commit).not.toHaveBeenCalledWith(target, 'stockOnHand', 7);
  });

  it('E5 commits minor units on blur and rejects invalid prices', () => {
    const { edit } = renderEditable({ basePrice });
    const regular = input('Regular price');
    change(regular, '21.00');
    fireEvent.blur(regular);
    expect(edit.commit).toHaveBeenCalledWith(target, 'basePrice', 2100);
    edit.commit.mockClear();
    change(regular, 'abc');
    fireEvent.blur(regular);
    expect(cellOf(regular).getByTestId('product-edit-error').textContent).toBe('Enter a number.');
    expect(edit.commit).not.toHaveBeenCalled();
    change(regular, '22.00');
    expect(cellOf(regular).queryByTestId('product-edit-error')).toBeNull();
  });

  it('E6 commits null when a sale price is cleared and submitted', () => {
    const { edit } = renderEditable({ salePrice: basePrice });
    const sale = input('Sale price');
    expect(sale.value).toBe('17.50');
    change(sale, '');
    fireEvent.keyDown(sale, { key: 'Enter' });
    expect(edit.commit).toHaveBeenCalledWith(target, 'salePrice', null);
  });

  it('E7 shows the stock location and commits only whole numbers', () => {
    const { edit } = renderEditable({ stockOnHand });
    expect(row().getByTestId('product-edit-location').textContent).toBe('At Shop');
    const stock = input('Stock on hand');
    change(stock, '5');
    fireEvent.blur(stock);
    expect(edit.commit).toHaveBeenCalledWith(target, 'stockOnHand', 5);
    edit.commit.mockClear();
    change(stock, '1.5');
    fireEvent.blur(stock);
    expect(cellOf(stock).getByTestId('product-edit-error').textContent).toBe('Enter a whole number.');
    expect(edit.commit).not.toHaveBeenCalled();
  });

  it('E8 enables Manage only for an open snapshot offering manageStock', () => {
    const { edit, setCell } = renderEditable({ stockOnHand });
    const toggle = row().getByRole('switch', { name: 'Manage' });
    expect(toggle.getAttribute('aria-disabled')).toBe('true');
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    setCell({ phase: 'open', snapshot: { stockOnHand, manageStock: { value: 'off' } }, notice: null });
    expect(toggle.getAttribute('aria-disabled')).not.toBe('true');
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(toggle);
    expect(edit.commit).toHaveBeenCalledWith(target, 'manageStock', 'on');
  });

  it('E9 locks a field absent from the snapshot instead of rendering its input', () => {
    renderEditable({ basePrice, stockOnHand });
    expect(row().getByTestId('product-edit-locked').textContent).toBe('Not editable from the till.');
    expect(row().queryByRole('textbox', { name: 'Sale price' })).toBeNull();
  });

  it('E10 shows and dismisses a conflict only in its own cell, even if locked', () => {
    const { edit, setCell } = renderEditable();
    const regular = cellOf(input('Regular price'));
    const sale = cellOf(input('Sale price'));
    const snapshot = { basePrice };
    setCell({ phase: 'open', snapshot, notice: { kind: 'conflict', field: 'basePrice', snapshot } });
    expect(regular.getByTestId('product-edit-notice').textContent).toContain(`The store has changed this to ${formatMoney(basePrice)}. Nothing was saved.`);
    fireEvent.click(regular.getByRole('button', { name: 'Dismiss' }));
    expect(edit.dismiss).toHaveBeenCalledWith(target);
    setCell({ phase: 'open', snapshot, notice: { kind: 'conflict', field: 'salePrice', snapshot } });
    expect(regular.queryByTestId('product-edit-notice')).toBeNull();
    expect(sale.getByTestId('product-edit-notice').textContent).toContain('The store no longer offers this field. Nothing was saved.');
  });

  it('shows the sale price refusal in the regular price cell', () => {
    const { setCell } = renderEditable();
    setCell({
      phase: 'open', snapshot: { basePrice },
      notice: { kind: 'refused', field: 'basePrice', code: 'invalid', reason: 'sale_not_below_regular' },
    });
    expect(cellOf(input('Regular price')).getByTestId('product-edit-notice').textContent)
      .toContain('The sale price must be lower than the regular price. Nothing was saved.');
  });

  it('E11 distinguishes each store outcome without claiming an unconfirmed write failed', () => {
    const field = 'basePrice';
    const snapshot = { basePrice };
    const describe = () => '€17.50';
    const absent = () => undefined;
    expect(productEditNoticeText(englishT(), { kind: 'conflict', field, snapshot }, describe)).toBe('The store has changed this to €17.50. Nothing was saved.');
    expect(productEditNoticeText(englishT(), { kind: 'conflict', field, snapshot }, absent)).toBe('The store no longer offers this field. Nothing was saved.');
    expect(productEditNoticeText(englishT(), { kind: 'already', field, snapshot }, describe)).toBe('The store already has €17.50.');
    expect(productEditNoticeText(englishT(), { kind: 'already', field, snapshot }, absent)).toBe('The store already has this value.');
    expect(productEditNoticeText(englishT(), { kind: 'refused', code: 'forbidden', field }, describe)).toBe('This store does not let you edit products.');
    expect(productEditNoticeText(englishT(), { kind: 'refused', code: 'not_found', field }, describe)).toBe('This product is no longer in the store.');
    expect(productEditNoticeText(englishT(), { kind: 'refused', code: 'invalid', field }, describe)).toBe('The store refused this value. Nothing was saved.');
    expect(productEditNoticeText(englishT(), { kind: 'refused', code: 'invalid', field, reason: 'sale_not_below_regular' }, describe))
      .toBe('The sale price must be lower than the regular price. Nothing was saved.');
    expect(productEditNoticeText(englishT(), { kind: 'refused', code: 'invalid', field, reason: 'sale_not_below_regular', message: 'Sale price too high.' }, describe))
      .toBe('The sale price must be lower than the regular price. Nothing was saved.');
    expect(productEditNoticeText(englishT(), { kind: 'refused', code: 'invalid', field, message: 'Too many decimal places.' }, describe))
      .toBe('Too many decimal places.');
    expect(productEditNoticeText(englishT(), { kind: 'refused', code: 'invalid', field, message: '' }, describe))
      .toBe('The store refused this value. Nothing was saved.');
    expect(productEditNoticeText(englishT(), { kind: 'refused', code: 'forbidden', field, message: 'Access denied.' }, describe))
      .toBe('This store does not let you edit products.');
    expect(productEditNoticeText(englishT(), { kind: 'refused', code: 'not_found', field, message: 'Missing product.' }, describe))
      .toBe('This product is no longer in the store.');
    expect(productEditNoticeText(englishT(), { kind: 'read_failed', field, error: new Error() }, describe)).toBe('Could not read this product from the store.');
    const error = new ProductEditPricesChangedError(['regular']);
    expect(productEditNoticeText(englishT(), { kind: 'unconfirmed', field, error }, describe)).toBe(error.message);
    expect(productEditNoticeText(englishT(), { kind: 'unconfirmed', field, error: new Error() }, describe))
      .toBe('The store did not confirm the change. Check it in the store before trying again.');
  });

  it('shows the generic refusal for a missing or blank message', () => {
    const notice = { kind: 'refused', field: 'basePrice', code: 'invalid' } as const;
    const describe = () => undefined;
    expect(productEditNoticeText(englishT(), { ...notice, message: '   ' }, describe))
      .toBe(productEditNoticeText(englishT(), notice, describe));
    expect(productEditNoticeText(englishT(), { ...notice, message: 'Kept as written.' }, describe)).toBe('Kept as written.');
  });

  it('E12 keeps the typed regular price and ignores changes while saving', () => {
    const snapshot = { basePrice };
    const { edit, setCell } = renderEditable(snapshot);
    const regular = input('Regular price');
    change(regular, '21.00');
    setCell({ phase: 'saving', snapshot, notice: null });
    change(regular, '99.00');
    expect(regular.value).toBe('21.00');
    expect(edit.commit).not.toHaveBeenCalled();
  });

  it('E13 leaves blank stock without an error or a commit when the snapshot has no count', () => {
    const { edit } = renderEditable({ stockOnHand: { quantity: null } });
    const stock = input('Stock on hand');
    expect(stock.value).toBe('');
    fireEvent.blur(stock);
    expect(cellOf(stock).queryByTestId('product-edit-error')).toBeNull();
    expect(edit.commit).not.toHaveBeenCalled();
  });

  it('E14 Manage reads on its own press on a row with no stock count', () => {
    const { edit, states } = fakeController();
    const { rerender } = render(table(edit, [untracked]));
    const toggle = row().getByRole('switch', { name: 'Manage' });
    expect(toggle.getAttribute('aria-disabled')).not.toBe('true');
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(toggle);
    expect(edit.open).toHaveBeenCalledTimes(1);
    expect(edit.open).toHaveBeenCalledWith(target, 'manageStock');
    expect(edit.commit).not.toHaveBeenCalled();
    states.set(target.productId, { phase: 'reading', snapshot: null, notice: null });
    rerender(table(edit, [untracked]));
    expect(toggle.getAttribute('aria-disabled')).toBe('true');
    states.set(target.productId, { phase: 'open', snapshot: { manageStock: { value: 'off' } }, notice: null });
    rerender(table(edit, [untracked]));
    expect(toggle.getAttribute('aria-disabled')).not.toBe('true');
    fireEvent.click(toggle);
    expect(edit.commit).toHaveBeenCalledWith(target, 'manageStock', 'on');
    expect(edit.open).toHaveBeenCalledTimes(1);
  });

  it('E15 Focusing Manage reads nothing; a press does', () => {
    const { edit } = fakeController();
    render(table(edit, [untracked]));
    const toggle = row().getByRole('switch', { name: 'Manage' });
    fireEvent.focus(toggle);
    expect(edit.open).not.toHaveBeenCalled();
    fireEvent.click(toggle);
    expect(edit.open).toHaveBeenCalledTimes(1);
    expect(edit.open).toHaveBeenCalledWith(target, 'manageStock');
    expect(edit.commit).not.toHaveBeenCalled();
  });

  it('E16 Manage stays disabled on an open snapshot without manageStock, and a press does nothing', () => {
    const { edit, states } = fakeController();
    states.set(target.productId, { phase: 'open', snapshot: { stockOnHand }, notice: null });
    render(table(edit, [untracked]));
    const toggle = row().getByRole('switch', { name: 'Manage' });
    expect(toggle.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(toggle);
    expect(edit.open).not.toHaveBeenCalled();
    expect(edit.commit).not.toHaveBeenCalled();
  });

  it("E17 A mouse click's focus never lets that click commit", () => {
    const { edit, states } = fakeController();
    const { rerender } = render(table(edit, [untracked]));
    const toggle = row().getByRole('switch', { name: 'Manage' });
    fireEvent.focus(toggle);
    expect(edit.open).not.toHaveBeenCalled();
    states.set(target.productId, { phase: 'open', snapshot: { manageStock: { value: 'on' } }, notice: null });
    rerender(table(edit, [untracked]));
    fireEvent.click(toggle);
    expect(edit.commit).toHaveBeenCalledTimes(1);
    expect(edit.commit).toHaveBeenCalledWith(target, 'manageStock', 'off');
  });

  it('R1 restores the regular price after refusal and R8 keeps it after dismissal', () => {
    const snapshot = { basePrice: { ...basePrice, amount: 1000 } };
    const { edit, setCell } = renderEditable(snapshot);
    const regular = input('Regular price');
    change(regular, '12.50');
    fireEvent.blur(regular);
    expect(edit.commit).toHaveBeenCalledExactlyOnceWith(target, 'basePrice', 1250);
    setCell({ phase: 'open', snapshot, notice: { kind: 'refused', field: 'basePrice', code: 'invalid' } });
    expect(cellOf(regular).getByTestId('product-edit-notice')).toBeTruthy();
    expect(regular.value).toBe('10.00');
    fireEvent.blur(regular);
    expect(edit.commit).toHaveBeenCalledTimes(1);
    fireEvent.click(cellOf(regular).getByRole('button', { name: 'Dismiss' }));
    expect(edit.dismiss).toHaveBeenCalledWith(target);
    setCell({ phase: 'open', snapshot, notice: null });
    expect(regular.value).toBe('10.00');
    fireEvent.blur(regular);
    expect(edit.commit).toHaveBeenCalledTimes(1);
  });

  it.each([
    { id: 'R2', amount: 800, expected: '8.00' },
    { id: 'R3', amount: null, expected: '' },
  ])('$id restores the sale price after refusal', ({ amount, expected }) => {
    const snapshot = { salePrice: { ...basePrice, amount } };
    const { edit, setCell } = renderEditable(snapshot);
    const sale = input('Sale price');
    change(sale, '9.00');
    fireEvent.blur(sale);
    expect(edit.commit).toHaveBeenCalledExactlyOnceWith(target, 'salePrice', 900);
    setCell({ phase: 'open', snapshot, notice: { kind: 'refused', field: 'salePrice', code: 'invalid' } });
    expect(cellOf(sale).getByTestId('product-edit-notice')).toBeTruthy();
    expect(sale.value).toBe(expected);
    fireEvent.blur(sale);
    expect(edit.commit).toHaveBeenCalledTimes(1);
  });

  it.each([
    { id: 'R4', quantity: 5, expected: '5', attempts: 1 },
    { id: 'R5', quantity: null, expected: '', attempts: 1 },
    { id: 'R9', quantity: 5, expected: '5', attempts: 2 },
  ])('$id restores the stock count after each refusal', ({ quantity, expected, attempts }) => {
    const snapshot = { stockOnHand: { quantity } };
    const { edit, setCell } = renderEditable(snapshot);
    const stock = input('Stock on hand');
    for (let attempt = 1; attempt <= attempts; attempt++) {
      change(stock, '7');
      fireEvent.blur(stock);
      expect(edit.commit).toHaveBeenCalledTimes(attempt);
      expect(edit.commit).toHaveBeenLastCalledWith(target, 'stockOnHand', 7);
      setCell({ phase: 'open', snapshot, notice: { kind: 'refused', field: 'stockOnHand', code: 'invalid' } });
      expect(cellOf(stock).getByTestId('product-edit-notice')).toBeTruthy();
      expect(stock.value).toBe(expected);
      fireEvent.blur(stock);
      expect(edit.commit).toHaveBeenCalledTimes(attempt);
      expect(cellOf(stock).queryByTestId('product-edit-error')).toBeNull();
    }
  });

  it('R7 keeps an unsent sale price when the regular price is refused', () => {
    const snapshot = { basePrice, salePrice: { ...basePrice, amount: 800 } };
    const { edit, setCell } = renderEditable(snapshot);
    const regular = input('Regular price');
    const sale = input('Sale price');
    change(regular, '12.50');
    fireEvent.blur(regular);
    expect(edit.commit).toHaveBeenCalledExactlyOnceWith(target, 'basePrice', 1250);
    change(sale, '9.00');
    setCell({ phase: 'open', snapshot, notice: { kind: 'refused', field: 'basePrice', code: 'invalid' } });
    expect(cellOf(regular).getByTestId('product-edit-notice')).toBeTruthy();
    expect(sale.value).toBe('9.00');
    fireEvent.blur(regular);
    expect(edit.commit).toHaveBeenCalledTimes(1);
    fireEvent.blur(sale);
    expect(edit.commit).toHaveBeenLastCalledWith(target, 'salePrice', 900);
  });

  it('uses the store separator after refusal and clears new typing on a format change without committing on blur', () => {
    const snapshot = { basePrice };
    const { edit, states } = fakeController();
    states.set(target.productId, { phase: 'open', snapshot, notice: null });
    const formatted = (decimalSeparator: string) =>
      <MoneyFormatProvider format={{ decimalSeparator }}>{table(edit)}</MoneyFormatProvider>;
    const { rerender } = render(formatted(','));
    const regular = input('Regular price');
    change(regular, '12,50');
    fireEvent.blur(regular);
    expect(edit.commit).toHaveBeenCalledExactlyOnceWith(target, 'basePrice', 1250);
    states.set(target.productId, { phase: 'open', snapshot, notice: { kind: 'refused', field: 'basePrice', code: 'invalid' } });
    rerender(formatted(','));
    expect(regular.value).toBe('17,50');
    fireEvent.blur(regular);
    expect(edit.commit).toHaveBeenCalledTimes(1);
    change(regular, '14');
    expect(regular.value).toBe('14');
    rerender(formatted('.'));
    expect(regular.value).toBe('17.50');
    fireEvent.blur(regular);
    expect(edit.commit).toHaveBeenCalledTimes(1);
  });

  it('F1 restores the store price on a format change without a refusal and never commits the draft', () => {
    const snapshot = { basePrice };
    const { edit, states } = fakeController();
    states.set(target.productId, { phase: 'open', snapshot, notice: null });
    const formatted = (decimalSeparator: string) =>
      <MoneyFormatProvider format={{ decimalSeparator }}>{table(edit)}</MoneyFormatProvider>;
    const { rerender } = render(formatted(','));
    const regular = input('Regular price');
    expect(regular.value).toBe('17,50');
    change(regular, '14');
    expect(regular.value).toBe('14');
    rerender(formatted('.'));
    expect(regular.value).toBe('17.50');
    expect(edit.commit).not.toHaveBeenCalled();
    fireEvent.blur(regular);
    expect([[], [[target, 'basePrice', 1750]]]).toContainEqual(edit.commit.mock.calls);
  });

  it.each([
    { id: 'R10', snapshot: { manageStock: { value: 'off' } }, count: 5, expected: '—' },
    { id: 'R11', snapshot: { manageStock: { value: 'inherit' } }, count: 9, expected: '9' },
    { id: 'R12', snapshot: {}, count: 5, expected: '5' },
  ] satisfies { id: string; snapshot: ProductEditSnapshot; count: number; expected: string }[])(
    '$id hides the locked count only when stock management is off', ({ snapshot, count, expected }) => {
      const { edit, states } = fakeController();
      states.set(target.productId, { phase: 'open', snapshot, notice: null });
      render(table(edit, [{ ...doc, variants: [{ ...doc.variants[0], inventory_quantity: count }] }]));
      expect(row().getByTestId('product-stock-quantity').textContent).toBe(expected);
      expect(row().queryByRole('textbox', { name: 'Stock on hand' })).toBeNull();
    });

  it('the regular and sale price inputs stretch across their cells with right-aligned digits', () => {
    renderEditable();
    for (const price of [row().getByTestId('product-edit-basePrice'), row().getByTestId('product-edit-salePrice')]) {
      expect(renderedClasses(price)).toEqual(expect.arrayContaining(['self-stretch', 'min-w-0', 'text-right']));
      const stack = findFiber(price, (fiber) => fiber.type === VStack);
      expect(String(stack?.memoizedProps?.className).split(/\s+/)).toContain('self-stretch');
    }
  });

  it('the stock input stretches across the centred Stock cell with centred digits, and Manage reads text-sm font-medium', () => {
    renderEditable();
    const stock = row().getByTestId('product-edit-stockOnHand');
    expect(renderedClasses(stock)).toEqual(expect.arrayContaining(['self-stretch', 'text-center']));
    const stack = findFiber(stock, (fiber) => fiber.type === VStack);
    expect(String(stack?.memoizedProps?.className).split(/\s+/)).toContain('items-center');
    const manage = renderedClasses(cellOf(stock).getByText('Manage'));
    expect(manage).toContain('text-sm');
    expect(manage).toContain('font-medium');
    expect(manage).not.toContain('text-xs');
  });
});
