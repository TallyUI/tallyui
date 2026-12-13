import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConnectorProvider } from '@tallyui/core';
import { medusaConnector } from '@tallyui/connector-medusa';
import { Catalogue } from '../sale/catalogue';

const hat = { id: 'hat', title: 'Blue Hat', status: 'published', variants: [{ id: 'hat-one', manage_inventory: false, prices: [{ amount: 10, currency_code: 'eur' }] }] };
const draft = { id: 'cap', title: 'Red Cap', status: 'draft', variants: [{ id: 'cap-one', manage_inventory: false, prices: [{ amount: 12, currency_code: 'eur' }] }] };
const props = { products: [hat, draft], traits: medusaConnector.traits.product, currency: 'EUR', onSelect: vi.fn(), lastSyncedAt: null, loading: false };

afterEach(cleanup);

describe('Catalogue excludes unsellable products', () => {
  it('CU1: announces an empty catalogue when every product is a draft', () => {
    render(<ConnectorProvider connector={medusaConnector}><Catalogue {...props} products={[draft]} /></ConnectorProvider>);
    expect(screen.getByTestId('catalogue-status').textContent).toBe('No products yet.');
    expect(screen.getByTestId('catalogue-empty-title').textContent).toBe('No products yet.');
  });

  it('CU2: announces an unmatched query when only a draft matches', () => {
    render(<ConnectorProvider connector={medusaConnector}><Catalogue {...props} /></ConnectorProvider>);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Red' } });
    expect(screen.getByTestId('catalogue-status').textContent).toBe('No products match "Red".');
    expect(screen.getByTestId('catalogue-empty-title').textContent).toBe('No products match "Red".');
    expect(screen.queryByText('Red Cap')).toBeNull();
  });

  it('CU3: reports only sellable results to the caller', () => {
    const onResultsChange = vi.fn();
    render(<ConnectorProvider connector={medusaConnector}><Catalogue {...props} onResultsChange={onResultsChange} /></ConnectorProvider>);
    expect(onResultsChange).toHaveBeenLastCalledWith(1);
  });

  it('CU4: counts only sellable matches in the status row', () => {
    render(<ConnectorProvider connector={medusaConnector}><Catalogue {...props} statusText="Synced" /></ConnectorProvider>);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'a' } });
    expect(screen.getByText('Synced · 1 matching')).toBeTruthy();
  });

  it('CU5: announces empty filters when supplied items are all drafts', () => {
    render(<ConnectorProvider connector={medusaConnector}><Catalogue {...props} items={[draft]} /></ConnectorProvider>);
    expect(screen.getByTestId('catalogue-status').textContent).toBe('No products match the picked filters.');
    expect(screen.getByTestId('catalogue-empty-title').textContent).toBe('No products match the picked filters.');
  });

  it('CU6: omits a root category tile when only drafts belong to it', () => {
    const products = [
      { ...hat, categories: [{ id: 'pcat_hats', name: 'Hats' }] },
      { ...draft, categories: [{ id: 'pcat_shirts', name: 'Shirts' }] },
    ];
    render(<ConnectorProvider connector={medusaConnector}><Catalogue {...props} products={products} showCategoryNav categoryBrowse="tiles" /></ConnectorProvider>);
    expect(screen.getByTestId('category-tile-pcat_hats')).toBeTruthy();
    expect(screen.queryByTestId('category-tile-pcat_shirts')).toBeNull();
  });

  it('CU7: omits a category chip when only drafts belong to it', () => {
    const products = [
      { ...hat, categories: [{ id: 'pcat_hats', name: 'Hats' }] },
      { ...draft, categories: [{ id: 'pcat_shirts', name: 'Shirts' }] },
    ];
    render(<ConnectorProvider connector={medusaConnector}><Catalogue {...props} products={products} showCategoryNav /></ConnectorProvider>);
    expect(screen.getByTestId('category-nav-pcat_hats')).toBeTruthy();
    expect(screen.queryByTestId('category-nav-pcat_shirts')).toBeNull();
  });
});
