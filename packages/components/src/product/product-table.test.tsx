import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Pressable, Text } from 'react-native';
import { ConnectorProvider } from '@tallyui/core';
import { medusaConnector } from '@tallyui/connector-medusa';
import { ProductTable, type ProductTableProps } from './product-table';
import { renderedClassName } from '../__tests__/fiber';
import { createTestConnector, wooDoc } from '../__tests__/helpers';
import { ChevronUpIcon, ChevronDownIcon } from '../ui';

const connector = createTestConnector('woo');
const items = [
  { ...wooDoc, id: 1, name: 'Item 10', regular_price: '10.00', sale_price: '', on_sale: false },
  { ...wooDoc, id: 2, name: 'Item 2', regular_price: '20.00', sale_price: '5.00', on_sale: true },
  { ...wooDoc, id: 3, name: 'Apple', regular_price: '8.00', sale_price: '', on_sale: false },
];
const table = (props: Partial<ProductTableProps> = {}) => (
  <ConnectorProvider connector={connector} traitContext={{ currency: 'USD' }}>
    <ProductTable items={items} {...props} />
  </ConnectorProvider>
);
const rowIds = () => screen.getAllByTestId(/^product-row-/).map((row) => row.getAttribute('data-testid'));
const glyph = (Icon: typeof ChevronUpIcon) => {
  const { container, unmount } = render(<Icon size={14} />);
  const html = container.querySelector('svg')?.innerHTML;
  unmount();
  return html;
};

afterEach(() => cleanup());

