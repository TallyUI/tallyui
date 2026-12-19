import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { medusaConnector } from '@tallyui/connector-medusa';
import { ConnectorProvider } from '@tallyui/core';
import { Catalogue } from '../sale/catalogue';
import type { CategoryNavProps, ProductGrid } from '../product';
import { renderedClasses, renderedClassName, renderedProp } from './fiber';

vi.mock('../product', () => ({
  CategoryNav: ({ categories, selectedId, onSelect }: CategoryNavProps) => (
    <div data-testid="category-nav">
      {categories.map(({ id, name }) => (
        <button key={id} data-testid={`category-${id}`} aria-pressed={selectedId === id} onClick={() => onSelect(id)}>{name}</button>
      ))}
    </div>
  ),
  ProductGrid: ({ items, renderItem, emptyState, numColumns }: ComponentProps<typeof ProductGrid>) => (
    <div data-testid="grid" data-columns={numColumns}>
      {items.length ? items.map((item: { id: string }, index: number) => <div key={item.id}>{renderItem(item, index)}</div>) : emptyState}
    </div>
  ),
  ProductTable: ({ items }: { items: { title?: string }[] }) => (
    <div data-testid="table">{items.map((item) => <span key={item.title}>{item.title}</span>)}</div>
  ),
  ProductImage: () => null,
  ProductTitle: ({ doc }: { doc: { title?: ReactNode } }) => <span>{doc.title}</span>,
  ProductPrice: () => null,
  ProductStockBadge: () => null,
}));
vi.mock('../input', () => ({
  SearchInput: ({ value, onChangeText, placeholder }: { value: string; onChangeText: (text: string) => void; placeholder?: string }) => (
    <input value={value} placeholder={placeholder} onChange={(event) => onChangeText(event.target.value)} />
  ),
}));
// The window Catalogue reads for its phone boundary, set per test as catalogue-search-cap.test.tsx does.
const dimensions = { width: 1280, height: 800, scale: 1, fontScale: 1 };
vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(), useWindowDimensions: () => dimensions,
}));
vi.mock('../ui', async (importOriginal) => ({
  ...await importOriginal<typeof import('../ui')>(),
  VStack: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));

const traits = medusaConnector.traits.product;
const categories = [{ id: 'pcat_hats', name: 'Hats' }, { id: 'pcat_shirts', name: 'Shirts' }];
const products = [
  { id: 'hat', title: 'Blue Hat', status: 'published', categories: [categories[0]], variants: [
    { id: 'hat-one', title: 'One size', sku: 'LARGE-CODE', barcode: '111',
      prices: [{ amount: 10, currency_code: 'eur' }], manage_inventory: false },
  ] },
  { id: 'shirt', title: 'Red Shirt', status: 'published', categories: [categories[1]], variants: [
    { id: 'small', title: 'Small', sku: 'SHIRT-S', barcode: '222',
      prices: [{ amount: 20, currency_code: 'eur' }], manage_inventory: false },
    { id: 'large', title: 'Large', sku: 'SHIRT-L', barcode: 'LARGE-CODE',
      prices: [{ amount: 25, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 0 },
  ] },
  { id: 'both', title: 'Hat and Shirt', status: 'published', categories, variants: [
    { id: 'both-one', title: 'One size', prices: [{ amount: 30, currency_code: 'eur' }], manage_inventory: false },
  ] },
];
const props = { products, traits, currency: 'EUR', onSelect: vi.fn(), lastSyncedAt: null, showCategoryNav: true };

afterEach(() => { cleanup(); Object.assign(dimensions, { width: 1280, height: 800 }); });

describe('Catalogue category browse', () => {
  it('T6: fills All products and tints each category by id', () => {
    render(<Catalogue {...props} categoryBrowse="tiles" />);
    const allFace = renderedClassName(screen.getByTestId('category-tile-all-face'));
    expect(allFace).toContain('bg-primary');
    expect(allFace).not.toContain('bg-primary/10');
    expect(renderedClassName(screen.getByTestId('category-tile-pcat_hats-face'))).toContain('bg-tile-tint-3');
    expect(renderedClassName(screen.getByTestId('category-tile-pcat_shirts-face'))).toContain('bg-tile-tint-0');
  });

  it('T7: keeps the category tint on the level-parent tile', () => {
    render(<Catalogue {...props} categoryBrowse="tiles" />);
    fireEvent.click(screen.getByTestId('category-tile-pcat_hats'));
    expect(renderedClassName(screen.getByTestId('category-level-parent-face'))).toContain('bg-tile-tint-3');
  });

  it('keeps the chips by default', () => {
    render(<Catalogue {...props} />);
    expect(screen.getByTestId('category-nav')).toBeTruthy();
    expect(screen.queryByTestId('category-browse')).toBeNull();
  });

  it('opens on the tiles: All products first with no count, then each category with its count', () => {
    render(<Catalogue {...props} categoryBrowse="tiles" />);
    expect(screen.queryByTestId('category-nav')).toBeNull();
    expect(screen.queryByTestId('grid')).toBeNull();
    const tiles = within(screen.getByTestId('category-browse')).getAllByRole('button');
    expect(tiles.map((tile) => tile.getAttribute('data-testid')))
      .toEqual(['category-tile-all', 'category-tile-pcat_hats', 'category-tile-pcat_shirts']);
    expect(tiles[0].textContent).toBe('All products');
    expect(within(tiles[1]).getByText('2 products')).toBeTruthy();
    expect(within(tiles[2]).getByText('2 products')).toBeTruthy();
  });

  it('shows a category picture from the categories prop', () => {
    render(<Catalogue {...props} categoryBrowse="tiles"
      categories={[{ ...categories[0], imageUrl: 'https://example.test/hats.jpg' }, categories[1]]} />);
    const hats = within(screen.getByTestId('category-tile-pcat_hats'));
    expect(hats.getByTestId('category-tile-pcat_hats-image')).toBeTruthy();
    expect(screen.getByTestId('category-tile-pcat_hats').querySelector('img')?.getAttribute('src')).toBe('https://example.test/hats.jpg');
    const shirts = within(screen.getByTestId('category-tile-pcat_shirts'));
    expect(shirts.queryByTestId('category-tile-pcat_shirts-image')).toBeNull();
    expect(shirts.queryByTestId('category-tile-pcat_shirts-fallback')).toBeNull();
  });

  it('opens a category under the crumb and goes back', () => {
    const onStateChange = vi.fn();
    render(<Catalogue {...props} categoryBrowse="tiles" onStateChange={onStateChange} />);
    fireEvent.click(screen.getByTestId('category-tile-pcat_hats'));
    expect(within(screen.getByTestId('grid')).getAllByTestId(/^product-tile-/).map((tile) => tile.getAttribute('data-testid')))
      .toEqual(['product-tile-Blue Hat', 'product-tile-Hat and Shirt']);
    const crumb = within(screen.getByTestId('category-crumb'));
    expect(crumb.getByText('Categories')).toBeTruthy();
    expect(crumb.getByText('Hats')).toBeTruthy();
    expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({ categoryId: 'pcat_hats' }));
    fireEvent.click(screen.getByTestId('category-crumb-root'));
    expect(screen.getByTestId('category-browse')).toBeTruthy();
    expect(screen.queryByTestId('category-crumb')).toBeNull();
    expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({ categoryId: null }));
  });

  it('opens All products under the crumb', () => {
    render(<Catalogue {...props} categoryBrowse="tiles" />);
    fireEvent.click(screen.getByTestId('category-tile-all'));
    expect(within(screen.getByTestId('grid')).getAllByTestId(/^product-tile-/).map((tile) => tile.getAttribute('data-testid')))
      .toEqual(['product-tile-Blue Hat', 'product-tile-Red Shirt', 'product-tile-Hat and Shirt']);
    expect(within(screen.getByTestId('category-crumb')).getByText('All products')).toBeTruthy();
    fireEvent.click(screen.getByTestId('category-crumb-root'));
    expect(screen.getByTestId('category-browse')).toBeTruthy();
    expect(screen.queryByTestId('category-crumb')).toBeNull();
  });

  it('searches every product from the root', () => {
    render(<Catalogue {...props} categoryBrowse="tiles" />);
    fireEvent.change(screen.getByPlaceholderText('Search products'), { target: { value: 'hat' } });
    expect(screen.queryByTestId('category-browse')).toBeNull();
    expect(within(screen.getByTestId('grid')).getAllByTestId(/^product-tile-/).map((tile) => tile.getAttribute('data-testid')))
      .toEqual(['product-tile-Blue Hat', 'product-tile-Hat and Shirt']);
    expect(screen.queryByTestId('category-crumb')).toBeNull();
  });

  it('opens a stored category straight away', () => {
    render(<Catalogue {...props} categoryBrowse="tiles" loadViewState={() => ({ categoryId: 'pcat_shirts' })} />);
    expect(screen.queryByTestId('category-browse')).toBeNull();
    expect(within(screen.getByTestId('grid')).getAllByTestId(/^product-tile-/).map((tile) => tile.getAttribute('data-testid')))
      .toEqual(['product-tile-Red Shirt', 'product-tile-Hat and Shirt']);
    expect(within(screen.getByTestId('category-crumb')).getByText('Shirts')).toBeTruthy();
  });

  it('B1: splits the parent and the place with a separator at a wide window', () => {
    render(<Catalogue {...props} categoryBrowse="tiles" />);
    fireEvent.click(screen.getByTestId('category-tile-pcat_shirts'));
    expect(screen.getByTestId('category-crumb-sep-0')).toBeTruthy();
    expect(screen.getByTestId('category-crumb-here').textContent).toBe('Shirts');
    expect(screen.getByTestId('category-crumb-root').textContent).toBe('Categories');
  });

  it('B2: collapses to one Categories control with no separator at a phone window', () => {
    Object.assign(dimensions, { width: 390, height: 844 });
    render(<Catalogue {...props} categoryBrowse="tiles" />);
    fireEvent.click(screen.getByTestId('category-tile-pcat_shirts'));
    expect(screen.queryByTestId('category-crumb-sep-0')).toBeNull();
    expect(screen.getByTestId('category-crumb-root').textContent).toBe('Categories');
    expect(screen.getByTestId('category-crumb-here').textContent).toBe('Shirts');
    fireEvent.click(screen.getByTestId('category-crumb-root'));
    expect(screen.getByTestId('category-browse')).toBeTruthy();
    expect(screen.queryByTestId('category-crumb')).toBeNull();
  });

  it('B3: opening a category by its tile focuses the Categories crumb', () => {
    render(<Catalogue {...props} categoryBrowse="tiles" />);
    fireEvent.click(screen.getByTestId('category-tile-pcat_shirts'));
    expect(document.activeElement).toBe(screen.getByTestId('category-crumb-root'));
  });

  it('B4: a stored category does not focus the Categories crumb', () => {
    render(<Catalogue {...props} categoryBrowse="tiles" loadViewState={() => ({ categoryId: 'pcat_shirts' })} />);
    expect(screen.getByTestId('category-crumb')).toBeTruthy();
    expect(document.activeElement).not.toBe(screen.getByTestId('category-crumb-root'));
  });

  it('B5: Escape inside an open category goes back to the tiles', () => {
    render(<Catalogue {...props} categoryBrowse="tiles" />);
    fireEvent.click(screen.getByTestId('category-tile-pcat_shirts'));
    fireEvent.keyDown(screen.getByTestId('category-crumb-root'), { key: 'Escape' });
    expect(screen.getByTestId('category-browse')).toBeTruthy();
    expect(screen.queryByTestId('category-crumb')).toBeNull();
  });

  it('P4: the All tile carries the grid mark and a category tile the folder mark', () => {
    render(<Catalogue {...props} categoryBrowse="tiles" />);
    expect(screen.getByTestId('category-tile-all-mark')).toBeTruthy();
    expect(screen.getByTestId('category-tile-pcat_hats-mark')).toBeTruthy();
    expect(screen.getByTestId('category-tile-all-stack')).toBeTruthy();
    expect(screen.getByTestId('category-tile-pcat_hats-stack')).toBeTruthy();
  });

  it('P5: an empty category is hidden and the footer counts the shown ones', () => {
    render(<Catalogue {...props} categoryBrowse="tiles" categories={[...categories, { id: 'pcat_empty', name: 'Empty' }]} />);
    expect(screen.queryByTestId('category-tile-pcat_empty')).toBeNull();
    expect(screen.getByTestId('category-browse-footer').textContent).toBe('2 categories · 3 products');
  });

  it('F1: the tally sits in the catalogue footer, outside the scrolling tiles', () => {
    render(<Catalogue {...props} categoryBrowse="tiles" />);
    expect(screen.getByTestId('catalogue-footer').contains(screen.getByTestId('category-browse-footer'))).toBe(true);
    expect(within(screen.getByTestId('category-browse')).queryByTestId('category-browse-footer')).toBeNull();
  });

  it('F2: the host footer starts the line and the root tally, categories and products, follows it', () => {
    render(<Catalogue {...props} categoryBrowse="tiles" footer={<span data-testid="host-foot">Showing 3 of 3</span>} />);
    const footer = screen.getByTestId('catalogue-footer');
    const host = within(footer).getByTestId('host-foot');
    const tally = within(footer).getByTestId('category-browse-footer');
    expect(host.compareDocumentPosition(tally) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(footer.firstElementChild?.contains(host)).toBe(true);
    expect(host.textContent).toBe('Showing 3 of 3');
    expect(tally.textContent).toBe('2 categories · 3 products');
  });

  it("F3: in a level the host footer starts the line and the level's tally follows it", () => {
    render(<Catalogue {...props} categoryBrowse="tiles" footer={<span data-testid="host-foot">Showing 3 of 3</span>} />);
    fireEvent.click(screen.getByTestId('category-tile-pcat_hats'));
    const footer = screen.getByTestId('catalogue-footer');
    const host = within(footer).getByTestId('host-foot');
    const tally = within(footer).getByTestId('category-browse-footer');
    expect(tally.textContent).toBe('Showing 2 of 3');
    expect(host.compareDocumentPosition(tally) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(footer.textContent).not.toContain('·');
  });

  it('F4: chips without a host footer draw neither the row nor the tally', () => {
    render(<Catalogue {...props} />);
    expect(screen.queryByTestId('catalogue-footer')).toBeNull();
    expect(screen.queryByTestId('category-browse-footer')).toBeNull();
  });

  it('F5: searching from the tiles shows Showing N of M', () => {
    render(<Catalogue {...props} categoryBrowse="tiles" />);
    search('Hat');
    expect(screen.getByTestId('category-browse-footer').textContent).toBe(`Showing ${tileIds().length} of 3`);
    expect(tileIds().length).toBeLessThan(3);
  });

  it('F6: the header and footer sit on the page, with no band or rule', () => {
    render(<Catalogue {...props} categoryBrowse="tiles" footer={<span>Showing 3 of 3</span>} />);
    const checkChrome = () => {
      const header = renderedClasses(screen.getByTestId('catalogue-header'));
      const footer = renderedClasses(screen.getByTestId('catalogue-footer'));
      expect(header).not.toContain('border-b');
      expect(header).not.toContain('bg-card');
      expect(footer).not.toContain('border-t');
      expect(footer).not.toContain('bg-card');
    };
    checkChrome();
    cleanup();
    render(<Catalogue {...props} categoryBrowse="tiles" defaultViewState={{ categoryId: 'pcat_hats' }} footer={<span>Showing 3 of 3</span>} />);
    expect(screen.getByTestId('category-level-parent')).toBeTruthy();
    checkChrome();
  });

  it('F7: the root tally alone sits at the right; with a host footer it follows the footer', () => {
    render(<Catalogue {...props} categoryBrowse="tiles" />);
    expect(renderedClasses(screen.getByTestId('catalogue-footer'))).toContain('justify-end');
    cleanup();
    render(<Catalogue {...props} categoryBrowse="tiles" footer={<span data-testid="host-foot">Showing 3 of 3</span>} />);
    const footer = screen.getByTestId('catalogue-footer');
    const host = within(footer).getByTestId('host-foot');
    const tally = within(footer).getByTestId('category-browse-footer');
    expect(renderedClasses(footer)).not.toContain('justify-end');
    expect(host.compareDocumentPosition(tally) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(tally.textContent).toBe('2 categories · 3 products');
  });

  it('F7: a footer function gets the category count at the root and draws the whole line', () => {
    render(<Catalogue {...props} categoryBrowse="tiles"
      footer={(prefix) => <span data-testid="host-foot">{prefix ? `${prefix} · 3 products` : '3 products'}</span>} />);
    expect(screen.getByTestId('catalogue-footer').textContent).toBe('2 categories · 3 products');
    expect(screen.queryByTestId('category-browse-footer')).toBeNull();
    fireEvent.click(screen.getByTestId('category-tile-pcat_hats'));
    expect(screen.getByTestId('catalogue-footer').textContent).toBe('Showing 2 of 3 · 3 products');
  }, 20_000);

  it('F8: a footer function that draws nothing leaves the root tally at the right', () => {
    render(<Catalogue {...props} categoryBrowse="tiles" footer={() => null} />);
    expect(screen.getByTestId('category-browse-footer').textContent).toBe('2 categories · 3 products');
    expect(renderedClasses(screen.getByTestId('catalogue-footer'))).toContain('justify-end');
    fireEvent.click(screen.getByTestId('category-tile-pcat_hats'));
    expect(screen.getByTestId('category-browse-footer').textContent).toBe('Showing 2 of 3');
    expect(renderedClasses(screen.getByTestId('catalogue-footer'))).toContain('justify-end');
  }, 20_000);

  it('F9: a footer function gets undefined outside the tiles browse', () => {
    render(<Catalogue {...props} footer={(prefix) => <span>{String(prefix)}</span>} />);
    expect(screen.getByTestId('catalogue-footer').textContent).toBe('undefined');
    expect(screen.queryByTestId('category-browse-footer')).toBeNull();
  });

  it('F10: with a host footer the footer slot fills the row and the tally keeps its own width', () => {
    render(<Catalogue {...props} categoryBrowse="tiles" footer={<span data-testid="host-foot">Demo store</span>} onSync={vi.fn()} />);
    const footer = screen.getByTestId('catalogue-footer');
    expect(screen.getByTestId('host-foot').parentElement).toBe(footer.firstElementChild);
    expect(renderedClasses(footer.firstElementChild as HTMLElement)).toContain('flex-1');
    expect(renderedClasses(screen.getByTestId('category-browse-footer'))).not.toContain('flex-1');
  });

  it('SY1: without onSync there is no sync button or extra footer row', () => {
    const { rerender } = render(<Catalogue {...props} categoryBrowse="tiles" />);
    expect(screen.queryByTestId('catalogue-sync')).toBeNull();
    rerender(<Catalogue {...props} categoryBrowse="tiles" footer={<span>Showing 3 of 3</span>} />);
    expect(screen.queryByTestId('catalogue-sync')).toBeNull();
    rerender(<Catalogue {...props} />);
    expect(screen.queryByTestId('catalogue-sync')).toBeNull();
    expect(screen.queryByTestId('catalogue-footer')).toBeNull();
  });

  it('SY2: Sync follows the root tally at the right and calls onSync once per press', () => {
    const onSync = vi.fn();
    render(<Catalogue {...props} categoryBrowse="tiles" onSync={onSync} />);
    const footer = screen.getByTestId('catalogue-footer');
    const tally = within(footer).getByTestId('category-browse-footer');
    const button = screen.getByRole('button', { name: 'Sync' });
    expect(button.getAttribute('data-testid')).toBe('catalogue-sync');
    expect(footer.contains(button)).toBe(true);
    expect(tally.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(footer.lastElementChild?.contains(button)).toBe(true);
    expect(renderedClasses(footer)).toContain('justify-end');
    expect(tally.textContent).toBe('2 categories · 3 products');
    fireEvent.click(button);
    expect(onSync).toHaveBeenCalledTimes(1);
  });

  it('SY3: Sync ends the line after the host footer and the root tally', () => {
    render(<Catalogue {...props} categoryBrowse="tiles" footer={<span data-testid="host-foot">Showing 3 of 3</span>} onSync={vi.fn()} />);
    const footer = screen.getByTestId('catalogue-footer');
    const host = within(footer).getByTestId('host-foot');
    const tally = within(footer).getByTestId('category-browse-footer');
    const button = within(footer).getByTestId('catalogue-sync');
    expect(host.compareDocumentPosition(tally) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(tally.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(footer.lastElementChild?.contains(button)).toBe(true);
    expect(tally.textContent).toBe('2 categories · 3 products');
  });

  it('SY4: chips without a host footer draw Sync alone at the right', () => {
    render(<Catalogue {...props} onSync={vi.fn()} />);
    const footer = screen.getByTestId('catalogue-footer');
    expect(within(footer).getByTestId('catalogue-sync')).toBeTruthy();
    expect(renderedClasses(footer)).toContain('justify-end');
    expect(footer.textContent).toBe('');
  });

  it('SY5: Sync follows the host footer in the chips browse', () => {
    render(<Catalogue {...props} footer={<span data-testid="host-foot">Showing 3 of 3</span>} onSync={vi.fn()} />);
    const footer = screen.getByTestId('catalogue-footer');
    const host = within(footer).getByTestId('host-foot');
    const button = within(footer).getByTestId('catalogue-sync');
    expect(host.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('SY6: syncing marks Sync busy and spins the glyph until sync ends', () => {
    const onSync = vi.fn();
    const { rerender } = render(<Catalogue {...props} onSync={onSync} syncing />);
    expect(renderedClassName(screen.getByTestId('catalogue-sync-glyph'))).toContain('animate-spin');
    expect(screen.getByTestId('catalogue-sync').getAttribute('aria-busy')).toBe('true');
    rerender(<Catalogue {...props} onSync={onSync} syncing={false} />);
    expect(renderedClassName(screen.getByTestId('catalogue-sync-glyph'))).not.toContain('animate-spin');
  });

  it('SY7: Sync follows the content drawn by a footer function at the root and inside a category', () => {
    const onSync = vi.fn();
    render(<Catalogue {...props} categoryBrowse="tiles"
      footer={(prefix) => <span data-testid="host-foot">{prefix ? `${prefix} · 3 products` : '3 products'}</span>}
      onSync={onSync} />);
    const checkFooter = (text: string) => {
      const footer = screen.getByTestId('catalogue-footer');
      expect(screen.queryByTestId('category-browse-footer')).toBeNull();
      const host = within(footer).getByTestId('host-foot');
      const button = within(footer).getByRole('button', { name: 'Sync' });
      expect(button.getAttribute('data-testid')).toBe('catalogue-sync');
      expect(host.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(footer.lastElementChild?.contains(button)).toBe(true);
      expect(footer.lastElementChild?.contains(host)).toBe(false);
      expect(footer.textContent).toBe(text);
      return button;
    };
    checkFooter('2 categories · 3 products');
    fireEvent.click(screen.getByTestId('category-tile-pcat_hats'));
    const button = checkFooter('Showing 2 of 3 · 3 products');
    fireEvent.click(button);
    expect(onSync).toHaveBeenCalledTimes(1);
  }, 20_000);

  it('P6: when every supplied category is empty the root is the product grid', () => {
    render(<Catalogue {...props} categoryBrowse="tiles" categories={[{ id: 'pcat_empty', name: 'Empty' }]} />);
    expect(screen.queryByTestId('category-browse')).toBeNull();
    expect(screen.getByTestId('grid')).toBeTruthy();
  });

  const tileIds = () => within(screen.getByTestId('grid')).getAllByTestId(/^product-tile-/).map((tile) => tile.getAttribute('data-testid'));
  const search = (value: string) => fireEvent.change(screen.getByPlaceholderText('Search products'), { target: { value } });

  it('L1: a level opens on its own category as a back poster, then its products', () => {
    render(<Catalogue {...props} categoryBrowse="tiles" />);
    fireEvent.click(screen.getByTestId('category-tile-pcat_hats'));
    const first = screen.getByTestId('grid').firstElementChild as HTMLElement;
    const parent = within(first).getByTestId('category-level-parent');
    expect(parent.getAttribute('aria-label')).toBe('Back');
    expect(within(parent).getByTestId('category-level-parent-back')).toBeTruthy();
    expect(within(parent).getByText('Hats')).toBeTruthy();
    expect(within(parent).getByText('2 products')).toBeTruthy();
    expect(tileIds()).toEqual(['product-tile-Blue Hat', 'product-tile-Hat and Shirt']);
  });

  it('L2: pressing the back poster returns to the tiles', () => {
    const onStateChange = vi.fn();
    render(<Catalogue {...props} categoryBrowse="tiles" onStateChange={onStateChange} />);
    fireEvent.click(screen.getByTestId('category-tile-pcat_hats'));
    fireEvent.click(screen.getByTestId('category-level-parent'));
    expect(screen.getByTestId('category-browse')).toBeTruthy();
    expect(screen.queryByTestId('category-crumb')).toBeNull();
    expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({ categoryId: null }));
  });

  it('L3: All products has its own back poster with the grid mark', () => {
    render(<Catalogue {...props} categoryBrowse="tiles" />);
    fireEvent.click(screen.getByTestId('category-tile-all'));
    const parent = screen.getByTestId('category-level-parent');
    expect(within(parent).getByText('All products')).toBeTruthy();
    expect(within(parent).getByTestId('category-level-parent-mark')).toBeTruthy();
    expect(within(parent).queryByText(/^\d+ products?$/)).toBeNull();
    fireEvent.click(parent);
    expect(screen.getByTestId('category-browse')).toBeTruthy();
  });

  it('L4: the table view has no back poster', () => {
    render(<Catalogue {...props} categoryBrowse="tiles" defaultViewState={{ view: 'table', categoryId: 'pcat_hats' }} />);
    expect(screen.getByTestId('table')).toBeTruthy();
    expect(screen.queryByTestId('category-level-parent')).toBeNull();
  });

  it('L5: a search typed inside a level leaves it and spans every product; clearing it shows the tiles', () => {
    const onStateChange = vi.fn();
    render(<Catalogue {...props} categoryBrowse="tiles" onStateChange={onStateChange} />);
    fireEvent.click(screen.getByTestId('category-tile-pcat_hats'));
    search('shirt');
    expect(screen.queryByTestId('category-crumb')).toBeNull();
    expect(screen.queryByTestId('category-browse')).toBeNull();
    expect(tileIds()).toEqual(['product-tile-Red Shirt', 'product-tile-Hat and Shirt']);
    expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({ categoryId: null }));
    search('');
    expect(screen.getByTestId('category-browse')).toBeTruthy();
  });

  it('L6: in chips mode a search inside a chosen category stays scoped', () => {
    render(<Catalogue {...props} />);
    fireEvent.click(screen.getByTestId('category-pcat_hats'));
    search('shirt');
    expect(tileIds()).toEqual(['product-tile-Hat and Shirt']);
  });

  it('L7: a level with no results draws the empty state and no back poster', () => {
    render(<Catalogue {...props} categoryBrowse="tiles" items={[]} />);
    fireEvent.click(screen.getByTestId('category-tile-pcat_hats'));
    expect(within(screen.getByTestId('catalogue-empty')).getByText('No products in Hats.')).toBeTruthy();
    expect(screen.queryByTestId('category-level-parent')).toBeNull();
  });

  const cap = { ...products[0], id: 'cap', title: 'Green Cap', variants: [{ ...products[0].variants[0], id: 'cap-one', sku: 'CAP', barcode: '333' }] };
  const draftHat = { ...products[0], id: 'draft-hat', title: 'Draft Hat', status: 'draft', variants: [{ ...products[0].variants[0], id: 'draft-hat-one', sku: 'DRAFT', barcode: '444' }] };
  const supplied = [...products, cap];

  it('I1: a category level draws only its supplied items and tallies against the supplied list', () => {
    render(<Catalogue {...props} categoryBrowse="tiles" items={supplied} />);
    fireEvent.click(screen.getByTestId('category-tile-pcat_hats'));
    expect(tileIds()).toEqual(['product-tile-Blue Hat', 'product-tile-Hat and Shirt', 'product-tile-Green Cap']);
    expect(screen.getByTestId('category-browse-footer').textContent).toBe('Showing 3 of 4');
    expect(within(screen.getByTestId('category-level-parent')).getByText('3 products')).toBeTruthy();
  });

  it('I2: the All products level draws every supplied item', () => {
    render(<Catalogue {...props} categoryBrowse="tiles" items={supplied} />);
    fireEvent.click(screen.getByTestId('category-tile-all'));
    expect(tileIds()).toHaveLength(4);
    expect(screen.getByTestId('category-browse-footer').textContent).toBe('Showing 4 of 4');
  });

  it('I3: chips mode draws supplied items as given in a chosen category', () => {
    render(<Catalogue {...props} items={supplied} />);
    fireEvent.click(screen.getByTestId('category-pcat_hats'));
    expect(tileIds()).toEqual(['product-tile-Blue Hat', 'product-tile-Red Shirt', 'product-tile-Hat and Shirt', 'product-tile-Green Cap']);
  });

  it('I4: the level tally counts only sellable supplied items', () => {
    render(<Catalogue {...props} categoryBrowse="tiles" items={[...supplied, draftHat]} />);
    fireEvent.click(screen.getByTestId('category-tile-pcat_hats'));
    expect(tileIds()).toEqual(['product-tile-Blue Hat', 'product-tile-Hat and Shirt', 'product-tile-Green Cap']);
    expect(screen.getByTestId('category-browse-footer').textContent).toBe('Showing 3 of 4');
  });

  it('I5: results follow a switch from the tiles browse to chips', () => {
    const { rerender } = render(<Catalogue {...props} categoryBrowse="tiles" items={supplied} />);
    fireEvent.click(screen.getByTestId('category-tile-pcat_hats'));
    expect(tileIds()).toEqual(['product-tile-Blue Hat', 'product-tile-Hat and Shirt', 'product-tile-Green Cap']);
    rerender(<Catalogue {...props} categoryBrowse="chips" items={supplied} />);
    expect(tileIds()).toEqual(['product-tile-Blue Hat', 'product-tile-Red Shirt', 'product-tile-Hat and Shirt', 'product-tile-Green Cap']);
  });

  it('CATALOGUE-GUTTER-12: the header, the crumb row and the category grid start on one 12 px gutter', () => {
    render(<Catalogue {...props} categoryBrowse="tiles" />);
    const header = renderedClasses(screen.getByTestId('catalogue-header'));
    expect(header).toContain('px-3');
    expect(header).not.toContain('px-4');
    // The category grid is 8 px of padding plus the cell's 4.
    expect(String(renderedProp(screen.getByTestId('category-browse'), 'contentContainerClassName')).split(' ')).toContain('p-2');
    expect(renderedClasses(screen.getByTestId('category-tile-all').parentElement?.parentElement as Element)).toContain('p-1');
    fireEvent.click(screen.getByTestId('category-tile-pcat_hats'));
    const crumb = renderedClasses(screen.getByTestId('category-crumb'));
    expect(crumb).toContain('px-3');
    expect(crumb).not.toContain('px-4');
  });
});

describe('CAT-PILL-HIDE-IN-LEVEL', () => {
  // v2 filter-bar.tsx:511: the open level is the place, so its Category pill folds away; the pills are the conditions.
  const bar = { showFilterBar: true, filterChips: ['inStock', 'category', 'tag'] as const };
  const terms = (category?: string) => ({
    category: { options: categories.map(({ id, name }) => ({ value: id, label: name })), value: category, onChange: vi.fn() },
    tag: { options: [{ value: 'sale', label: 'Sale' }], value: undefined, onChange: vi.fn() },
  });
  const drawn = (chip: string) => screen.queryByTestId(`filter-chip-${chip}`) !== null;

  it('C1: at the root the Category and Tag pills are drawn', () => {
    render(<Catalogue {...props} {...bar} categoryBrowse="tiles" onFilterTermPress={vi.fn()} />);
    expect(drawn('category')).toBe(true);
    expect(drawn('tag')).toBe(true);
  });

  it('C2: a category tile folds the Category pill away, Tag stays; back at the root it returns', () => {
    render(<Catalogue {...props} {...bar} categoryBrowse="tiles" filterTerms={terms()} />);
    fireEvent.click(screen.getByTestId('category-tile-pcat_hats'));
    expect(drawn('category')).toBe(false);
    expect(drawn('tag')).toBe(true);
    fireEvent.click(screen.getByTestId('category-level-parent'));
    expect(screen.getByTestId('category-browse')).toBeTruthy();
    expect(drawn('category')).toBe(true);
  });

  it('C3: All products folds the Category pill away', () => {
    render(<Catalogue {...props} {...bar} categoryBrowse="tiles" onFilterTermPress={vi.fn()} />);
    fireEvent.click(screen.getByTestId('category-tile-all'));
    expect(drawn('category')).toBe(false);
    expect(drawn('tag')).toBe(true);
  });

  it('C4: a variations drill inside a level keeps the Category pill away', () => {
    // The drill's parent tile draws the real ProductImage, which reads the connector.
    render(<ConnectorProvider connector={medusaConnector}>
      <Catalogue {...props} {...bar} categoryBrowse="tiles" variationsStyle="drill" onFilterTermPress={vi.fn()} />
    </ConnectorProvider>);
    fireEvent.click(screen.getByTestId('category-tile-pcat_shirts'));
    fireEvent.click(screen.getByTestId('product-tile-Red Shirt'));
    expect(screen.getByTestId('variations-parent-tile')).toBeTruthy();
    expect(drawn('category')).toBe(false);
    expect(drawn('tag')).toBe(true);
  });

  it('C5: a search typed from the root keeps the Category pill', () => {
    render(<Catalogue {...props} {...bar} categoryBrowse="tiles" onFilterTermPress={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText('Search products'), { target: { value: 'hat' } });
    expect(screen.queryByTestId('category-browse')).toBeNull();
    expect(screen.queryByTestId('category-crumb')).toBeNull();
    expect(drawn('category')).toBe(true);
  });

  it('C6: an app Category pick keeps its pill inside a level, so it can be cleared', () => {
    render(<Catalogue {...props} {...bar} categoryBrowse="tiles" filterTerms={terms('pcat_hats')} />);
    fireEvent.click(screen.getByTestId('category-tile-pcat_hats'));
    expect(screen.getByTestId('category-crumb')).toBeTruthy();
    expect(drawn('category')).toBe(true);
  });

  it('C7: the chips browse keeps the Category pill with a category chosen', () => {
    render(<Catalogue {...props} {...bar} onFilterTermPress={vi.fn()} />);
    fireEvent.click(screen.getByTestId('category-pcat_hats'));
    expect(screen.getByTestId('category-pcat_hats').getAttribute('aria-pressed')).toBe('true');
    expect(drawn('category')).toBe(true);
  });

  // Only the app's Category pick keeps the pill inside a level. A Tag pick leaves it folded away.
  it('C8: a Tag pick inside a level keeps the Category pill folded away', () => {
    const picked = { ...terms(), tag: { ...terms().tag, value: 'sale' } };
    const { rerender } = render(<Catalogue {...props} {...bar} categoryBrowse="tiles" filterTerms={terms()} />);
    fireEvent.click(screen.getByTestId('category-tile-pcat_hats'));
    expect(drawn('category')).toBe(false);
    rerender(<Catalogue {...props} {...bar} categoryBrowse="tiles" filterTerms={picked} />);
    expect(screen.getByTestId('category-crumb')).toBeTruthy();
    expect(drawn('category')).toBe(false);
    expect(drawn('tag')).toBe(true);
    fireEvent.click(screen.getByTestId('category-level-parent'));
    expect(screen.getByTestId('category-browse')).toBeTruthy();
    expect(drawn('category')).toBe(true);
  });
});
