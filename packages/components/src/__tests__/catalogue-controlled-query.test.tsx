import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectorProvider } from '@tallyui/core';
import { medusaConnector } from '@tallyui/connector-medusa';
import { DEFAULT_CATALOGUE_VIEW_STATE, type CatalogueViewState } from '@tallyui/pos';
import type { CategoryNavProps, ProductGrid } from '../product';
import { Catalogue } from '../sale/catalogue';

vi.mock('../input', () => ({
  SearchInput: ({ value, onChangeText, onSubmitEditing, placeholder }:
    { value: string; onChangeText: (text: string) => void; onSubmitEditing?: (event: unknown) => void; placeholder?: string }) => (
    <input value={value} placeholder={placeholder}
      onChange={(event) => onChangeText(event.target.value)}
      onKeyDown={(event) => { if (event.key === 'Enter') onSubmitEditing?.({}); }} />
  ),
}));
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
const dimensions = { width: 1280, height: 800, scale: 1, fontScale: 1 };
vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(), useWindowDimensions: () => dimensions,
}));
vi.mock('../ui', async (importOriginal) => ({
  ...await importOriginal<typeof import('../ui')>(),
  VStack: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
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
  const catalogue = (next: typeof props) => <ConnectorProvider connector={medusaConnector}>
    <Catalogue products={products} traits={traits} currency="EUR" onSelect={onSelect} onQueryChange={onQueryChange}
      statusText="2 products" lastSyncedAt={null} {...next} />
  </ConnectorProvider>;
  const view = render(catalogue(props));
  return { onQueryChange, rerender: (next: typeof props) => view.rerender(catalogue(next)) };
}

const input = () => screen.getByPlaceholderText('Search or scan barcode / SKU') as HTMLInputElement;
const listed = () => ['Shirt', 'Mug'].filter((name) => screen.queryByTestId(`product-tile-${name}`) !== null);
const type = (input: HTMLInputElement, value: string) => fireEvent.change(input, { target: { value } });
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

describe('Catalogue outside query', () => {
  function EchoHost({ echoMs, ...props }: { echoMs: number; searchDebounceMs: number } & Partial<ComponentProps<typeof Catalogue<Product>>>) {
    const [query, setQuery] = useState<string>();
    return <ConnectorProvider connector={medusaConnector}>
      <button data-testid="saved" onClick={() => setQuery('shirt')}>Saved</button>
      <Catalogue products={products} traits={traits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null} {...props}
        query={query} onQueryChange={(text) => { setTimeout(() => setQuery(text), echoMs); }} />
    </ConnectorProvider>;
  }

  it('Q1: starts with the supplied search without reporting it', () => {
    const { onQueryChange } = mount({ query: 'mug' });
    expect(input().value).toBe('mug');
    expect(listed()).toEqual(['Mug']);
    expect(onQueryChange).not.toHaveBeenCalled();
  });

  it('Q2: filters immediately without reporting an outside change', () => {
    const { rerender, onQueryChange } = mount({ searchDebounceMs: 250 });
    rerender({ searchDebounceMs: 250, query: 'shirt' });
    expect(input().value).toBe('shirt');
    expect(listed()).toEqual(['Shirt']);
    expect(onQueryChange).not.toHaveBeenCalled();
  });

  it('Q3: an outside change cancels a pending keystroke', () => {
    const { rerender, onQueryChange } = mount({ searchDebounceMs: 250 });
    type(input(), 'mu');
    rerender({ searchDebounceMs: 250, query: 'shirt' });
    advance(300);
    expect(input().value).toBe('shirt');
    expect(listed()).toEqual(['Shirt']);
    expect(onQueryChange).not.toHaveBeenCalledWith('mu');
  });

  it('Q4: a delayed host echo preserves the newer draft', () => {
    function Host() {
      const [query, setQuery] = useState<string | undefined>(undefined);
      return <ConnectorProvider connector={medusaConnector}>
        <Catalogue products={products} traits={traits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null}
          searchDebounceMs={250} query={query} onQueryChange={(text) => { setTimeout(() => setQuery(text), 50); }} />
      </ConnectorProvider>;
    }
    render(<Host />);
    type(input(), 'mu');
    advance(250);
    type(input(), 'mug');
    advance(50);
    expect(input().value).toBe('mug');
    advance(250);
    expect(listed()).toEqual(['Mug']);
    expect(input().value).toBe('mug');
  });

  it('Q5: an empty outside query clears the search', () => {
    const { rerender } = mount({ query: 'mug' });
    rerender({ query: '' });
    expect(input().value).toBe('');
    expect(listed()).toEqual(['Shirt', 'Mug']);
  });

  it('Q6: removing the query prop leaves the search alone', () => {
    const { rerender } = mount({ query: 'mug' });
    rerender({});
    expect(input().value).toBe('mug');
    expect(listed()).toEqual(['Mug']);
  });

  it('Q7: typing still reports after an outside change', () => {
    const { rerender, onQueryChange } = mount();
    type(input(), 'mug');
    rerender({ query: 'shirt' });
    type(input(), 'shirtx');
    expect(onQueryChange).toHaveBeenLastCalledWith('shirtx');
  });

  it('Q9: late echoes of immediate reports preserve the newest search', () => {
    render(<EchoHost searchDebounceMs={0} echoMs={50} />);
    type(input(), 'm');
    advance(20);
    type(input(), 'mu');
    advance(20);
    type(input(), 'mug');
    advance(10);
    expect(input().value).toBe('mug');
    advance(190);
    expect(input().value).toBe('mug');
    expect(listed()).toEqual(['Mug']);
  });

  it('Q10: a late debounced echo does not undo a clear', () => {
    render(<EchoHost searchDebounceMs={250} echoMs={50} />);
    type(input(), 'mu');
    advance(250);
    advance(5);
    type(input(), '');
    advance(45);
    expect(input().value).toBe('');
    advance(155);
    expect(input().value).toBe('');
    expect(listed()).toEqual(['Shirt', 'Mug']);
  });

  it('Q11: Enter selects once and the box stays clear after the echoes', () => {
    const onSelect = vi.fn();
    render(<EchoHost searchDebounceMs={0} echoMs={50} onSelect={onSelect} />);
    type(input(), 'SHIRT');
    fireEvent.keyDown(input(), { key: 'Enter' });
    for (let step = 0; step < 20; step++) {
      advance(10);
      expect(input().value).toBe('');
    }
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('Q12: echoes of an unmatched code preserve a pending keystroke', () => {
    render(<EchoHost searchDebounceMs={250} echoMs={50} codePrefix="X" />);
    type(input(), 'XNOPE');
    advance(250);
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(input().value).toBe('NOPE');
    type(input(), 'NOPEZ');
    advance(100);
    advance(250);
    expect(input().value).toBe('NOPEZ');
  });

  it('Q13: a storing host can apply the same saved search after typing', () => {
    render(<EchoHost searchDebounceMs={0} echoMs={0} />);
    fireEvent.click(screen.getByTestId('saved'));
    advance(0);
    expect(input().value).toBe('shirt');
    type(input(), 'shirtx');
    advance(10);
    fireEvent.click(screen.getByTestId('saved'));
    advance(10);
    expect(input().value).toBe('shirt');
    expect(listed()).toEqual(['Shirt']);
  });

  it('Q14: a host that never echoes cannot grow the list past the cap', () => {
    const { rerender } = mount({ query: 'mug', searchDebounceMs: 0 });
    for (let index = 0; index < 40; index++) type(input(), `a${index}`);
    rerender({ query: 'a0', searchDebounceMs: 0 });
    expect(input().value).toBe('a0');
    rerender({ query: 'a39', searchDebounceMs: 0 });
    expect(input().value).toBe('a0');
  });

  it('Q15: the echo of an Enter selection keeps a keystroke typed after it', () => {
    const onSelect = vi.fn();
    render(<EchoHost searchDebounceMs={250} echoMs={50} onSelect={onSelect} />);
    type(input(), 'SHIRT');
    advance(250);
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(input().value).toBe('');
    type(input(), 'M');
    advance(100);
    expect(input().value).toBe('M');
    advance(250);
    expect(input().value).toBe('M');
  });

  function PillHost({ debounce }: { debounce: number }) {
    const [query, setQuery] = useState('');
    return <ConnectorProvider connector={medusaConnector}>
      <button data-testid="pill-on" onClick={() => setQuery('shirt')}>On</button>
      <button data-testid="pill-off" onClick={() => setQuery('')}>Off</button>
      <Catalogue products={products} traits={traits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null}
        searchDebounceMs={debounce} query={query} onQueryChange={setQuery} />
    </ConnectorProvider>;
  }

  it('Q16: after a fast scan and Enter, an outside clear still clears', () => {
    render(<PillHost debounce={250} />);
    type(input(), 'SHIRT');
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(input().value).toBe('');
    act(() => { fireEvent.click(screen.getByTestId('pill-on')); });
    advance(0);
    expect(input().value).toBe('shirt');
    act(() => { fireEvent.click(screen.getByTestId('pill-off')); });
    advance(0);
    expect(input().value).toBe('');
    expect(listed()).toEqual(['Shirt', 'Mug']);
  });

  it('Q17: typing a letter and deleting it within the debounce leaves outside sets working', () => {
    render(<PillHost debounce={250} />);
    type(input(), 'x');
    type(input(), '');
    advance(300);
    act(() => { fireEvent.click(screen.getByTestId('pill-on')); });
    advance(0);
    expect(input().value).toBe('shirt');
    act(() => { fireEvent.click(screen.getByTestId('pill-off')); });
    advance(0);
    expect(input().value).toBe('');
  });

  it('Q18: in-order echoes with a repeated value never show the middle value', () => {
    render(<EchoHost searchDebounceMs={0} echoMs={50} />);
    type(input(), 'm');
    advance(10);
    type(input(), 'mu');
    advance(10);
    type(input(), 'm');
    for (let step = 0; step < 10; step++) {
      advance(10);
      expect(input().value).toBe('m');
    }
  });

  it('Q19: an echo that skips a report settles the skipped one too', () => {
    const { rerender } = mount({ query: '', searchDebounceMs: 0 });
    type(input(), 'm');
    type(input(), 'mu');
    rerender({ query: 'mu', searchDebounceMs: 0 });
    expect(input().value).toBe('mu');
    rerender({ query: 'm', searchDebounceMs: 0 });
    expect(input().value).toBe('m');
  });

  it('Q20: without onQueryChange every query change is an outside set', () => {
    const { rerender } = mount({ query: '', searchDebounceMs: 0, onQueryChange: undefined });
    type(input(), 'shirt');
    type(input(), '');
    rerender({ query: 'shirt', searchDebounceMs: 0, onQueryChange: undefined });
    expect(input().value).toBe('shirt');
    expect(listed()).toEqual(['Shirt']);
  });
});

describe('Catalogue outside query in a category level', () => {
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

  it('Q8: an outside search leaves the level and spans all products', () => {
    const { rerender } = render(<Catalogue {...props} categoryBrowse="tiles" />);
    fireEvent.click(screen.getByTestId('category-tile-pcat_hats'));
    expect(screen.getByTestId('category-crumb')).toBeTruthy();
    rerender(<Catalogue {...props} categoryBrowse="tiles" query="shirt" />);
    expect(screen.queryByTestId('category-crumb')).toBeNull();
    expect(screen.queryByTestId('category-browse')).toBeNull();
    expect(within(screen.getByTestId('grid')).getAllByTestId(/^product-tile-/).map((tile) => tile.getAttribute('data-testid')))
      .toEqual(['product-tile-Red Shirt', 'product-tile-Hat and Shirt']);
  });

  const onStateChange = vi.fn<(state: CatalogueViewState) => void>();
  beforeEach(() => { onStateChange.mockClear(); });
  function Host({ category, text, viewState = DEFAULT_CATALOGUE_VIEW_STATE }:
    { category: string | null; text: string; viewState?: CatalogueViewState }) {
    const [state, setState] = useState(viewState);
    const [query, setQuery] = useState<string | undefined>();
    onStateChange.mockImplementation(setState);
    return <>
      <button onClick={() => { setState({ ...state, categoryId: category }); setQuery(text); }}>host-both</button>
      <button onClick={() => setState({ ...state, categoryId: category })}>host-category</button>
      <button onClick={() => setQuery(text)}>host-query</button>
      <Catalogue {...props} categoryBrowse="tiles" viewState={state} onStateChange={onStateChange} query={query} />
    </>;
  }
  const hats = { ...DEFAULT_CATALOGUE_VIEW_STATE, categoryId: 'pcat_hats' };
  const gridTiles = () => within(screen.getByTestId('grid')).getAllByTestId(/^product-tile-/)
    .map((tile) => tile.getAttribute('data-testid'));

  it('Q9: a category and query set together keep the requested level', () => {
    render(<Host category="pcat_shirts" text="hat" />);
    fireEvent.click(screen.getByText('host-both'));
    expect(screen.getByTestId('category-crumb')).toBeTruthy();
    expect(gridTiles()).toEqual(['product-tile-Hat and Shirt']);
    expect(onStateChange).not.toHaveBeenCalledWith(expect.objectContaining({ categoryId: null }));
  });

  it('Q10: a query set after the category leaves the level', () => {
    render(<Host category="pcat_hats" text="hat" />);
    fireEvent.click(screen.getByText('host-category'));
    expect(screen.getByTestId('category-crumb')).toBeTruthy();
    fireEvent.click(screen.getByText('host-query'));
    expect(screen.queryByTestId('category-crumb')).toBeNull();
    expect(gridTiles()).toEqual(['product-tile-Blue Hat', 'product-tile-Hat and Shirt']);
  });

  it('Q11: a category set after the query opens the filtered level', () => {
    render(<Host category="pcat_shirts" text="hat" />);
    fireEvent.click(screen.getByText('host-query'));
    expect(screen.queryByTestId('category-crumb')).toBeNull();
    fireEvent.click(screen.getByText('host-category'));
    expect(screen.getByTestId('category-crumb')).toBeTruthy();
    expect(gridTiles()).toEqual(['product-tile-Hat and Shirt']);
    expect(onStateChange).not.toHaveBeenCalledWith(expect.objectContaining({ categoryId: null }));
  });

  it('Q12: switching categories with a query keeps the new level', () => {
    render(<Host viewState={hats} category="pcat_shirts" text="hat" />);
    expect(screen.getByTestId('category-crumb')).toBeTruthy();
    fireEvent.click(screen.getByText('host-both'));
    expect(screen.getByTestId('category-crumb')).toBeTruthy();
    expect(gridTiles()).toEqual(['product-tile-Hat and Shirt']);
    expect(onStateChange).not.toHaveBeenCalledWith(expect.objectContaining({ categoryId: null }));
  });

  it('Q13: clearing the category with a query searches every product', () => {
    render(<Host viewState={hats} category={null} text="hat" />);
    expect(screen.getByTestId('category-crumb')).toBeTruthy();
    fireEvent.click(screen.getByText('host-both'));
    expect(screen.queryByTestId('category-crumb')).toBeNull();
    expect(gridTiles()).toEqual(['product-tile-Blue Hat', 'product-tile-Hat and Shirt']);
  });
});
