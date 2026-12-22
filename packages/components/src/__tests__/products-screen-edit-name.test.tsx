import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ConnectorProvider, type ProductEditSnapshot, type ProductEditTarget } from '@tallyui/core';
import { medusaConnector, medusaProductTraits } from '@tallyui/connector-medusa';
import type { ProductEditCell, ProductEditController } from '@tallyui/pos';
import { ProductTable } from '../product/product-table';
import { productsScreenColumns, useProductsScreenColumns } from '../product/products-screen-columns';
import { Button, Text, Textarea } from '../ui';
import { findFiber, renderedClasses } from './fiber';

const doc = { id: 'tracked', title: 'Tracked', status: 'published', variants: [{ id: 'grey', title: 'Grey', sku: 'GREY',
  prices: [{ amount: 20, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 52 }] };
const twoVariants = { ...doc, variants: [...doc.variants, { ...doc.variants[0], id: 'red', title: 'Red', sku: 'RED' }] };
const target = { productId: doc.id };
const basePrice = { amount: 1750, currency: 'EUR', taxInclusive: false };
const fresh = { name: { value: 'Fresh' } };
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

function Table({ edit, nameEdit, items }: { edit?: ProductEditController; nameEdit?: ProductEditController; items: (typeof doc)[] }) {
  return <ProductTable items={items} columns={useProductsScreenColumns({ edit, nameEdit })} />;
}
const table = (nameEdit?: ProductEditController, items = [doc], edit?: ProductEditController) => <ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}>
  <Table edit={edit} nameEdit={nameEdit} items={items} />
</ConnectorProvider>;
function renderEditable(snapshot?: ProductEditSnapshot) {
  const { edit, states } = fakeController();
  if (snapshot) states.set(target.productId, { phase: 'open', snapshot, notice: null });
  const { rerender } = render(table(edit));
  return { edit, setCell(cell: ProductEditCell) { states.set(target.productId, cell); rerender(table(edit)); } };
}
const row = () => within(screen.getByTestId('product-row-tracked'));
function input() {
  const field = row().queryByRole<HTMLTextAreaElement>('textbox', { name: 'Name' });
  if (field) return field;
  fireEvent.click(row().getByTestId('product-edit-name'));
  return row().getByRole<HTMLTextAreaElement>('textbox', { name: 'Name' });
}
const cellOf = (element: HTMLElement) => within(element.closest<HTMLElement>('[role="cell"]')!);
const change = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } });

afterEach(cleanup);

