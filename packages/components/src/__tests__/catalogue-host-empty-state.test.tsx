import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConnectorProvider } from '@tallyui/core';
import { medusaConnector } from '@tallyui/connector-medusa';
import { Catalogue } from '../sale/catalogue';
import { InfoCircleIcon, SearchIcon } from '../ui';

const product = { id: 'hat', title: 'Blue Hat', status: 'published',
  variants: [{ id: 'hat-one', manage_inventory: false, prices: [{ amount: 10, currency_code: 'eur' }] }] };
const props = { products: [], traits: medusaConnector.traits.product, currency: 'EUR', onSelect: vi.fn(), lastSyncedAt: null, loading: false };
const bar = { showFilterBar: true, filterChips: ['inStock', 'onSale'] as const };
const title = 'No products match the selected supplier.';
const wrapper = ({ children }: { children: ReactNode }) => <ConnectorProvider connector={medusaConnector}>{children}</ConnectorProvider>;
const press = (id: string) => fireEvent.click(screen.getByTestId(id));
const input = () => screen.getByRole('searchbox') as HTMLInputElement;
const search = () => fireEvent.change(input(), { target: { value: 'missing' } });

afterEach(cleanup);

function expectEmpty(message: string, kind: 'empty' | 'no-results', button?: string) {
  const empty = screen.getByTestId('catalogue-empty');
  expect(screen.getByTestId('catalogue-empty-title').textContent).toBe(message);
  expect(screen.getByTestId('catalogue-status').textContent).toBe(message);
  const { container } = render(kind === 'empty' ? <InfoCircleIcon /> : <SearchIcon />);
  expect(empty.querySelector('svg')?.innerHTML).toBe(container.querySelector('svg')?.innerHTML);
  if (kind === 'no-results') expect(screen.queryByTestId('catalogue-empty-description')).toBeNull();
  expect(within(empty).queryByRole('button')?.textContent).toBe(button);
}

describe('Catalogue with host filters', () => {
  it('E1: preserves the store, search and filter states with noResults omitted or undefined', () => {
    for (const absent of [{}, { noResults: undefined }]) {
      const { rerender, unmount } = render(<Catalogue {...props} {...bar} {...absent} />, { wrapper });
      expectEmpty('No products yet.', 'empty');
      search();
      expectEmpty('No products match "missing".', 'no-results', 'Clear search');
      press('catalogue-clear-search');
      rerender(<Catalogue {...props} {...bar} {...absent} products={[product]} />);
      press('filter-chip-onSale');
      expectEmpty('No products match the picked filters.', 'no-results', 'Clear filters');
      expect(screen.getByTestId('catalogue-clear-filters')).toBeTruthy();
      unmount();
    }
  });

  it('E2: offers the host clear in the empty table and returns focus to search', () => {
    const onClear = vi.fn();
    render(<Catalogue {...props} defaultViewState={{ view: 'table' }} noResults={{ title, onClear }} />, { wrapper });
    expectEmpty(title, 'no-results', 'Clear filters');
    act(() => input().blur());
    press('catalogue-clear-filters');
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(input());
  });

  it('E3: clears the search before calling the host', () => {
    const onQueryChange = vi.fn();
    const onClear = vi.fn();
    render(<Catalogue {...props} onQueryChange={onQueryChange} noResults={{ title, onClear }} />, { wrapper });
    search();
    expectEmpty(title, 'no-results', 'Clear filters');
    onQueryChange.mockClear();
    press('catalogue-clear-filters');
    expect(input().value).toBe('');
    expect(onQueryChange).toHaveBeenLastCalledWith('');
    expect(onQueryChange).toHaveBeenCalledBefore(onClear);
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('E4: clears On Sale before calling the host and keeps In Stock', () => {
    const onFiltersChange = vi.fn();
    const onClear = vi.fn();
    render(<Catalogue {...props} {...bar} products={[product]} onFiltersChange={onFiltersChange} noResults={{ title, onClear }} />, { wrapper });
    press('filter-chip-onSale');
    expectEmpty(title, 'no-results', 'Clear filters');
    onFiltersChange.mockClear();
    press('catalogue-clear-filters');
    expect(onFiltersChange).toHaveBeenLastCalledWith({ inStock: true, onSale: false, featured: false });
    expect(onFiltersChange).toHaveBeenCalledBefore(onClear);
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Blue Hat')).toBeTruthy();
  });

  it('E5: with only a title and nothing to clear, offers no action', () => {
    render(<Catalogue {...props} {...bar} noResults={{ title }} />, { wrapper });
    expectEmpty(title, 'no-results');
  });

  it('E6: with only a title, clears a search or a picked filter even with no supplied products', () => {
    const onQueryChange = vi.fn();
    render(<Catalogue {...props} {...bar} onQueryChange={onQueryChange} noResults={{ title }} />, { wrapper });
    search();
    expectEmpty(title, 'no-results', 'Clear filters');
    press('catalogue-clear-filters');
    expect(input().value).toBe('');
    expect(onQueryChange).toHaveBeenLastCalledWith('');
    expectEmpty(title, 'no-results');
    press('filter-chip-onSale');
    expectEmpty(title, 'no-results', 'Clear filters');
    press('catalogue-clear-filters');
    expect(screen.getByTestId('filter-chip-onSale').getAttribute('aria-pressed')).toBe('false');
    expectEmpty(title, 'no-results');
  });

  it('E7: keeps the category level open when clearing host filters', () => {
    const onClear = vi.fn();
    render(<Catalogue {...props} showCategoryNav categoryBrowse="tiles" categories={[{ id: 'bags', name: 'Bags' }]}
      defaultViewState={{ categoryId: 'bags' }} noResults={{ title, onClear }} />, { wrapper });
    expectEmpty(title, 'no-results', 'Clear filters');
    press('catalogue-clear-filters');
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('category-crumb-here').textContent).toBe('Bags');
  });

  it('E8: shows the loading tiles without an empty state or announcement', () => {
    render(<Catalogue {...props} loading noResults={{ title, onClear: vi.fn() }} />, { wrapper });
    expect(screen.getAllByTestId('catalogue-loading-tile').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('catalogue-empty')).toBeNull();
    expect(screen.getByTestId('catalogue-status').textContent).toBe('');
  });

  it('E9: shows products without an empty state or announcement', () => {
    render(<Catalogue {...props} products={[product]} noResults={{ title, onClear: vi.fn() }} />, { wrapper });
    expect(screen.getByText('Blue Hat')).toBeTruthy();
    expect(screen.queryByTestId('catalogue-empty')).toBeNull();
    expect(screen.getByTestId('catalogue-status').textContent).toBe('');
  });

  it('clears the search and the picked filters in one press', () => {
    const onQueryChange = vi.fn();
    const onClear = vi.fn();
    render(<Catalogue {...props} {...bar} products={[product]} onQueryChange={onQueryChange} noResults={{ title, onClear }} />, { wrapper });
    press('filter-chip-onSale');
    search();
    expectEmpty(title, 'no-results', 'Clear filters');
    press('catalogue-clear-filters');
    expect(input().value).toBe('');
    expect(onQueryChange).toHaveBeenLastCalledWith('');
    expect(screen.getByText('Blue Hat')).toBeTruthy();
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
