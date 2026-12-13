import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConnectorProvider } from '@tallyui/core';
import { medusaConnector } from '@tallyui/connector-medusa';
import { Catalogue } from '../sale/catalogue';

const variant = { id: 'hat-one', manage_inventory: false, prices: [{ amount: 10, currency_code: 'eur' }] };
const product = { id: 'hat', title: 'Blue Hat', status: 'published', variants: [variant] };
const props = { products: [product], traits: medusaConnector.traits.product, currency: 'EUR', onSelect: vi.fn(), lastSyncedAt: null, loading: false };
const press = (testID: string) => fireEvent.click(screen.getByTestId(testID));

afterEach(cleanup);

describe('Catalogue empty state accessibility', () => {
  it('EA1: announces the unmatched query politely', () => {
    render(<ConnectorProvider connector={medusaConnector}><Catalogue {...props} /></ConnectorProvider>);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'missing' } });
    const status = screen.getByTestId('catalogue-status');
    expect(status.textContent).toBe('No products match "missing".');
    expect(status.getAttribute('aria-live')).toBe('polite');
  });

  it('EA2: keeps the status empty while products are showing', () => {
    render(<ConnectorProvider connector={medusaConnector}><Catalogue {...props} /></ConnectorProvider>);
    expect(screen.getByText('Blue Hat')).toBeTruthy();
    expect(screen.getByTestId('catalogue-status').textContent).toBe('');
  });

  it('EA3: updates the existing status node when the list goes empty', () => {
    render(<ConnectorProvider connector={medusaConnector}><Catalogue {...props} /></ConnectorProvider>);
    const status = screen.getByTestId('catalogue-status');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'missing' } });
    expect(screen.getByTestId('catalogue-status')).toBe(status);
    expect(status.textContent).toBe('No products match "missing".');
  });

  it('EA4: returns focus to search after clearing the query', () => {
    render(<ConnectorProvider connector={medusaConnector}><Catalogue {...props} /></ConnectorProvider>);
    const searchbox = screen.getByRole('searchbox');
    fireEvent.change(searchbox, { target: { value: 'missing' } });
    act(() => searchbox.blur());
    expect(document.activeElement).not.toBe(searchbox);
    press('catalogue-clear-search');
    expect(document.activeElement).toBe(searchbox);
  });

  it('EA5: returns focus to search after clearing the On Sale filter', () => {
    render(<ConnectorProvider connector={medusaConnector}><Catalogue {...props} showFilterBar filterChips={['inStock', 'onSale']} /></ConnectorProvider>);
    press('filter-chip-onSale');
    const searchbox = screen.getByRole('searchbox');
    act(() => searchbox.blur());
    expect(document.activeElement).not.toBe(searchbox);
    press('catalogue-clear-filters');
    expect(document.activeElement).toBe(searchbox);
  });

  it('EA6: keeps the status empty while loading without products', () => {
    render(<Catalogue {...props} products={[]} loading />);
    expect(screen.getByTestId('catalogue-status').textContent).toBe('');
  });

  it('EA7: announces the empty category level but not the category tiles', () => {
    const categories = [{ id: 'pcat_hats', name: 'Hats' }, { id: 'pcat_shirts', name: 'Shirts' }];
    const products = [
      { ...product, categories: [categories[0]], variants: [
        { ...variant, title: 'One size', sku: 'LARGE-CODE', barcode: '111' },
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
    render(<Catalogue {...props} products={products} showCategoryNav categoryBrowse="tiles" items={[]} />);
    expect(screen.getByTestId('category-tile-pcat_shirts')).toBeTruthy();
    expect(screen.getByTestId('catalogue-status').textContent).toBe('');
    press('category-tile-pcat_hats');
    expect(screen.getByTestId('catalogue-status').textContent).toBe('No products in Hats.');
  });

  it('EA8: keeps the status empty while On Sale filters out the open drill’s product', () => {
    const hat = { ...product, variants: [variant, { ...variant, id: 'hat-two' }] };
    render(<ConnectorProvider connector={medusaConnector}><Catalogue {...props} products={[hat]}
      variationsStyle="drill" showFilterBar filterChips={['onSale']} /></ConnectorProvider>);
    press('product-tile-Blue Hat');
    press('filter-chip-onSale');
    expect(screen.getByTestId('variation-tile-hat-one')).toBeTruthy();
    expect(screen.getByTestId('variation-tile-hat-two')).toBeTruthy();
    expect(screen.getByTestId('catalogue-status').textContent).toBe('');
  });
});