describe('Products screen inline name editing', () => {
  it('N1 keeps the title as plain text without nameEdit, including with edit alone', () => {
    for (const edit of [undefined, fakeController().edit]) {
      render(table(undefined, [doc], edit));
      expect(row().queryByRole('textbox', { name: 'Name' })).toBeNull();
      expect(within(row().getAllByRole('cell')[1]).getByText(doc.title)).toBeTruthy();
      cleanup();
    }
  });

  it('N2 shows the document title on a bold outline button at rest and reads the product on press', () => {
    const { edit } = renderEditable();
    const button = row().getByTestId('product-edit-name');
    expect(button.textContent).toBe(medusaProductTraits.getName(doc));
    expect(row().queryByRole('textbox', { name: 'Name' })).toBeNull();
    expect(edit.open).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(edit.open).toHaveBeenCalledExactlyOnceWith(target, 'name');
    expect(row().getByRole('textbox', { name: 'Name' })).toBeTruthy();
  });

  it('N3 shows the fresh name and commits a trimmed change once on blur', () => {
    const { edit } = renderEditable(fresh);
    const name = input();
    expect(name.value).toBe('Fresh');
    change(name, '  Renamed  ');
    fireEvent.blur(name);
    expect(edit.commit).toHaveBeenCalledExactlyOnceWith(target, 'name', 'Renamed');
  });

  it('R6 restores the store name on the button after refusal', () => {
    const snapshot = { name: { value: 'Mug' } };
    const { edit, setCell } = renderEditable(snapshot);
    const name = input();
    change(name, 'Cup');
    fireEvent.blur(name);
    expect(edit.commit).toHaveBeenCalledExactlyOnceWith(target, 'name', 'Cup');
    setCell({ phase: 'open', snapshot, notice: { kind: 'refused', field: 'name', code: 'invalid' } });
    const button = row().getByTestId('product-edit-name');
    expect(button.textContent).toBe('Mug');
    expect(cellOf(button).getByTestId('product-edit-notice')).toBeTruthy();
    const reopened = input();
    expect(reopened.value).toBe('Mug');
    fireEvent.blur(reopened);
    expect(edit.commit).toHaveBeenCalledTimes(1);
  });

  it('N4 shows an error without committing a blank name', () => {
    const { edit } = renderEditable(fresh);
    const name = input();
    change(name, '   ');
    fireEvent.blur(name);
    expect(cellOf(name).getByTestId('product-edit-error').textContent).toBe('Enter a name.');
    expect(edit.commit).not.toHaveBeenCalled();
  });

  it('N5 skips an unchanged name after trimming', () => {
    const { edit } = renderEditable(fresh);
    const name = input();
    change(name, 'Fresh ');
    fireEvent.blur(name);
    expect(edit.commit).not.toHaveBeenCalled();
  });

  it('N13 does not save a padded store name that nobody changed', () => {
    const { edit } = renderEditable({ name: { value: ' Padded ' } });
    const name = input();
    fireEvent.focus(name);
    fireEvent.blur(name);
    expect(edit.commit).not.toHaveBeenCalled();

    const reopened = input();
    change(reopened, 'Renamed');
    fireEvent.blur(reopened);
    expect(edit.commit).toHaveBeenCalledExactlyOnceWith(target, 'name', 'Renamed');
  });

  it('N6 keeps a name typed during the read and commits it once the read opens', () => {
    const { edit, setCell } = renderEditable();
    setCell({ ...idle, phase: 'reading' });
    const name = input();
    change(name, 'Typed');
    fireEvent.blur(name);
    expect(edit.commit).not.toHaveBeenCalled();
    setCell({ phase: 'open', snapshot: fresh, notice: null });
    expect(row().getByTestId('product-edit-name').textContent).toBe('Typed');
    expect(row().queryByRole('textbox', { name: 'Name' })).toBeNull();
    expect(edit.commit).toHaveBeenCalledExactlyOnceWith(target, 'name', 'Typed');
  });

  it('N7 locks a product whose snapshot has no name', () => {
    renderEditable({ basePrice });
    expect(row().getByTestId('product-edit-locked').textContent).toBe('Not editable from the till.');
    expect(row().queryByRole('textbox', { name: 'Name' })).toBeNull();
  });

  it('N8 quotes a conflicting store name and omits price notices in the Product cell', () => {
    const { setCell } = renderEditable();
    const snapshot = { name: { value: 'Store name' }, basePrice };
    setCell({ phase: 'open', snapshot, notice: { kind: 'conflict', field: 'name', snapshot } });
    expect(cellOf(input()).getByTestId('product-edit-notice').textContent).toContain('The store has changed this to “Store name”. Nothing was saved.');
    setCell({ phase: 'open', snapshot, notice: { kind: 'conflict', field: 'basePrice', snapshot } });
    expect(cellOf(input()).queryByTestId('product-edit-notice')).toBeNull();
  });

  it('N9 keeps the variation count in the same cell as the name input', () => {
    render(table(fakeController().edit, [twoVariants]));
    expect(cellOf(input()).getByTestId('product-variation-count').textContent).toBe('2 variations');
  });

  it('N10 shows activity in the Product cell while reading and saving', () => {
    const { setCell } = renderEditable();
    setCell({ ...idle, phase: 'reading' });
    expect(cellOf(input()).getByTestId('product-edit-busy')).toBeTruthy();
    setCell({ phase: 'saving', snapshot: fresh, notice: null });
    expect(cellOf(input()).getByTestId('product-edit-busy')).toBeTruthy();
  });

  it('N11 keeps the same column ids with both controllers', () => {
    const { edit } = fakeController();
    const { edit: nameEdit } = fakeController();
    const columns = productsScreenColumns(medusaProductTraits, { currency: 'EUR' }, { edit, nameEdit });
    expect(columns.map((column) => column.id)).toEqual(['image', 'name', 'stock', 'stockStatus', 'category', 'price', 'regularPrice', 'salePrice']);
  });

  it("N12 draws v2's 44 px outline button at rest and a growing textarea on press", () => {
    renderEditable();
    const button = row().getByTestId('product-edit-name');
    expect(findFiber(button, (fiber) => fiber.type === Button)?.memoizedProps?.variant).toBe('outline');
    expect(renderedClasses(button)).toEqual(expect.arrayContaining(['h-11', 'rounded-lg', 'border', 'justify-start']));
    const label = findFiber(row().getByText(medusaProductTraits.getName(doc)), (fiber) => fiber.type === Text);
    expect(String(label?.memoizedProps?.className).split(/\s+/)).toContain('font-bold');
    const name = input();
    expect(name.tagName).toBe('TEXTAREA');
    const textarea = findFiber(name, (fiber) => fiber.type === Textarea);
    expect(String(textarea?.memoizedProps?.className).split(/\s+/)).toEqual(expect.arrayContaining(['min-h-11', 'py-3', 'rounded-lg']));
  });

  it('N14 a blank name keeps the field open with its error', () => {
    const { edit } = renderEditable(fresh);
    const name = input();
    change(name, '   ');
    fireEvent.blur(name);
    expect(row().getByRole('textbox', { name: 'Name' })).toBe(name);
    expect(row().getByTestId('product-edit-error').textContent).toBe('Enter a name.');
    expect(edit.commit).not.toHaveBeenCalled();
  });

  it('N15 a saved name closes the field back to the button', () => {
    const { edit } = renderEditable(fresh);
    const name = input();
    change(name, 'Renamed');
    fireEvent.blur(name);
    expect(edit.commit).toHaveBeenCalledTimes(1);
    expect(row().queryByRole('textbox', { name: 'Name' })).toBeNull();
    expect(row().getByTestId('product-edit-name').getAttribute('role')).toBe('button');
  });

  it('N16 a pasted line break becomes one space', () => {
    const { edit } = renderEditable(fresh);
    const name = input();
    change(name, 'Two\r\nLines');
    expect(name.value).toBe('Two Lines');
    fireEvent.blur(name);
    expect(edit.commit).toHaveBeenCalledExactlyOnceWith(target, 'name', 'Two Lines');
  });

  it('N16b spaces around a line break go with it', () => {
    const { edit } = renderEditable(fresh);
    const name = input();
    change(name, 'Two \n Lines');
    expect(name.value).toBe('Two Lines');
    fireEvent.blur(name);
    expect(edit.commit).toHaveBeenCalledExactlyOnceWith(target, 'name', 'Two Lines');
  });

  it('N17 a failed read closes the field back to the button', () => {
    const { setCell } = renderEditable();
    setCell({ ...idle, phase: 'reading' });
    input();
    setCell(idle);
    expect(row().queryByRole('textbox', { name: 'Name' })).toBeNull();
    expect(row().getByTestId('product-edit-name').getAttribute('role')).toBe('button');
  });

  it("N18 the field's height is measured with the box collapsed", () => {
    let content = 194;
    Object.defineProperty(HTMLTextAreaElement.prototype, 'scrollHeight', {
      configurable: true,
      get(this: HTMLTextAreaElement) {
        return Math.max(content, (parseFloat(this.style.height) || 0) - 2);
      },
    });
    try {
      renderEditable(fresh);
      const name = input();
      change(name, 'A very long product name '.repeat(30));
      expect(name.style.height).toBe('194px');
      content = 20;
      change(name, 'Hat');
      expect(name.style.height).toBe('44px');
    } finally {
      Reflect.deleteProperty(HTMLTextAreaElement.prototype, 'scrollHeight');
    }
  });

  it('N19 a line break typed mid-name leaves the caret where the break was (web)', () => {
    renderEditable(fresh);
    const name = input();
    fireEvent.change(name, { target: { value: 'Fr\nesh', selectionStart: 3, selectionEnd: 3 } });
    expect(name.value).toBe('Fr esh');
    expect(name.selectionStart).toBe(3);
    expect(name.selectionEnd).toBe(3);
  });

  it('N20 a pasted multi-line chunk leaves the caret after it', () => {
    renderEditable(fresh);
    const name = input();
    fireEvent.change(name, { target: { value: 'Fr A \n B esh', selectionStart: 8, selectionEnd: 8 } });
    expect(name.value).toBe('Fr A B esh');
    expect(name.selectionStart).toBe(6);
    expect(name.selectionEnd).toBe(6);
  });
});
