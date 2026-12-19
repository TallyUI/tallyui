import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { medusaConnector } from '@tallyui/connector-medusa';
import { DropdownMenu as DropdownMenuPrimitive, PortalHost } from '@tallyui/primitives';
import { Catalogue } from '../sale/catalogue';
import type { CategoryNavProps, ProductGrid } from '../product';
import { DEFAULT_PRODUCT_FILTERS } from '../sale/product-filter-bar';
import { IconButton } from '../ui/icon-button';
import { findFiber, renderedClassName, renderedProp } from './fiber';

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
// Keep Catalogue above its phone boundary.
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

describe('Catalogue sync menu', () => {
  it('CSM1 without onClearAndSync no menu is drawn, a right-click and Shift+F10 open none, the name stays Sync and no long press is wired', () => {
    render(<><Catalogue {...props} onSync={vi.fn()} /><PortalHost /></>);
    const sync = screen.getByRole('button', { name: 'Sync' });
    fireEvent.contextMenu(sync);
    expect(screen.queryByTestId('catalogue-sync-menu')).toBeNull();
    fireEvent.keyDown(sync, { key: 'F10', shiftKey: true });
    expect(screen.queryByTestId('catalogue-sync-menu')).toBeNull();
    expect(renderedProp(sync, 'onLongPress')).toBeUndefined();
    expect(renderedProp(sync, 'accessibilityActions')).toBeUndefined();
    expect(renderedProp(sync, 'onAccessibilityAction')).toBeUndefined();
    const button = findFiber(sync, (f) => f.type === IconButton);
    expect(button).toBeDefined();
    expect(button?.memoizedProps?.onKeyDown).toBeUndefined();
    expect(within(screen.getByTestId('catalogue-footer')).getAllByRole('button', { hidden: true })).toHaveLength(1);
  });

  it('CSM2 with onClearAndSync the button is named for the long press and a press syncs without a menu', () => {
    const onSync = vi.fn();
    const onClearAndSync = vi.fn();
    render(<><Catalogue {...props} onSync={onSync} onClearAndSync={onClearAndSync} /><PortalHost /></>);
    fireEvent.click(screen.getByRole('button', { name: 'Press to sync, long press for more options' }));
    expect(onSync).toHaveBeenCalledTimes(1);
    expect(onClearAndSync).not.toHaveBeenCalled();
    expect(screen.queryByTestId('catalogue-sync-menu')).toBeNull();
  });

  it('CSM3 with onClearAndSync a long press is wired and a right-click opens Sync and Clear and Refresh', () => {
    render(<><Catalogue {...props} onSync={vi.fn()} onClearAndSync={vi.fn()} /><PortalHost /></>);
    const sync = screen.getByTestId('catalogue-sync');
    expect(renderedProp(sync, 'onLongPress')).toBeTypeOf('function');
    expect(within(screen.getByTestId('catalogue-footer')).getAllByRole('button', { hidden: true })).toHaveLength(2);
    fireEvent.contextMenu(sync);
    const menu = screen.getByTestId('catalogue-sync-menu');
    expect(menu.textContent).toContain('Sync');
    expect(menu.textContent).toContain('Clear and Refresh');
  });

  it("CSM4 the menu's Sync calls onSync only and Clear and Refresh calls onClearAndSync only", () => {
    const onSync = vi.fn();
    const onClearAndSync = vi.fn();
    render(<><Catalogue {...props} onSync={onSync} onClearAndSync={onClearAndSync} /><PortalHost /></>);
    fireEvent.contextMenu(screen.getByTestId('catalogue-sync'));
    fireEvent.click(screen.getByTestId('catalogue-sync-menu-clear'));
    expect(onClearAndSync).toHaveBeenCalledTimes(1);
    expect(onSync).not.toHaveBeenCalled();
    fireEvent.contextMenu(screen.getByTestId('catalogue-sync'));
    fireEvent.click(screen.getByTestId('catalogue-sync-menu-sync'));
    expect(onSync).toHaveBeenCalledTimes(1);
    expect(onClearAndSync).toHaveBeenCalledTimes(1);
  });

  it('CSM5 Clear and Refresh clears the search and reports it', () => {
    const onQueryChange = vi.fn();
    const onClearAndSync = vi.fn();
    render(<><Catalogue {...props} onSync={vi.fn()} onClearAndSync={onClearAndSync} onQueryChange={onQueryChange} /><PortalHost /></>);
    const input = screen.getByRole<HTMLInputElement>('textbox');
    fireEvent.change(input, { target: { value: 'Hat' } });
    expect(screen.queryByText('Red Shirt')).toBeNull();
    fireEvent.contextMenu(screen.getByTestId('catalogue-sync'));
    fireEvent.click(screen.getByTestId('catalogue-sync-menu-clear'));
    expect(input.value).toBe('');
    expect(onQueryChange).toHaveBeenLastCalledWith('');
    expect(screen.getByText('Red Shirt')).toBeTruthy();
    expect(onClearAndSync).toHaveBeenCalledTimes(1);
    const count = onQueryChange.mock.calls.length;
    fireEvent.contextMenu(screen.getByTestId('catalogue-sync'));
    fireEvent.click(screen.getByTestId('catalogue-sync-menu-clear'));
    expect(onQueryChange).toHaveBeenCalledTimes(count);
    expect(onClearAndSync).toHaveBeenCalledTimes(2);
  });

  it('CSM6 with showFilterBar Clear and Refresh puts the filters, term picks and term chips back to their defaults', () => {
    const onFiltersChange = vi.fn();
    const onTermPicksChange = vi.fn();
    const categoryChange = vi.fn();
    const onClearAndSync = vi.fn();
    const category = { options: [{ value: 'pcat_hats', label: 'Hats' }], value: 'pcat_hats', onChange: categoryChange };
    const callbacks = { onSync: vi.fn(), onClearAndSync, onFiltersChange, onTermPicksChange };
    const { rerender } = render(<><Catalogue {...props} {...callbacks} showFilterBar filterChips={['inStock', 'featured', 'onSale', 'category']}
      filters={{ inStock: false, featured: true, onSale: true }} termPicks={{ colour: 'red' }} filterTerms={{ category }} /><PortalHost /></>);
    fireEvent.contextMenu(screen.getByTestId('catalogue-sync'));
    fireEvent.click(screen.getByTestId('catalogue-sync-menu-clear'));
    expect(onFiltersChange).toHaveBeenCalledWith(DEFAULT_PRODUCT_FILTERS);
    expect(onTermPicksChange).toHaveBeenCalledWith({});
    expect(categoryChange).toHaveBeenCalledWith(undefined);
    expect(onFiltersChange).toHaveBeenCalledBefore(onClearAndSync);
    expect(onTermPicksChange).toHaveBeenCalledBefore(onClearAndSync);
    expect(categoryChange).toHaveBeenCalledBefore(onClearAndSync);
    expect(onClearAndSync).toHaveBeenCalledTimes(1);

    onFiltersChange.mockClear();
    onTermPicksChange.mockClear();
    categoryChange.mockClear();
    rerender(<><Catalogue {...props} {...callbacks} showFilterBar filterChips={['inStock', 'featured', 'onSale', 'category']}
      filters={DEFAULT_PRODUCT_FILTERS} filterTerms={{ category: { ...category, value: undefined } }} /><PortalHost /></>);
    fireEvent.contextMenu(screen.getByTestId('catalogue-sync'));
    fireEvent.click(screen.getByTestId('catalogue-sync-menu-clear'));
    expect(onFiltersChange).not.toHaveBeenCalled();
    expect(onTermPicksChange).not.toHaveBeenCalled();
    expect(categoryChange).not.toHaveBeenCalled();
    expect(onClearAndSync).toHaveBeenCalledTimes(2);
  });

  it('CSM7 without showFilterBar Clear and Refresh leaves the filters alone', () => {
    const onFiltersChange = vi.fn();
    const onClearAndSync = vi.fn();
    render(<><Catalogue {...props} onSync={vi.fn()} onClearAndSync={onClearAndSync}
      filters={{ inStock: false, featured: false, onSale: false }} onFiltersChange={onFiltersChange} /><PortalHost /></>);
    fireEvent.contextMenu(screen.getByTestId('catalogue-sync'));
    fireEvent.click(screen.getByTestId('catalogue-sync-menu-clear'));
    expect(onFiltersChange).not.toHaveBeenCalled();
    expect(onClearAndSync).toHaveBeenCalledTimes(1);
  });

  it('CSM8 screen readers get a Clear and Refresh action that skips onSync', () => {
    const onSync = vi.fn();
    const onClearAndSync = vi.fn();
    render(<><Catalogue {...props} onSync={onSync} onClearAndSync={onClearAndSync} /><PortalHost /></>);
    const sync = screen.getByTestId('catalogue-sync');
    expect(renderedProp(sync, 'accessibilityActions')).toEqual([{ name: 'clearAndRefresh', label: 'Clear and Refresh' }]);
    const action = renderedProp(sync, 'onAccessibilityAction') as (event: { nativeEvent: { actionName: string } }) => void;
    action({ nativeEvent: { actionName: 'clearAndRefresh' } });
    expect(onClearAndSync).toHaveBeenCalledTimes(1);
    expect(onSync).not.toHaveBeenCalled();
    action({ nativeEvent: { actionName: 'activate' } });
    expect(onClearAndSync).toHaveBeenCalledTimes(1);
    expect(onSync).not.toHaveBeenCalled();
  });

  it('CSM9 Escape closes the menu and returns focus to the sync button', () => {
    render(<><Catalogue {...props} onSync={vi.fn()} onClearAndSync={vi.fn()} /><PortalHost /></>);
    const sync = screen.getByTestId('catalogue-sync');
    act(() => sync.focus());
    fireEvent.contextMenu(sync);
    const menu = screen.getByTestId('catalogue-sync-menu');
    expect(menu.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('catalogue-sync-menu')).toBeNull();
    expect(document.activeElement).toBe(sync);
  });

  it('CSM10 Clear and Refresh leaves an open category level and the Browse all products level', () => {
    const onClearAndSync = vi.fn();
    render(<><Catalogue {...props} categoryBrowse="tiles" onSync={vi.fn()} onClearAndSync={onClearAndSync} /><PortalHost /></>);
    fireEvent.click(screen.getByTestId('category-tile-pcat_hats'));
    expect(screen.getByTestId('category-level-parent')).toBeTruthy();
    fireEvent.contextMenu(screen.getByTestId('catalogue-sync'));
    fireEvent.click(screen.getByTestId('catalogue-sync-menu-clear'));
    expect(screen.queryByTestId('category-level-parent')).toBeNull();
    expect(screen.getByTestId('category-tile-pcat_hats')).toBeTruthy();
    expect(onClearAndSync).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('category-tile-all'));
    expect(screen.getByTestId('category-level-parent')).toBeTruthy();
    fireEvent.contextMenu(screen.getByTestId('catalogue-sync'));
    fireEvent.click(screen.getByTestId('catalogue-sync-menu-clear'));
    expect(screen.queryByTestId('category-level-parent')).toBeNull();
    expect(onClearAndSync).toHaveBeenCalledTimes(2);
  });

  it('CSM11 Clear and Refresh drops a picked category chip', () => {
    const onClearAndSync = vi.fn();
    render(<><Catalogue {...props} onSync={vi.fn()} onClearAndSync={onClearAndSync} /><PortalHost /></>);
    fireEvent.click(screen.getByTestId('category-pcat_hats'));
    expect(screen.getByTestId('category-pcat_hats').getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByText('Red Shirt')).toBeNull();
    fireEvent.contextMenu(screen.getByTestId('catalogue-sync'));
    fireEvent.click(screen.getByTestId('catalogue-sync-menu-clear'));
    expect(screen.getByTestId('category-').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('category-pcat_hats').getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByText('Red Shirt')).toBeTruthy();
    expect(onClearAndSync).toHaveBeenCalledTimes(1);
  });

  it('CSM12 the sync menu opens on top, aligned to the button\'s end (v2 sync-button.tsx side="top" align="end")', () => {
    render(<><Catalogue {...props} onSync={vi.fn()} onClearAndSync={vi.fn()} /><PortalHost /></>);
    fireEvent.contextMenu(screen.getByTestId('catalogue-sync'));
    const content = findFiber(screen.getByTestId('catalogue-sync-menu'), (fiber) => fiber.type === DropdownMenuPrimitive.Content);
    expect(content).toBeDefined();
    expect(content!.memoizedProps!.side).toBe('top');
    expect(content!.memoizedProps!.align).toBe('end');
  });

  it('CSM13 Clear and Refresh reads in the destructive tone', () => {
    render(<><Catalogue {...props} onSync={vi.fn()} onClearAndSync={vi.fn()} /><PortalHost /></>);
    fireEvent.contextMenu(screen.getByTestId('catalogue-sync'));
    const clear = within(screen.getByTestId('catalogue-sync-menu-clear')).getByText('Clear and Refresh');
    const sync = within(screen.getByTestId('catalogue-sync-menu-sync')).getByText('Sync');
    expect(renderedClassName(clear)).toContain('text-destructive');
    expect(renderedClassName(sync)).not.toContain('text-destructive');
  });

  it('CSM14 the hidden menu trigger is out of the Tab order', () => {
    render(<><Catalogue {...props} onSync={vi.fn()} onClearAndSync={vi.fn()} /><PortalHost /></>);
    const sync = screen.getByTestId('catalogue-sync');
    const triggers = within(screen.getByTestId('catalogue-footer')).getAllByRole('button', { hidden: true })
      .filter((button) => button !== sync);
    expect(triggers).toHaveLength(1);
    const [trigger] = triggers;
    expect(trigger.getAttribute('tabindex')).toBe('-1');
    const primitive = findFiber(trigger, (fiber) => fiber.type === DropdownMenuPrimitive.Trigger);
    expect(primitive).toBeDefined();
    expect(primitive!.memoizedProps!.tabIndex).toBe(-1);
  });

  it('CSM15 Clear and Refresh drops a stored category before the category list loads', () => {
    const stored = { ...props, categoryBrowse: 'tiles' as const, defaultViewState: { categoryId: 'pcat_hats' }, onSync: vi.fn() };
    const control = vi.fn();
    const { rerender, unmount } = render(<><Catalogue {...stored} categories={[]} onClearAndSync={control} /><PortalHost /></>);
    expect(screen.queryByTestId('category-level-parent')).toBeNull();
    rerender(<><Catalogue {...stored} categories={categories} onClearAndSync={control} /><PortalHost /></>);
    expect(screen.getByTestId('category-level-parent')).toBeTruthy();
    unmount();

    const onClearAndSync = vi.fn();
    const main = render(<><Catalogue {...stored} categories={[]} onClearAndSync={onClearAndSync} /><PortalHost /></>);
    fireEvent.contextMenu(screen.getByTestId('catalogue-sync'));
    fireEvent.click(screen.getByTestId('catalogue-sync-menu-clear'));
    main.rerender(<><Catalogue {...stored} categories={categories} onClearAndSync={onClearAndSync} /><PortalHost /></>);
    expect(screen.queryByTestId('category-level-parent')).toBeNull();
    expect(screen.getByTestId('category-tile-pcat_hats')).toBeTruthy();
    expect(onClearAndSync).toHaveBeenCalledTimes(1);
  }, 20_000);

  it('CSM16 Clear and Refresh leaves the category before it calls onClearAndSync', () => {
    const onStateChange = vi.fn();
    const onClearAndSync = vi.fn();
    render(<><Catalogue {...props} categoryBrowse="tiles" onSync={vi.fn()} onStateChange={onStateChange}
      onClearAndSync={onClearAndSync} /><PortalHost /></>);
    fireEvent.click(screen.getByTestId('category-tile-pcat_hats'));
    fireEvent.contextMenu(screen.getByTestId('catalogue-sync'));
    fireEvent.click(screen.getByTestId('catalogue-sync-menu-clear'));
    const index = onStateChange.mock.calls.findIndex(([state]) => state.categoryId === null);
    expect(index).toBeGreaterThanOrEqual(0);
    expect(onStateChange.mock.invocationCallOrder[index]).toBeLessThan(onClearAndSync.mock.invocationCallOrder[0]);
  });
});
