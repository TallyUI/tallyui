import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { ConnectorProvider, type ProductEditSnapshot, type ProductEditTarget } from '@tallyui/core';
import { medusaConnector } from '@tallyui/connector-medusa';
import type { ProductEditCell, ProductEditController } from '@tallyui/pos';
import { ProductTable } from '../product/product-table';
import { useProductsScreenColumns } from '../product/products-screen-columns';

vi.mock('../product/keypad-cells', () => ({ KEYPAD_CELLS: false }));

const baseOnly = { id: 'tracked', title: 'Tracked', status: 'published', variants: [{ id: 'grey', title: 'Grey', sku: 'GREY',
  prices: [{ amount: 20, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 52 }] };
const priced = { ...baseOnly, variants: [{ id: 'grey', title: 'Grey', sku: 'GREY', calculated_price: {
  currency_code: 'eur', original_amount: 20, calculated_amount: 20, is_original_price_tax_inclusive: true,
  is_calculated_price_tax_inclusive: true, calculated_price: { price_list_type: null },
} }] };
const onSale = { ...priced, variants: [{ ...priced.variants[0], calculated_price: {
  ...priced.variants[0].calculated_price, calculated_amount: 16,
  is_calculated_price_tax_inclusive: false, calculated_price: { price_list_type: 'sale' },
} }] };
const target = { productId: baseOnly.id, variantId: 'grey' };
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

function Table({ doc, edit }: { doc: unknown; edit: ProductEditController }) {
  return <ProductTable items={[doc]} columns={useProductsScreenColumns({ edit })} />;
}
const table = (doc: unknown, edit: ProductEditController) => <ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}>
  <Table doc={doc} edit={edit} />
</ConnectorProvider>;
function renderEditable(doc: unknown, snapshot?: ProductEditSnapshot) {
  const { edit, states } = fakeController();
  if (snapshot) states.set(target.productId, { phase: 'open', snapshot, notice: null });
  const { rerender } = render(table(doc, edit));
  return { setCell(cell: ProductEditCell) { states.set(target.productId, cell); rerender(table(doc, edit)); } };
}
const row = () => within(screen.getByTestId('product-row-tracked'));
const input = (name: string) => row().getByRole<HTMLInputElement>('textbox', { name });
const cellOf = (element: HTMLElement) => within(element.closest<HTMLElement>('[role="cell"]')!);
const regularHint = () => cellOf(input('Regular price')).queryByTestId('product-edit-basis');
const saleHint = () => cellOf(input('Sale price')).queryByTestId('product-edit-basis');

afterEach(cleanup);

describe('Products screen inline price basis', () => {
  it('B1 shows no hint for matching currencies without a displayed tax flag', () => {
    renderEditable(baseOnly, { basePrice });
    expect(regularHint()).toBeNull();
  });

  it('B2 names a different currency on the regular field but not the locked sale field', () => {
    const { setCell } = renderEditable(baseOnly);
    const sale = cellOf(input('Sale price'));
    setCell({ phase: 'open', snapshot: { basePrice: { ...basePrice, currency: 'USD' } }, notice: null });
    expect(regularHint()?.textContent).toBe('Price in USD');
    expect(sale.getByTestId('product-edit-locked')).toBeTruthy();
    expect(sale.queryByTestId('product-edit-basis')).toBeNull();
  });

  it('B3 ignores currency case and an unspecified display tax basis', () => {
    renderEditable(baseOnly, { basePrice: { ...basePrice, currency: 'eur', taxInclusive: true } });
    expect(regularHint()).toBeNull();
  });

  it('B4 names the writable tax basis when only tax differs', () => {
    renderEditable(priced, { basePrice });
    expect(regularHint()?.textContent).toBe('Price before tax');
  });

  it('B5 shows no hint for matching currencies and explicit tax flags', () => {
    renderEditable(priced, { basePrice: { ...basePrice, taxInclusive: true } });
    expect(regularHint()).toBeNull();
  });

  it('B6 names both differences in one line', () => {
    renderEditable(priced, { basePrice: { ...basePrice, currency: 'USD' } });
    expect(regularHint()?.textContent).toBe('Price in USD, before tax');
  });

  it('B7 compares a blank sale field to the current price', () => {
    renderEditable(baseOnly, { basePrice, salePrice: { amount: null, currency: 'USD', taxInclusive: false } });
    expect(saleHint()?.textContent).toBe('Price in USD');
    expect(regularHint()).toBeNull();
  });

  it('B8 hides a snapshot basis while reading and shows it while saving', () => {
    const { setCell } = renderEditable(baseOnly);
    const snapshot = { basePrice: { ...basePrice, currency: 'USD' } };
    setCell({ phase: 'reading', snapshot, notice: null });
    expect(regularHint()).toBeNull();
    setCell({ phase: 'saving', snapshot, notice: null });
    expect(regularHint()?.textContent).toBe('Price in USD');
  });

  it('B9 shows no hint in either idle price field, even with a snapshot', () => {
    const { setCell } = renderEditable(priced);
    setCell({ phase: 'idle', snapshot: {
      basePrice: { ...basePrice, currency: 'USD' }, salePrice: { amount: null, currency: 'USD', taxInclusive: false },
    }, notice: null });
    expect(regularHint()).toBeNull();
    expect(saleHint()).toBeNull();
  });

  it('B10 shows no hint in a read-only row', () => {
    const { edit } = fakeController();
    edit.targetOf.mockReturnValue(null);
    render(table(baseOnly, edit));
    expect(row().queryByTestId('product-edit-basis')).toBeNull();
  });

  it('B11 compares the regular field with the price a sale replaces', () => {
    const { setCell } = renderEditable(onSale, { basePrice: { ...basePrice, taxInclusive: true } });
    expect(regularHint()).toBeNull();
    setCell({ phase: 'open', snapshot: { basePrice }, notice: null });
    expect(regularHint()?.textContent).toBe('Price before tax');
  });
});
