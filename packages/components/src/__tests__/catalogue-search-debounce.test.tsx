import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectorProvider } from '@tallyui/core';
import { medusaConnector } from '@tallyui/connector-medusa';
import { Catalogue } from '../sale/catalogue';

// The search box as in catalogue.test.tsx: a plain input whose Enter calls onSubmitEditing.
vi.mock('../input', () => ({
  SearchInput: ({ value, onChangeText, onSubmitEditing, placeholder }:
    { value: string; onChangeText: (text: string) => void; onSubmitEditing?: (event: unknown) => void; placeholder?: string }) => (
    <input value={value} placeholder={placeholder}
      onChange={(event) => onChangeText(event.target.value)}
      onKeyDown={(event) => { if (event.key === 'Enter') onSubmitEditing?.({}); }} />
  ),
}));

const traits = medusaConnector.traits.product;
const products = [
  { id: 'shirt', title: 'Shirt', status: 'published', metadata: { supplier_code: 'SUP-42' }, variants: [
    { id: 'shirt-blue', title: 'Blue', sku: 'SHIRT', prices: [{ amount: 12.5, currency_code: 'eur' }], manage_inventory: false },
  ] },
  { id: 'mug', title: 'Mug', status: 'published', variants: [
    { id: 'mug-white', title: 'White', sku: 'MUG', prices: [{ amount: 8, currency_code: 'eur' }], manage_inventory: false },
  ] },
];
type Product = (typeof products)[number];

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

function mount(props: Partial<ComponentProps<typeof Catalogue<Product>>> = {}) {
  const onSelect = vi.fn();
  const onQueryChange = vi.fn();
  const catalogue = (overrides = {}) => <ConnectorProvider connector={medusaConnector}>
    <Catalogue products={products} traits={traits} currency="EUR" onSelect={onSelect} onQueryChange={onQueryChange}
      statusText="2 products" lastSyncedAt={null} {...props} {...overrides} />
  </ConnectorProvider>;
  const view = render(catalogue());
  const input = () => screen.getByPlaceholderText('Search or scan barcode / SKU') as HTMLInputElement;
  return { input, onSelect, onQueryChange, unmount: view.unmount, rerender: (next: typeof props) => view.rerender(catalogue(next)) };
}

const listed = () => ['Shirt', 'Mug'].filter((name) => screen.queryByTestId(`product-tile-${name}`) !== null);
const type = (input: HTMLInputElement, value: string) => fireEvent.change(input, { target: { value } });
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

describe('Catalogue search debounce', () => {
  it('(c0) without searchDebounceMs, filters and reports every keystroke at once', () => {
    const { input, onQueryChange } = mount();
    type(input(), 'mug');
    expect(onQueryChange).toHaveBeenCalledExactlyOnceWith('mug');
    expect(listed()).toEqual(['Mug']);
    expect(screen.getByText('2 products · 1 matching')).toBeTruthy();
  });

  it('(c1) waits 250 ms after the last keystroke, then filters and reports once', () => {
    const { input, onQueryChange } = mount({ searchDebounceMs: 250 });
    type(input(), 'm');
    type(input(), 'mu');
    type(input(), 'mug');
    expect(input().value).toBe('mug');
    advance(249);
    expect(listed()).toEqual(['Shirt', 'Mug']);
    expect(screen.queryByText(/matching/)).toBeNull();
    expect(onQueryChange).not.toHaveBeenCalled();
    advance(1);
    expect(listed()).toEqual(['Mug']);
    expect(screen.getByText('2 products · 1 matching')).toBeTruthy();
    expect(onQueryChange).toHaveBeenCalledExactlyOnceWith('mug');
  });

  it('(c2) Enter before the debounce selects the typed code, clears, and no stale commit refills it', () => {
    const { input, onSelect, onQueryChange } = mount({ searchDebounceMs: 250 });
    type(input(), 'MUG');
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledOnce();
    expect(traits.getId(onSelect.mock.calls[0][0].product)).toBe('mug');
    expect(input().value).toBe('');
    expect(onQueryChange).toHaveBeenLastCalledWith('');
    const calls = onQueryChange.mock.calls.length;
    advance(1000);
    expect(onQueryChange).toHaveBeenCalledTimes(calls);
    expect(input().value).toBe('');
    expect(listed()).toEqual(['Shirt', 'Mug']);
  });

  it('(c3) a cleared box lists everything at once', () => {
    const { input, onQueryChange } = mount({ searchDebounceMs: 250 });
    type(input(), 'mug');
    advance(250);
    expect(listed()).toEqual(['Mug']);
    type(input(), '');
    expect(listed()).toEqual(['Shirt', 'Mug']);
    expect(onQueryChange).toHaveBeenLastCalledWith('');
  });

  it('(c4) unmounting before the debounce reports nothing', () => {
    const { input, onQueryChange, unmount } = mount({ searchDebounceMs: 250 });
    type(input(), 'mug');
    unmount();
    advance(1000);
    expect(onQueryChange).not.toHaveBeenCalled();
  });

  it('(c5) searchText finds a product by its extra text', () => {
    const { input } = mount({ searchText: (product) => [product.metadata?.supplier_code] });
    type(input(), 'sup-42');
    expect(listed()).toEqual(['Shirt']);
    cleanup();
    const plain = mount();
    type(plain.input(), 'sup-42');
    expect(listed()).toEqual([]);
  });

  it('(c6) Enter on a code miss keeps the pending search', () => {
    const { input, onQueryChange } = mount({ searchDebounceMs: 250 });
    type(input(), 'mu');
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(onQueryChange).not.toHaveBeenCalled();
    advance(250);
    expect(listed()).toEqual(['Mug']);
    expect(onQueryChange).toHaveBeenCalledExactlyOnceWith('mu');
  });

  it('(c7) changing searchText updates the results without another keystroke', () => {
    const { input, rerender } = mount({ searchDebounceMs: 0, searchText: () => [] });
    type(input(), 'sup-42');
    expect(listed()).toEqual([]);
    rerender({ searchText: (product) => [product.metadata?.supplier_code] });
    expect(listed()).toEqual(['Shirt']);
  });

  it('(c8) the pending search reports to the latest onQueryChange', () => {
    const { input, onQueryChange, rerender } = mount({ searchDebounceMs: 250 });
    type(input(), 'mu');
    const latest = vi.fn();
    rerender({ onQueryChange: latest });
    advance(250);
    expect(latest).toHaveBeenCalledExactlyOnceWith('mu');
    expect(onQueryChange).not.toHaveBeenCalledWith('mu');
  });
});