describe('ProductTable', () => {
  it('renders six default headers in order and one row per item', () => {
    render(table());
    expect(screen.getAllByRole('columnheader').map((head) => head.textContent))
      .toEqual(['Name', 'SKU', 'Barcode', 'Price', 'Stock', 'Category']);
    expect(rowIds()).toEqual(['product-row-1', 'product-row-2', 'product-row-3']);
    expect(screen.getAllByRole('cell')).toHaveLength(18);
  });

  it('V2: body cells centre vertically beside the thumbnail', () => {
    render(table({ showThumbnail: true, showAddButton: true, onSelect: () => {} }));
    const cells = within(screen.getByTestId('product-row-1')).getAllByRole('cell');
    expect(cells).toHaveLength(8);
    for (const cell of cells) expect(renderedClassName(cell)?.split(' ')).toContain('justify-center');
  });

  it('H11: with the thumbnail and the add button, all eight heads, image and Actions included, are v2\'s 44 px (h-11), not h-9', () => {
    render(table({ showThumbnail: true, showAddButton: true, onSelect: () => {} }));
    const heads = screen.getAllByRole('columnheader');
    expect(heads).toHaveLength(8);
    for (const head of heads) {
      const classes = renderedClassName(head)?.split(/\s+/);
      expect(classes).toContain('h-11');
      expect(classes).not.toContain('h-9');
    }
  });

  it('the Category column stays on one line with an ellipsis, as v2', () => {
    render(table({
      items: [items[0], items[1]],
      traits: { ...connector.traits.product,
        getCategoryNames: (doc) => doc.id === 1 ? ['Clothing', 'Hoodies & Sweatshirts', 'Accessories', 'Sale'] : [],
      },
    }));
    const categories = within(screen.getByTestId('product-row-1')).getByTestId('product-table-categories');
    expect(categories.textContent).toBe('Clothing, Hoodies & Sweatshirts, Accessories, Sale');
    expect(getComputedStyle(categories).textOverflow).toBe('ellipsis');
    expect(getComputedStyle(categories).whiteSpace).toBe('nowrap');
    const empty = within(screen.getByTestId('product-row-2')).getByTestId('product-table-categories');
    expect(empty.textContent).toBe('—');
    expect(getComputedStyle(empty).whiteSpace).toBe('nowrap');
  });

  it("uses a traits prop in place of the provider's for the Category column and its sort", () => {
    render(table({
      items: [{ ...items[0], categories: [{ name: 'Alpha' }] }, { ...items[1], categories: [{ name: 'Zeta' }] }],
      traits: { ...connector.traits.product, getCategoryNames: (doc) => [doc.id === 1 ? 'Zulu' : 'Bravo'] },
    }));
    expect(within(screen.getByTestId('product-row-1')).getAllByRole('cell')[5].textContent).toBe('Zulu');
    expect(within(screen.getByTestId('product-row-2')).getAllByRole('cell')[5].textContent).toBe('Bravo');
    expect(screen.queryAllByRole('cell', { name: /Alpha|Zeta/ })).toHaveLength(0);
    fireEvent.click(screen.getByTestId('product-table-sort-category'));
    expect(rowIds()).toEqual(['product-row-2', 'product-row-1']);
  });

  it("without a traits prop, the provider's traits are used", () => {
    render(table({ items: [{ ...items[0], categories: [{ name: 'Alpha' }, { name: 'Zeta' }] }] }));
    expect(screen.getAllByRole('cell')[5].textContent).toBe('Alpha, Zeta');
  });

  it('the sorted header text shrinks so the chevron stays in the cell', () => {
    render(table());
    fireEvent.click(screen.getByTestId('product-table-sort-name'));
    const header = within(screen.getByTestId('product-table-sort-name')).getByText('Name');
    expect(renderedClassName(header)?.split(' ')).toContain('shrink');
  });

  it('cycles Name through ascending, descending and original order', () => {
    expect(glyph(ChevronUpIcon)).not.toBe(glyph(ChevronDownIcon));
    const onSortChange = vi.fn();
    render(table({ items: [items[1], items[0], items[2]], onSortChange }));
    const button = screen.getByTestId('product-table-sort-name');
    const head = screen.getAllByRole('columnheader')[0];
    expect(button.getAttribute('aria-label')).toBe('Sort by Name');
    fireEvent.click(button);
    expect(rowIds()).toEqual(['product-row-3', 'product-row-2', 'product-row-1']);
    expect(head.getAttribute('aria-sort')).toBe('ascending');
    expect(button.textContent).toBe('Name');
    expect(screen.getByTestId('product-table-sort-name-asc').querySelector('svg')).toBeTruthy();
    expect(screen.getByTestId('product-table-sort-name-asc').querySelector('svg')?.innerHTML).toBe(glyph(ChevronUpIcon));
    expect(screen.queryByTestId('product-table-sort-name-desc')).toBeNull();
    fireEvent.click(button);
    expect(rowIds()).toEqual(['product-row-1', 'product-row-2', 'product-row-3']);
    expect(head.getAttribute('aria-sort')).toBe('descending');
    expect(button.textContent).toBe('Name');
    expect(screen.getByTestId('product-table-sort-name-desc').querySelector('svg')).toBeTruthy();
    expect(screen.getByTestId('product-table-sort-name-desc').querySelector('svg')?.innerHTML).toBe(glyph(ChevronDownIcon));
    expect(screen.queryByTestId('product-table-sort-name-asc')).toBeNull();
    fireEvent.click(button);
    expect(rowIds()).toEqual(['product-row-2', 'product-row-1', 'product-row-3']);
    expect(head.getAttribute('aria-sort')).toBe('none');
    expect(button.textContent).toBe('Name');
    expect(screen.queryByTestId('product-table-sort-name-asc')).toBeNull();
    expect(screen.queryByTestId('product-table-sort-name-desc')).toBeNull();
    expect(onSortChange.mock.calls).toEqual([
      [{ field: 'name', dir: 'asc' }], [{ field: 'name', dir: 'desc' }], [null],
    ]);
  });

  it('sorts by the resolved price, including a sale price', () => {
    render(table());
    fireEvent.click(screen.getByTestId('product-table-sort-price'));
    expect(rowIds()).toEqual(['product-row-2', 'product-row-3', 'product-row-1']);
  });

  it('sorts Stock by the provider stock overlay, not the raw document', () => {
    const docA = { id: 'a', title: 'Alpha', status: 'published', variants: [
      { id: 'variant-a', title: 'Alpha', sku: 'ALPHA', prices: [{ amount: 20, currency_code: 'eur' }],
        manage_inventory: true, inventory_items: [{ inventory_item_id: 'inv-a', required_quantity: 1,
          inventory: { location_levels: [{ stocked_quantity: 5, reserved_quantity: 0 }] } }] },
    ] };
    const docB = { id: 'b', title: 'Beta', status: 'published', variants: [
      { id: 'variant-b', title: 'Beta', sku: 'BETA', prices: [{ amount: 20, currency_code: 'eur' }],
        manage_inventory: true, inventory_items: [{ inventory_item_id: 'inv-b', required_quantity: 1,
          inventory: { location_levels: [{ stocked_quantity: 9, reserved_quantity: 0 }] } }] },
    ] };
    expect(medusaConnector.traits.product.getStock(docA).quantity).toBe(5);
    const overlay = new Map([['inv-a', [{ stocked_quantity: 20, reserved_quantity: 0 }]]]);
    render(
      <ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }} stockOverlay={overlay}>
        <ProductTable items={[docA, docB]} />
      </ConnectorProvider>,
    );
    fireEvent.click(screen.getByTestId('product-table-sort-stock'));
    expect(rowIds()).toEqual(['product-row-b', 'product-row-a']);
  });

  it('reports controlled sort presses but follows only the sort prop', () => {
    const onSortChange = vi.fn();
    const { rerender } = render(table({ sort: { field: 'name', dir: 'asc' }, onSortChange }));
    fireEvent.click(screen.getByTestId('product-table-sort-name'));
    expect(onSortChange).toHaveBeenCalledWith({ field: 'name', dir: 'desc' });
    expect(rowIds()).toEqual(['product-row-3', 'product-row-2', 'product-row-1']);
    rerender(table({ sort: { field: 'name', dir: 'desc' }, onSortChange }));
    expect(rowIds()).toEqual(['product-row-1', 'product-row-2', 'product-row-3']);
    rerender(table({ sort: null, onSortChange }));
    fireEvent.click(screen.getByTestId('product-table-sort-name'));
    expect(onSortChange).toHaveBeenLastCalledWith({ field: 'name', dir: 'asc' });
    expect(rowIds()).toEqual(['product-row-1', 'product-row-2', 'product-row-3']);
  });

  it('shows the sort without sorting items when sortItems is false', () => {
    render(table({ sort: { field: 'name', dir: 'asc' }, sortItems: false }));
    expect(rowIds()).toEqual(['product-row-1', 'product-row-2', 'product-row-3']);
    expect(screen.getAllByRole('columnheader')[0].getAttribute('aria-sort')).toBe('ascending');
    expect(screen.getByTestId('product-table-sort-name-asc')).toBeTruthy();
  });

  it('supports custom columns without a provider and leaves unsortable headers plain', () => {
    render(<ProductTable items={items} columns={[
      { id: 'name', header: 'Name', render: (doc) => <Text>{doc.name}</Text> },
    ]} />);
    expect(rowIds()).toHaveLength(3);
    expect(screen.queryByTestId('product-table-sort-name')).toBeNull();
    expect(screen.getByRole('columnheader').hasAttribute('aria-sort')).toBe(false);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('passes the pressed row document to onSelect', () => {
    const onSelect = vi.fn();
    render(table({ onSelect }));
    const row = screen.getByTestId('product-row-2');
    expect(row.getAttribute('role')).toBe('row');
    fireEvent.click(row);
    expect(onSelect).toHaveBeenCalledWith(items[1]);
  });

  it('hides unsellable products unless showUnsellable is set', () => {
    const docs = [items[0], { ...items[1], status: 'draft' }];
    const { rerender } = render(table({ items: docs }));
    expect(rowIds()).toEqual(['product-row-1']);
    rerender(table({ items: docs, showUnsellable: true }));
    expect(rowIds()).toEqual(['product-row-1', 'product-row-2']);
  });

  it('FP1: places the filters before the first column header by default', () => {
    render(table({ filterSlot: <Text testID="filters">Filters</Text> }));
    const filters = screen.getByTestId('filters');
    const [firstHeader] = screen.getAllByRole('columnheader');
    expect(filters.compareDocumentPosition(firstHeader) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('FP2: places belowHeader filters between the last column header and the first row', () => {
    render(table({ filterPlacement: 'belowHeader', filterSlot: <Text testID="filters">Filters</Text> }));
    const filters = screen.getByTestId('filters');
    const headers = screen.getAllByRole('columnheader');
    const [firstRow] = screen.getAllByTestId(/^product-row-/);
    expect(headers[headers.length - 1].compareDocumentPosition(filters) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(filters.compareDocumentPosition(firstRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const cell = filters.closest('[role="cell"]');
    const row = filters.closest('[role="row"]');
    expect(cell).not.toBeNull();
    expect(cell?.parentElement).toBe(row);
    expect(row?.parentElement?.getAttribute('role')).toBe('rowgroup');
    expect(row?.parentElement?.parentElement).toBe(screen.getByRole('table'));
  });

  it('FP5: the belowHeader band is tinted muted, the top placement is not', () => {
    render(table({ filterPlacement: 'belowHeader', filterSlot: <Text testID="filters">Filters</Text> }));
    const band = screen.getByTestId('filters').closest('[role="rowgroup"]');
    expect(band).not.toBeNull();
    const classes = renderedClassName(band!)?.split(' ');
    expect(classes).toContain('bg-muted');
    expect(classes).toContain('py-1.5');

    cleanup();
    render(table({ filterSlot: <Text testID="filters">Filters</Text> }));
    let wrapper = screen.getByTestId('filters').parentElement;
    while (wrapper && !renderedClassName(wrapper)?.split(' ').includes('pb-2')) wrapper = wrapper.parentElement;
    expect(wrapper).not.toBeNull();
    expect(renderedClassName(wrapper!)?.split(' ')).not.toContain('bg-muted');
  });

  it('FP3: keeps belowHeader filters visible in the empty state', () => {
    render(table({ items: [], emptyState: <Text testID="empty">No products</Text>, filterPlacement: 'belowHeader',
      filterSlot: <Text testID="filters">Filters</Text> }));
    expect(screen.getByTestId('filters')).toBeTruthy();
    const headers = screen.getAllByRole('columnheader');
    const filters = screen.getByTestId('filters');
    expect(headers[headers.length - 1].compareDocumentPosition(filters) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(filters.compareDocumentPosition(screen.getByTestId('empty')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('FP4: places belowHeader filters between the last column header and the first skeleton row', () => {
    render(table({ items: [], loading: true, filterPlacement: 'belowHeader', filterSlot: <Text testID="filters">Filters</Text> }));
    const filters = screen.getByTestId('filters');
    const headers = screen.getAllByRole('columnheader');
    const [first] = screen.getAllByTestId('product-table-skeleton-row');
    expect(first).toBeDefined();
    expect(headers[headers.length - 1].compareDocumentPosition(filters) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(filters.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('mounts fewer than 200 rows initially for 2,000 items', () => {
    render(<ProductTable items={Array.from({ length: 2000 }, (_, i) => ({ id: 'p' + i }))}
      columns={[{ id: 'id', header: 'ID', render: (doc) => <Text>{doc.id}</Text> }]} />);
    expect(screen.queryAllByTestId(/^product-row-/).length).toBeLessThan(200);
    expect(screen.getByTestId('product-row-p0')).toBeDefined();
  });
});

describe('ProductTable empty state', () => {
  const emptyState = <Text>No products</Text>;

  it('T1: draws the empty state inside the table after the last column header', () => {
    render(table({ items: [], emptyState }));
    const grid = within(screen.getByRole('table'));
    const headers = grid.getAllByRole('columnheader');
    expect(headers).toHaveLength(6);
    const body = grid.getByTestId('product-table-empty');
    expect(body.getAttribute('role')).toBe('rowgroup');
    const row = within(body).getByRole('row');
    const cell = within(row).getByRole('cell');
    const message = within(cell).getByText('No products');
    expect(headers[headers.length - 1].compareDocumentPosition(message) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const view of [body, row, cell]) expect(renderedClassName(view)?.split(' ')).toContain('flex-1');
    expect(renderedClassName(row)?.split(' ')).toContain('flex-row');
  });

  it('T2: keeps the sorted header, arrow and sort action with no rows', () => {
    const onSortChange = vi.fn();
    render(table({ items: [], emptyState, sort: { field: 'name', dir: 'asc' }, onSortChange }));
    const head = screen.getByTestId('product-table-head-name');
    expect(head.getAttribute('aria-sort')).toBe('ascending');
    const arrow = within(head).getByTestId('product-table-sort-name-asc');
    expect(arrow.querySelector('svg')?.innerHTML).toBe(glyph(ChevronUpIcon));
    fireEvent.click(within(head).getByRole('button'));
    expect(onSortChange).toHaveBeenCalledWith({ field: 'name', dir: 'desc' });
  });

  it('T3: keeps the headers above the empty state when all products are hidden as unsellable', () => {
    render(table({ items: [{ ...items[0], status: 'draft' }], emptyState }));
    const grid = within(screen.getByRole('table'));
    const headers = grid.getAllByRole('columnheader');
    expect(headers).toHaveLength(6);
    const message = within(grid.getByTestId('product-table-empty')).getByText('No products');
    expect(headers[headers.length - 1].compareDocumentPosition(message) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByTestId('product-row-1')).toBeNull();
  });

  it.each([undefined, false, ''])('T4: keeps only the headers for emptyState %j', (value) => {
    render(table({ items: [], emptyState: value }));
    expect(screen.getAllByRole('columnheader')).toHaveLength(6);
    expect(screen.queryByTestId('product-table-empty')).toBeNull();
    expect(screen.getAllByRole('rowgroup')).toHaveLength(1);
  });

  it('T5: keeps the belowHeader filter in place with its state as rows disappear and return', () => {
    function Filter() {
      const [active, setActive] = useState(false);
      return <Pressable onPress={() => setActive(true)}><Text>{active ? 'Active' : 'Filters'}</Text></Pressable>;
    }
    const props = { emptyState, filterPlacement: 'belowHeader' as const, filterSlot: <Filter /> };
    const { rerender } = render(table(props));
    fireEvent.click(screen.getByText('Filters'));
    rerender(table({ ...props, items: [] }));
    const grid = within(screen.getByRole('table'));
    const headers = grid.getAllByRole('columnheader');
    const filter = grid.getByText('Active');
    expect(headers[headers.length - 1].compareDocumentPosition(filter) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(filter.compareDocumentPosition(grid.getByText('No products')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    rerender(table(props));
    expect(screen.getByText('Active')).toBeDefined();
    expect(screen.getByTestId('product-row-1')).toBeDefined();
  });

  it('T6: draws top filters before the headers and empty state', () => {
    render(table({ items: [], emptyState, filterPlacement: 'top', filterSlot: <Text>Filters</Text> }));
    const headers = screen.getAllByRole('columnheader');
    expect(screen.getByText('Filters').compareDocumentPosition(headers[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(headers[headers.length - 1].compareDocumentPosition(screen.getByText('No products')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each(['list', 'auto'] as const)('T7: %s keeps belowHeader filters above the empty state without headers on a phone', (layout) => {
    render(table({ testID: 'products', items: [], layout, emptyState, filterPlacement: 'belowHeader', filterSlot: <Text>Filters</Text> }));
    if (layout === 'auto') {
      const root = screen.getByTestId('products') as HTMLElement & { __reactLayoutHandler: (event: unknown) => void };
      act(() => root.__reactLayoutHandler({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 600 } } }));
    }
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('columnheader')).toBeNull();
    expect(screen.queryByTestId('product-table-list')).toBeNull();
    expect(screen.getByText('Filters').compareDocumentPosition(screen.getByText('No products')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('ProductTable row extras', () => {
  const heads = () => screen.getAllByRole('columnheader');
  const hoodie = { id: 'hoodie', title: 'Hoodie', status: 'published', variants: ['S', 'M'].map((size) => (
    { id: 'hoodie-' + size, title: size, sku: 'HOODIE-' + size, prices: [{ amount: 30, currency_code: 'eur' }], manage_inventory: false })) };

  it('renders the existing table when neither flag is set', () => {
    render(table({ onSelect: vi.fn() }));
    expect(screen.queryAllByTestId(/^product-row-add-/)).toHaveLength(0);
    expect(heads().map((head) => head.getAttribute('aria-label'))).toEqual(Array(6).fill(null));
    expect(heads().map((head) => head.textContent)).toEqual(['Name', 'SKU', 'Barcode', 'Price', 'Stock', 'Category']);
  });

  it('leads each row with the product image or its initial tile under showThumbnail', () => {
    render(table({ items: [items[0], { ...items[2], images: [] }], showThumbnail: true }));
    expect(heads()).toHaveLength(7);
    expect([heads()[0].getAttribute('aria-label'), heads()[0].textContent]).toEqual(['Image', '']);
    const [image, tile] = ['product-row-1', 'product-row-3'].map((id) => within(screen.getByTestId(id)).getAllByRole('cell')[0]);
    expect(image.querySelector('img')).not.toBeNull();
    expect(within(tile).getByRole('img', { name: 'Apple' }).textContent).toBe('A');
  });

  it('ends each row with Add to cart, which calls onSelect once with its item', () => {
    const onSelect = vi.fn();
    render(table({ onSelect, showAddButton: true }));
    expect(heads().at(-1)!.getAttribute('aria-label')).toBe('Actions');
    expect(items.map((item) => screen.getByTestId('product-row-add-' + item.id).getAttribute('aria-label'))).toEqual(Array(3).fill('Add to cart'));
    fireEvent.click(screen.getByTestId('product-row-add-2'));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(items[1]);
  });

  it('labels the button Variations for a product with two variants', () => {
    const onSelect = vi.fn();
    render(
      <ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}>
        <ProductTable items={[hoodie]} onSelect={onSelect} showAddButton />
      </ConnectorProvider>,
    );
    const button = screen.getByTestId('product-row-add-hoodie');
    expect(button.getAttribute('aria-label')).toBe('Variations');
    fireEvent.click(button);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(hoodie);
  });

  it('draws no add button without onSelect', () => {
    render(table({ showAddButton: true }));
    expect(screen.queryAllByTestId(/^product-row-add-/)).toHaveLength(0);
    expect(heads()).toHaveLength(6);
  });

  it('shows the cart count in place of the + and adds on press', () => {
    const onSelect = vi.fn();
    render(table({ onSelect, showAddButton: true, cartQuantity: (doc) => (doc.id === 2 ? 3 : 0) }));
    expect(screen.getByTestId('product-row-in-cart-2').textContent).toBe('3');
    expect(screen.getByTestId('product-row-add-2').getAttribute('aria-label')).toBe('In cart: 3');
    expect(screen.getByTestId('product-row-add-1').getAttribute('aria-label')).toBe('Add to cart');
    expect(screen.queryByTestId('product-row-in-cart-1')).toBeNull();
    fireEvent.click(screen.getByTestId('product-row-add-2'));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(items[1]);
  });

  it('keeps the > and no count for a product with variants', () => {
    render(
      <ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}>
        <ProductTable items={[hoodie]} onSelect={vi.fn()} showAddButton cartQuantity={() => 2} />
      </ConnectorProvider>,
    );
    expect(screen.getByTestId('product-row-add-hoodie').getAttribute('aria-label')).toBe('Variations');
    expect(screen.queryByTestId('product-row-in-cart-hoodie')).toBeNull();
  });

  it('draws no count without the add column', () => {
    render(table({ onSelect: vi.fn(), cartQuantity: () => 3 }));
    expect(screen.queryAllByTestId(/^product-row-in-cart-/)).toHaveLength(0);
  });

  it('T1: expansion is off without the props or without thumbnails', () => {
    const { rerender } = render(
      <ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}>
        <ProductTable items={[hoodie]} showThumbnail onSelect={vi.fn()} />
      </ConnectorProvider>,
    );
    expect(screen.queryByTestId('product-row-expand-hoodie')).toBeNull();
    expect(screen.queryByTestId('product-row-expanded-hoodie')).toBeNull();
    const cell = within(screen.getByTestId('product-row-hoodie')).getAllByRole('cell')[0];
    expect(within(cell).queryByRole('button')).toBeNull();
    rerender(<ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}>
      <ProductTable items={[hoodie]} onSelect={vi.fn()} isExpanded={() => true} onToggleExpand={vi.fn()}
        renderExpanded={() => <Text>Variants</Text>} />
    </ConnectorProvider>);
    expect(screen.queryByTestId('product-row-expand-hoodie')).toBeNull();
    expect(screen.queryByTestId('product-row-expanded-hoodie')).toBeNull();
  }, 20_000);

  it('T2: the thumbnail toggles expansion without selecting the product', () => {
    const onSelect = vi.fn(), onToggleExpand = vi.fn();
    const view = (expanded: boolean) => <ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}>
      <ProductTable items={[hoodie]} showThumbnail onSelect={onSelect} onToggleExpand={onToggleExpand}
        isExpanded={() => expanded} renderExpanded={() => <Text testID="hoodie-variants">Variants</Text>} />
    </ConnectorProvider>;
    const { rerender } = render(view(false));
    const toggle = screen.getByTestId('product-row-expand-hoodie');
    expect(toggle.getAttribute('aria-label')).toBe('Show variations');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByTestId('product-row-expanded-hoodie')).toBeNull();
    fireEvent.click(toggle);
    expect(onToggleExpand).toHaveBeenCalledExactlyOnceWith(hoodie);
    expect(onSelect).not.toHaveBeenCalled();
    rerender(view(true));
    expect(screen.getByTestId('product-row-expand-hoodie').getAttribute('aria-expanded')).toBe('true');
    expect(within(screen.getByTestId('product-row-expanded-hoodie')).getByTestId('hoodie-variants')).toBeTruthy();
    rerender(view(false));
    expect(screen.queryByTestId('product-row-expanded-hoodie')).toBeNull();
  }, 20_000);

  it('T3: a simple product gets no toggle or expanded block', () => {
    render(table({ items, showThumbnail: true, onSelect: vi.fn(), isExpanded: () => true,
      onToggleExpand: vi.fn(), renderExpanded: () => <Text>Body</Text> }));
    expect(screen.queryAllByTestId(/^product-row-expand/)).toHaveLength(0);
    expect(screen.queryByText('Body')).toBeNull();
  });

  describe('variationsButton', () => {
    const tee = { ...hoodie, id: 'tee', title: 'Tee', variants: ['S', 'M', 'L'].map((size) => ({ ...hoodie.variants[0], id: 'tee-' + size })) };
    const view = (props: Partial<ProductTableProps> & { expanded?: boolean } = {}) => {
      const { expanded = false, ...rest } = props;
      return <ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}>
        <ProductTable items={[tee]} variationsButton onToggleExpand={vi.fn()} isExpanded={() => expanded}
          renderExpanded={() => <Text testID="tee-variants">Variants</Text>} {...rest} />
      </ConnectorProvider>;
    };

    it('V1: a product with 3 variants shows "3 variations", collapsed', () => {
      render(view({ showThumbnail: true }));
      const button = screen.getByTestId('product-row-variations-tee');
      expect(button.textContent).toBe('3 variations');
      expect(button.getAttribute('aria-expanded')).toBe('false');
    }, 20_000);

    it('V2: a press toggles expansion, never selects, and reflects aria-expanded', () => {
      const onSelect = vi.fn(), onToggleExpand = vi.fn();
      const { rerender } = render(view({ showThumbnail: true, onSelect, onToggleExpand }));
      fireEvent.click(screen.getByTestId('product-row-variations-tee'));
      expect(onToggleExpand).toHaveBeenCalledExactlyOnceWith(tee);
      expect(onSelect).not.toHaveBeenCalled();
      rerender(view({ showThumbnail: true, onSelect, onToggleExpand, expanded: true }));
      expect(screen.getByTestId('product-row-variations-tee').getAttribute('aria-expanded')).toBe('true');
      expect(within(screen.getByTestId('product-row-expanded-tee')).getByTestId('tee-variants')).toBeTruthy();
    }, 20_000);

    it('V3: off by default, the row stays as it is', () => {
      render(view({ showThumbnail: true, variationsButton: undefined, onSelect: vi.fn() }));
      expect(screen.queryAllByTestId(/^product-row-variations-/)).toHaveLength(0);
      const cells = within(screen.getByTestId('product-row-tee')).getAllByRole('cell');
      expect(cells).toHaveLength(7);
      expect(cells[1].textContent).toBe('Tee');
      expect(screen.getByTestId('product-row-expand-tee')).toBeTruthy();
    }, 20_000);

    it('V4: without showThumbnail the button shows and expands the row', () => {
      const onToggleExpand = vi.fn();
      const { rerender } = render(view({ onToggleExpand }));
      expect(screen.queryByTestId('product-row-expand-tee')).toBeNull();
      fireEvent.click(screen.getByTestId('product-row-variations-tee'));
      expect(onToggleExpand).toHaveBeenCalledExactlyOnceWith(tee);
      rerender(view({ onToggleExpand, expanded: true }));
      expect(screen.getByTestId('product-row-expanded-tee')).toBeTruthy();
      expect(screen.getByTestId('product-row-expanded-tee').style.paddingLeft).toBe('0px');
    }, 20_000);

    it('V5: a product with 1 variant gets no button', () => {
      render(view({ items: [{ ...tee, variants: tee.variants.slice(0, 1) }] }));
      expect(screen.queryAllByTestId(/^product-row-variations-/)).toHaveLength(0);
    });
  });
});

describe('ProductTable loading', () => {
  it('loading with no items draws the header and one line placeholder per column per row', () => {
    render(table({ items: [], loading: true, emptyState: <Text>Nothing here</Text> }));
    expect(screen.getAllByRole('columnheader').map((head) => head.textContent))
      .toEqual(['Name', 'SKU', 'Barcode', 'Price', 'Stock', 'Category']);
    expect(screen.queryByText('Nothing here')).toBeNull();
    const [first] = screen.getAllByTestId('product-table-skeleton-row');
    const cells = within(first).getAllByRole('cell');
    expect(cells).toHaveLength(6);
    for (const cell of cells) expect(cell.querySelectorAll('[aria-busy="true"]')).toHaveLength(1);
    expect(screen.getByLabelText('Loading').getAttribute('aria-busy')).toBe('true');
  });

  it('V1: skeleton cells centre vertically, with the thumbnail', () => {
    render(table({ items: [], loading: true, showThumbnail: true, showAddButton: true, onSelect: () => {} }));
    const [row] = screen.getAllByTestId('product-table-skeleton-row');
    const cells = within(row).getAllByRole('cell');
    expect(cells).toHaveLength(8);
    for (const cell of cells) expect(renderedClassName(cell)?.split(' ')).toContain('justify-center');
  });

  it('loading with items draws the items', () => {
    render(table({ loading: true }));
    expect(rowIds()).toEqual(['product-row-1', 'product-row-2', 'product-row-3']);
    expect(screen.queryAllByTestId('product-table-skeleton-row')).toHaveLength(0);
  });

  it('K1: skeleton rows fill a 480 px body at 48 px each', () => {
    render(table({ items: [], loading: true }));
    const node = screen.getByLabelText('Loading') as HTMLElement & { __reactLayoutHandler: (event: unknown) => void };
    act(() => node.__reactLayoutHandler({ nativeEvent: { layout: { x: 0, y: 0, width: 800, height: 480 } } }));
    const rows = screen.getAllByTestId('product-table-skeleton-row');
    expect(rows).toHaveLength(10);
    expect(rows[0].style.minHeight).toBe('48px');
  });

  it('K2: with the thumbnail, a skeleton row is the image plus 13 px', () => {
    render(table({ items: [], loading: true, showThumbnail: true }));
    const node = screen.getByLabelText('Loading') as HTMLElement & { __reactLayoutHandler: (event: unknown) => void };
    act(() => node.__reactLayoutHandler({ nativeEvent: { layout: { x: 0, y: 0, width: 800, height: 480 } } }));
    const rows = screen.getAllByTestId('product-table-skeleton-row');
    expect(rows).toHaveLength(7);
    expect(rows[0].style.minHeight).toBe('69px');
  });
});

describe('ProductTable phone row price', () => {
  it('PHONE-ROW-SALE-TAG: a phone row draws the struck regular price before the sale price; the was words are only for a screen reader', () => {
    render(table({ layout: 'list' }));
    const row = screen.getByTestId('product-row-2');
    const struck = within(row).getByText('$20.00');
    expect(struck.style.textDecoration).toContain('line-through');
    // A screen reader skips the struck price and hears the sale price, then the visually hidden "(was …)".
    expect(struck.getAttribute('aria-hidden')).toBe('true');
    expect(row.textContent).toMatch(/\$20\.00 \$5\.00 \(was \$20\.00\)/);
    expect(within(row).getByText('(was $20.00)').style.position).toBe('absolute');
  });

  it('PHONE-ROW-WAS-PRICE: the table Price column still draws the was price', () => {
    render(table());
    const row = screen.getByTestId('product-row-2');
    expect(row.textContent).toMatch(/5\.00/);
    expect(row.textContent).toMatch(/\(was [^)]*20\.00\)/);
  });
});
