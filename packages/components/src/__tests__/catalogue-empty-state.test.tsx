import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConnectorProvider } from '@tallyui/core';
import { medusaConnector } from '@tallyui/connector-medusa';
import { Catalogue } from '../sale/catalogue';

const variant = { id: 'hat-one', manage_inventory: false, prices: [{ amount: 10, currency_code: 'eur' }] };
const product = { id: 'hat', title: 'Blue Hat', status: 'published', variants: [variant] };
const props = { products: [product], traits: medusaConnector.traits.product, currency: 'EUR', onSelect: vi.fn(), lastSyncedAt: null, loading: false };
const title = () => screen.getByTestId('catalogue-empty-title').textContent;
const press = (testID: string) => fireEvent.click(screen.getByTestId(testID));

afterEach(cleanup);

describe('Catalogue empty state', () => {
  it('CE1: describes an empty store without offering an action', () => {
    render(<Catalogue {...props} products={[]} />);
    expect(title()).toBe('No products yet.');
    expect(screen.getByTestId('catalogue-empty-description').textContent).toBe('Products you add to the store will appear here.');
    expect(screen.getByTestId('catalogue-empty').getAttribute('role')).toBe('group');
    expect(within(screen.getByTestId('catalogue-empty')).queryByRole('button')).toBeNull();
  });

  it('CE2: omits the store description when the pull failed', () => {
    render(<Catalogue {...props} products={[]} pullError={new Error('x')} />);
    expect(title()).toBe('No products yet.');
    expect(screen.queryByTestId('catalogue-empty-description')).toBeNull();
  });

  it('CE3: Clear search empties the box, reports the query and restores the product', () => {
    const onQueryChange = vi.fn();
    render(<ConnectorProvider connector={medusaConnector}><Catalogue {...props} onQueryChange={onQueryChange} /></ConnectorProvider>);
    const input = screen.getByRole('searchbox') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'missing' } });
    expect(title()).toBe('No products match "missing".');
    press('catalogue-clear-search');
    expect(input.value).toBe('');
    expect(screen.getByText('Blue Hat')).toBeTruthy();
    expect(onQueryChange).toHaveBeenLastCalledWith('');
  });

  it('CE4: Clear filters turns off On Sale, keeps In Stock and restores the product', () => {
    const onFiltersChange = vi.fn();
    render(<ConnectorProvider connector={medusaConnector}><Catalogue {...props} showFilterBar filterChips={['inStock', 'onSale']}
      onFiltersChange={onFiltersChange} /></ConnectorProvider>);
    press('filter-chip-onSale');
    expect(title()).toBe('No products match the picked filters.');
    press('catalogue-clear-filters');
    expect(onFiltersChange).toHaveBeenLastCalledWith({ inStock: true, onSale: false, featured: false });
    expect(screen.getByText('Blue Hat')).toBeTruthy();
  });

  it('CE6: supplied empty items offer no filter action', () => {
    render(<Catalogue {...props} items={[]} />);
    expect(title()).toBe('No products match the picked filters.');
    expect(within(screen.getByTestId('catalogue-empty')).queryByRole('button')).toBeNull();
    expect(screen.queryByTestId('catalogue-clear-filters')).toBeNull();
  });

  it('CE7: an empty category names the category without offering an action', () => {
    render(<Catalogue {...props} showCategoryNav categories={[{ id: 'bags', name: 'Bags' }]} defaultViewState={{ categoryId: 'bags' }} />);
    expect(title()).toBe('No products in Bags.');
    expect(within(screen.getByTestId('catalogue-empty')).queryByRole('button')).toBeNull();
  });

  it('CE8: Clear filters turns off In Stock when it hides every product', () => {
    const onFiltersChange = vi.fn();
    const soldOut = { ...product, variants: [{ ...variant, manage_inventory: true, inventory_quantity: 0 }] };
    render(<ConnectorProvider connector={medusaConnector}><Catalogue {...props} products={[soldOut]} showFilterBar
      onFiltersChange={onFiltersChange} /></ConnectorProvider>);
    expect(title()).toBe('No products in stock.');
    press('catalogue-clear-filters');
    expect(onFiltersChange).toHaveBeenLastCalledWith(expect.objectContaining({ inStock: false }));
    expect(screen.getByText('Blue Hat')).toBeTruthy();
  });

  it('CE9: Clear filters turns off Featured, keeps In Stock and restores the product', () => {
    const onFiltersChange = vi.fn();
    render(<ConnectorProvider connector={medusaConnector}><Catalogue {...props} traits={{ ...medusaConnector.traits.product, getFeatured: () => false }}
      showFilterBar filterChips={['inStock', 'featured']} onFiltersChange={onFiltersChange} /></ConnectorProvider>);
    press('filter-chip-featured');
    expect(title()).toBe('No products match the picked filters.');
    press('catalogue-clear-filters');
    expect(onFiltersChange).toHaveBeenLastCalledWith({ inStock: true, onSale: false, featured: false });
    expect(screen.getByText('Blue Hat')).toBeTruthy();
  });

  it('CE10: clearing a pick over a sold-out store takes two steps', () => {
    const onFiltersChange = vi.fn();
    const soldOut = { ...product, variants: [{ ...variant, manage_inventory: true, inventory_quantity: 0 }] };
    render(<ConnectorProvider connector={medusaConnector}><Catalogue {...props} products={[soldOut]} showFilterBar
      filterChips={['inStock', 'onSale']} onFiltersChange={onFiltersChange} /></ConnectorProvider>);
    press('filter-chip-onSale');
    expect(title()).toBe('No products match the picked filters.');
    press('catalogue-clear-filters');
    expect(onFiltersChange).toHaveBeenLastCalledWith({ inStock: true, onSale: false, featured: false });
    expect(title()).toBe('No products in stock.');
    press('catalogue-clear-filters');
    expect(onFiltersChange).toHaveBeenLastCalledWith({ inStock: false, onSale: false, featured: false });
    expect(screen.getByText('Blue Hat')).toBeTruthy();
  });
});
